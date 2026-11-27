import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { effortSchema, prioritySchema, type Task } from "../shared/task.ts";
import { filters, taskMatches, taskSections, type TaskFilter } from "./task-view.ts";
import {
  confirmTaskDeletion,
  requestTaskDeletion,
  saveTask,
  type DeleteMode,
  type TaskDeletion,
  type TaskWrite,
} from "./task-client.ts";

type Editor = { task?: Task; parent?: Task };

type Props = {
  tasks: Task[];
  today: string;
  filter: TaskFilter;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
  onFilter: (filter: TaskFilter) => void;
  onUseAI: () => void;
};

const collapseKey = "xiaoming-task-collapsed";
const scrollKey = "xiaoming-task-scroll";

function readCollapsed(): Set<string> {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(collapseKey) || "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function storeView(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // 关闭浏览器存储时仍可保留当前页面状态。
  }
}

const priorities = { high: "高", medium: "中", low: "低" };
const efforts = { large: "大", medium: "中", small: "小" };

export function TaskWorkbench({
  tasks,
  today,
  filter,
  loading,
  error,
  refresh,
  onFilter,
  onUseAI,
}: Props) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [editor, setEditor] = useState<Editor>();
  const [deletion, setDeletion] = useState<TaskDeletion>();
  const [active, setActive] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [dialogProblem, setDialogProblem] = useState("");
  const lock = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const hasRestoredScroll = useRef(false);

  const visible = useMemo(
    () => tasks.filter((task) => taskMatches(task, filter, today)),
    [tasks, filter, today],
  );
  const visibleIds = useMemo(() => new Set(visible.map(({ id }) => id)), [visible]);
  const sections = useMemo(() => taskSections(visible), [visible]);
  const byId = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const children = useMemo(() => {
    const groups = new Map<string, Task[]>();
    for (const task of tasks) {
      if (!task.parentId) continue;
      const group = groups.get(task.parentId) ?? [];
      group.push(task);
      groups.set(task.parentId, group);
    }
    return groups;
  }, [tasks]);

  const modal = Boolean(editor || deletion);
  useEffect(() => {
    const element = dialog.current;
    if (modal && element && !element.open) element.showModal();
    if (!modal && element?.open) element.close();
  }, [modal]);
  useEffect(() => {
    if (loading || hasRestoredScroll.current || !scroll.current) return;
    hasRestoredScroll.current = true;
    try {
      scroll.current.scrollTop = Number(sessionStorage.getItem(scrollKey)) || 0;
    } catch {
      // 存储不可用时使用初始位置。
    }
  }, [loading]);

  function toggleChildren(id: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      storeView(collapseKey, JSON.stringify([...next]));
      return next;
    });
  }

  function openEditor(next: Editor) {
    setDialogProblem("");
    setEditor(next);
  }

  async function perform(
    operation: () => Promise<string | undefined>,
    options: { inDialog?: boolean; refreshOnFailure?: boolean } = {},
  ) {
    if (lock.current) return;
    lock.current = true;
    setActive(true);
    setProblem("");
    setDialogProblem("");
    setNotice("");
    try {
      const message = await operation();
      if (message) {
        setNotice(message);
        try {
          await refresh();
        } catch {
          setProblem("任务操作已成功，清单刷新失败，请重试。");
        }
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "操作失败，请重试。";
      if (options.inDialog) setDialogProblem(message);
      else setProblem(message);
      if (options.refreshOnFailure) await refresh().catch(() => {});
    } finally {
      lock.current = false;
      setActive(false);
    }
  }

  function submitEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const data = new FormData(event.currentTarget);
    const original = editor.task;
    const title = String(data.get("title") ?? "").trim();
    const dueDate = String(data.get("dueDate") ?? "") || null;
    const priority = prioritySchema.safeParse(data.get("priority")).data ?? null;
    const effort = effortSchema.safeParse(data.get("effort")).data ?? null;
    if (!title || title.length > 200) {
      setDialogProblem("请输入 1 至 200 个字符的任务标题。");
      return;
    }
    const changes: TaskWrite = {};
    if (!original || title !== original.title) changes.title = title;
    if (dueDate !== (original?.dueDate ?? null)) changes.dueDate = dueDate;
    if (priority !== (prioritySchema.safeParse(original?.priority).data ?? null))
      changes.priority = priority;
    if (effort !== (original?.effort ?? null)) changes.effort = effort;
    if (editor.parent) changes.parentId = editor.parent.id;
    if (!Object.keys(changes).length) {
      setEditor(undefined);
      return;
    }
    void perform(
      async () => {
        await saveTask(changes, original?.id);
        if (editor.parent && collapsed.has(editor.parent.id)) toggleChildren(editor.parent.id);
        setEditor(undefined);
        return original ? "已保存任务。" : "已创建任务。";
      },
      { inDialog: true, refreshOnFailure: true },
    );
  }

  function deleteTask(task: Task) {
    void perform(
      async () => {
        const plan = await requestTaskDeletion(task.id);
        if (plan) {
          setDeletion(plan);
          return;
        }
        return "已删除任务。";
      },
      { refreshOnFailure: true },
    );
  }

  function resolveDeletion(mode: DeleteMode) {
    if (!deletion) return;
    void perform(
      async () => {
        await confirmTaskDeletion(deletion, mode);
        setDeletion(undefined);
        if (mode === "cancel") {
          setNotice("已取消删除。");
          return;
        }
        return mode === "detach" ? "已删除父任务并保留子任务。" : "已删除父任务和子任务。";
      },
      { inDialog: true, refreshOnFailure: true },
    );
  }

  function closeDialog() {
    if (lock.current) return;
    if (deletion) {
      resolveDeletion("cancel");
      return;
    }
    setEditor(undefined);
  }

  const doneCount = visible.filter(({ done }) => done).length;
  return (
    <section className="workbench" aria-labelledby="workbench-title">
      <div className="workbench-head">
        <div>
          <h1 id="workbench-title" className="workbench-title">
            {filters.find(({ id }) => id === filter)?.label}
          </h1>
          <div className="workbench-counts" aria-label="当前筛选统计">
            {visible.length} 项任务 <span aria-hidden="true">·</span> {visible.length - doneCount}{" "}
            待办 <span aria-hidden="true">·</span> {doneCount} 已完成
          </div>
        </div>
        {(tasks.length > 0 || !!error) && (
          <button
            className="primary-button"
            type="button"
            disabled={active}
            onClick={() => openEditor({})}
          >
            <span aria-hidden="true">＋</span> 新建任务
          </button>
        )}
      </div>
      {(error || problem) && (
        <div className="workbench-error" role="alert">
          <span>{problem || error}</span>
          <button
            className="secondary-button"
            type="button"
            disabled={active}
            onClick={() => {
              setProblem("");
              void refresh().catch(() => setProblem("无法刷新任务清单，请重试。"));
            }}
          >
            重试刷新
          </button>
        </div>
      )}
      {(active || notice) && (
        <div className="workbench-notice" role="status">
          {active ? "正在处理任务…" : notice}
        </div>
      )}
      <div
        className="task-scroll"
        ref={scroll}
        onScroll={(event) => storeView(scrollKey, String(event.currentTarget.scrollTop))}
        aria-busy={loading || active}
      >
        {loading && tasks.length === 0 && (
          <div role="status" className="task-empty">
            正在读取任务…
          </div>
        )}
        {!loading && !error && visible.length === 0 && (
          <section className="task-empty task-empty-ready">
            <span className="empty-mark" aria-hidden="true">
              ✓
            </span>
            <h2>{tasks.length === 0 ? "还没有任务" : "没有匹配的任务"}</h2>
            <p>
              {tasks.length === 0
                ? "先记下要做的第一件事。你可以自己填写，也可以把计划交给 TaskFlow AI。"
                : "试试其他筛选，或返回全部任务查看完整清单。"}
            </p>
            <div className="empty-actions">
              {tasks.length === 0 ? (
                <>
                  <button
                    className="primary-button"
                    type="button"
                    disabled={active}
                    onClick={() => openEditor({})}
                  >
                    新建任务
                  </button>
                  <button className="secondary-button" type="button" onClick={onUseAI}>
                    使用 AI 创建任务
                  </button>
                </>
              ) : (
                <button className="secondary-button" type="button" onClick={() => onFilter("all")}>
                  查看全部任务
                </button>
              )}
            </div>
          </section>
        )}
        {sections.map(
          ({ done, rows }) =>
            rows.length > 0 && (
              <section
                className="task-section"
                key={String(done)}
                aria-label={done ? "已完成任务" : "待办任务"}
              >
                <h2 className="task-section-title">
                  {done ? "已完成" : "待办"} <span>{rows.length}</span>
                </h2>
                {rows.map(({ task, nested }) => {
                  if (
                    task.parentId &&
                    visibleIds.has(task.parentId) &&
                    collapsed.has(task.parentId)
                  )
                    return null;
                  const parent = task.parentId ? byId.get(task.parentId) : undefined;
                  const kids = children.get(task.id) ?? [];
                  const hasVisibleChildren = kids.some(({ id }) => visibleIds.has(id));
                  const isCollapsed = collapsed.has(task.id);
                  const priority = prioritySchema.safeParse(task.priority).data;
                  const overdue = Boolean(!task.done && task.dueDate && task.dueDate < today);
                  return (
                    <div
                      key={task.id}
                      className="task-row"
                      data-child={Boolean(parent)}
                      data-nested={nested}
                      data-done={done}
                    >
                      <button
                        className="task-toggle"
                        type="button"
                        aria-pressed={task.done}
                        aria-label={task.done ? `重新开启 ${task.title}` : `完成 ${task.title}`}
                        disabled={active}
                        onClick={() =>
                          void perform(
                            async () => {
                              await saveTask({ done: !task.done }, task.id);
                              return task.done ? "已重新开启任务。" : "已完成任务。";
                            },
                            { refreshOnFailure: true },
                          )
                        }
                      >
                        <span aria-hidden="true">{task.done ? "✓" : ""}</span>
                      </button>
                      <div className="task-main">
                        <button
                          type="button"
                          className="task-title"
                          disabled={active}
                          onClick={() => openEditor({ task })}
                        >
                          {task.title}
                        </button>
                        <div className="task-meta">
                          {parent && !nested && (
                            <span className="task-chip">子任务 · {parent.title}</span>
                          )}
                          {task.dueDate && (
                            <span className="task-chip" data-tone={overdue ? "overdue" : "neutral"}>
                              {overdue ? "逾期 · " : "截止 · "}
                              {task.dueDate}
                            </span>
                          )}
                          {priority && (
                            <span className="task-chip" data-tone={priority}>
                              {priorities[priority]}优先级
                            </span>
                          )}
                          {task.effort && (
                            <span className="task-chip">工作量{efforts[task.effort]}</span>
                          )}
                          {kids.length > 0 &&
                            (hasVisibleChildren ? (
                              <button
                                className="task-chip task-fold"
                                type="button"
                                aria-expanded={!isCollapsed}
                                aria-label={`${isCollapsed ? "展开" : "折叠"} ${task.title} 的子任务`}
                                onClick={() => toggleChildren(task.id)}
                              >
                                <span aria-hidden="true">{isCollapsed ? "▸" : "▾"}</span> 子任务{" "}
                                {kids.filter((child) => child.done).length}/{kids.length}
                              </button>
                            ) : (
                              <span className="task-chip">
                                子任务 {kids.filter((child) => child.done).length}/{kids.length}
                              </span>
                            ))}
                        </div>
                      </div>
                      <div className="task-actions">
                        {!task.parentId && (
                          <button
                            className="task-action"
                            type="button"
                            disabled={active}
                            aria-label={`给 ${task.title} 添加子任务`}
                            onClick={() => openEditor({ parent: task })}
                          >
                            子任务＋
                          </button>
                        )}
                        <button
                          className="task-action"
                          type="button"
                          disabled={active}
                          aria-label={`编辑 ${task.title}`}
                          onClick={() => openEditor({ task })}
                        >
                          编辑
                        </button>
                        <button
                          className="task-action"
                          type="button"
                          disabled={active}
                          aria-label={`删除 ${task.title}`}
                          onClick={() => deleteTask(task)}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>
            ),
        )}
      </div>
      <dialog
        className="task-dialog"
        ref={dialog}
        aria-labelledby="task-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
      >
        {editor && (
          <form className="task-form" onSubmit={submitEditor}>
            <div className="dialog-head">
              <h2 id="task-dialog-title">
                {editor.task ? "编辑任务" : editor.parent ? "新建子任务" : "新建任务"}
              </h2>
              {editor.parent && <p>父任务 · {editor.parent.title}</p>}
            </div>
            <label>
              任务标题
              <input
                name="title"
                required
                maxLength={200}
                autoFocus
                defaultValue={editor.task?.title}
                placeholder="输入任务标题"
              />
            </label>
            <div className="form-grid">
              <label>
                截止日期
                <input name="dueDate" type="date" defaultValue={editor.task?.dueDate} />
              </label>
              <label>
                优先级
                <select
                  name="priority"
                  defaultValue={prioritySchema.safeParse(editor.task?.priority).data || ""}
                >
                  <option value="">未设置</option>
                  <option value="high">高</option>
                  <option value="medium">中</option>
                  <option value="low">低</option>
                </select>
              </label>
              <label>
                工作量
                <select name="effort" defaultValue={editor.task?.effort || ""}>
                  <option value="">未设置</option>
                  <option value="large">大</option>
                  <option value="medium">中</option>
                  <option value="small">小</option>
                </select>
              </label>
            </div>
            {dialogProblem && (
              <p className="workbench-error" role="alert">
                {dialogProblem}
              </p>
            )}
            <div className="dialog-actions">
              <button
                className="secondary-button"
                type="button"
                disabled={active}
                onClick={closeDialog}
              >
                取消
              </button>
              <button className="primary-button" type="submit" disabled={active}>
                {active ? "正在保存…" : "保存任务"}
              </button>
            </div>
          </form>
        )}
        {deletion && (
          <div className="task-form">
            <div className="dialog-head">
              <h2 id="task-dialog-title">删除父任务</h2>
              <p>
                「{deletion.title}」下的 {deletion.children.length} 项子任务如何处理？
              </p>
            </div>
            <ul className="delete-child-list">
              {deletion.children.map((item) => (
                <li key={item.id}>
                  {item.title} <span>{item.done ? "已完成" : "待办"}</span>
                </li>
              ))}
            </ul>
            {dialogProblem && (
              <div className="workbench-error" role="alert">
                {dialogProblem}
                <button
                  className="secondary-button"
                  type="button"
                  disabled={active}
                  onClick={() => setDeletion(undefined)}
                >
                  返回任务清单
                </button>
              </div>
            )}
            <div className="dialog-actions">
              <button
                className="secondary-button"
                type="button"
                autoFocus
                disabled={active}
                onClick={() => resolveDeletion("cancel")}
              >
                取消
              </button>
              <button
                className="secondary-button"
                type="button"
                disabled={active}
                onClick={() => resolveDeletion("detach")}
              >
                保留子任务
              </button>
              <button
                className="danger-button"
                type="button"
                disabled={active}
                onClick={() => resolveDeletion("cascade")}
              >
                {active ? "正在处理…" : "删除全部"}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}
