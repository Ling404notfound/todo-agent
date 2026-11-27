import { useCallback, useEffect, useRef, useState } from "react";
import type { Task } from "../shared/task.ts";
import { ChatPanel } from "./ChatPanel.tsx";
import { fetchTasks } from "./task-client.ts";
import { filters, taskMatches, type TaskFilter } from "./task-view.ts";
import { TaskWorkbench } from "./TaskWorkbench.tsx";

const storageKey = "xiaoming.workspace.filter";
const glyphs: Record<TaskFilter, string> = {
  all: "▤",
  today: "◷",
  upcoming: "↗",
  overdue: "!",
  completed: "✓",
  high: "▰",
  medium: "▰",
  low: "▰",
};

function initialFilter(): TaskFilter {
  try {
    return filters.find(({ id }) => id === localStorage.getItem(storageKey))?.id ?? "all";
  } catch {
    return "all";
  }
}

export default function App() {
  const [data, setData] = useState<{ tasks: Task[]; today: string }>({ tasks: [], today: "" });
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<TaskFilter>(initialFilter);
  const [view, setView] = useState<"tasks" | "chat">("tasks");
  const [chatFocus, setChatFocus] = useState(0);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const token = ++request.current;
    try {
      const result = await fetchTasks();
      if (token !== request.current) return;
      setData({ tasks: result.tasks, today: result.today ?? "" });
      setReady(true);
      setError("");
    } catch {
      if (token === request.current) setError("任务暂时无法刷新，请重试。");
    } finally {
      if (token === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const update = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", update);
    const timer = window.setInterval(update, 60_000);
    return () => {
      request.current += 1;
      document.removeEventListener("visibilitychange", update);
      window.clearInterval(timer);
    };
  }, [refresh]);

  function updateFilter(next: TaskFilter) {
    setFilter(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      /* 页面内筛选仍可用。 */
    }
  }

  function navItems(items: typeof filters) {
    return items.map(({ id, label }) => (
      <button
        type="button"
        key={id}
        className="nav-item"
        data-filter={id}
        aria-pressed={id === filter}
        onClick={() => updateFilter(id)}
      >
        <span className="nav-glyph" aria-hidden="true">
          {glyphs[id]}
        </span>
        <span>{label}</span>
        <span className="nav-count">
          {ready ? data.tasks.filter((task) => taskMatches(task, id, data.today)).length : "–"}
        </span>
      </button>
    ));
  }
  const priority = ({ id }: { id: TaskFilter }) => id === "high" || id === "medium" || id === "low";

  return (
    <div className="workspace" data-mobile-view={view}>
      <header className="workspace-header">
        <div className="brand">
          <img className="brand-icon" src="/taskflow.svg" alt="" />
          <div>
            <strong>TaskFlow</strong>
            <span>AI 任务工作台</span>
          </div>
        </div>
        <nav className="mobile-switch" aria-label="工作台视图">
          <button type="button" aria-pressed={view === "tasks"} onClick={() => setView("tasks")}>
            任务
          </button>
          <button type="button" aria-pressed={view === "chat"} onClick={() => setView("chat")}>
            智能体
          </button>
        </nav>
        {data.today && <time dateTime={data.today}>{data.today.replaceAll("-", " / ")}</time>}
      </header>
      <aside className="workspace-nav">
        <nav aria-label="任务筛选">
          <div className="nav-label">任务视图</div>
          <div className="nav-group">{navItems(filters.filter((item) => !priority(item)))}</div>
          <div className="nav-label priority-heading">优先级</div>
          <div className="nav-group">{navItems(filters.filter(priority))}</div>
        </nav>
        <p className="nav-footnote">任务和子任务分别计数</p>
      </aside>
      <main className="task-pane" aria-label="任务工作台">
        <TaskWorkbench
          tasks={data.tasks}
          today={data.today}
          filter={filter}
          loading={loading}
          error={error}
          refresh={refresh}
          onFilter={updateFilter}
          onUseAI={() => {
            setView("chat");
            setChatFocus((count) => count + 1);
          }}
        />
      </main>
      <aside className="assistant-pane" aria-label="AI 对话面板">
        <ChatPanel onTasksChanged={refresh} focusRequest={chatFocus} />
      </aside>
    </div>
  );
}
