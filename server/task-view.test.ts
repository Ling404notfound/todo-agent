import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "../shared/task.ts";
import { taskMatches, taskSections } from "../src/task-view.ts";
import { fetchTasks, requestTaskDeletion, confirmTaskDeletion } from "../src/task-client.ts";

const task = (id: string, properties: Partial<Task> = {}): Task => ({
  id,
  title: id,
  done: false,
  ...properties,
});

test("工作台日期筛选跨年、排除完成的逾期并按任务计数", () => {
  const today = "2026-12-31";
  const tasks = [
    task("today", { dueDate: today }),
    task("today-done", { dueDate: today, done: true }),
    task("first", { dueDate: "2027-01-01" }),
    task("last", { dueDate: "2027-01-07", parentId: "today" }),
    task("outside", { dueDate: "2027-01-08" }),
    task("old", { dueDate: "2026-12-30" }),
    task("old-done", { dueDate: "2026-12-30", done: true }),
  ];
  const ids = (filter: "today" | "upcoming" | "overdue") =>
    tasks.filter((item) => taskMatches(item, filter, today)).map(({ id }) => id);
  assert.deepEqual(ids("today"), ["today", "today-done"]);
  assert.deepEqual(ids("upcoming"), ["first", "last"]);
  assert.deepEqual(ids("overdue"), ["old"]);
});

test("父子任务以真实状态分组，分组不会重复计数", () => {
  const all = [
    task("root"),
    task("other"),
    task("child", { parentId: "root" }),
    task("done", { parentId: "root", done: true }),
  ];
  const sections = taskSections(all);
  assert.deepEqual(
    sections.map(({ rows }) => rows.map(({ task: item, nested }) => [item.id, nested])),
    [
      [
        ["root", false],
        ["child", true],
        ["other", false],
      ],
      [["done", false]],
    ],
  );
});

test("任务客户端读取服务器日期并按确认版本调用真实删除路由", async () => {
  const paths: string[] = [];
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    paths.push(String(url));
    if (paths.length === 1)
      return Response.json([task("one")], { headers: { "X-Task-Date": "2026-12-31" } });
    if (paths.length === 2) {
      assert.equal(init?.method, "DELETE");
      return Response.json(
        {
          error: "需要确认",
          confirmation: {
            id: "one",
            title: "one",
            version: "a".repeat(64),
            children: [task("two")],
          },
        },
        { status: 409 },
      );
    }
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), { version: "a".repeat(64), mode: "detach" });
    return new Response(null, { status: 204 });
  };
  assert.deepEqual(await fetchTasks(undefined, fetcher), {
    tasks: [task("one")],
    today: "2026-12-31",
  });
  const plan = await requestTaskDeletion("one", fetcher);
  assert.equal(plan?.children[0].id, "two");
  assert.ok(plan);
  await confirmTaskDeletion(plan, "detach", fetcher);
  assert.deepEqual(paths, ["/api/tasks", "/api/tasks/one", "/api/tasks/one/delete-confirm"]);
});

test("任务客户端传递属性清除，失效确认不会当成成功", async () => {
  const { saveTask } = await import("../src/task-client.ts");
  const writes: RequestInit[] = [];
  const fetcher = async (_url: string | URL | Request, init?: RequestInit) => {
    writes.push(init ?? {});
    return writes.length === 1
      ? Response.json(task("one"))
      : Response.json({ error: "任务或子任务已变化，请重新确认。" }, { status: 409 });
  };
  await saveTask({ dueDate: null }, "one", fetcher);
  assert.deepEqual(JSON.parse(String(writes[0].body)), { dueDate: null });
  await assert.rejects(
    confirmTaskDeletion(
      { id: "one", title: "one", children: [], version: "a".repeat(64) },
      "cascade",
      fetcher,
    ),
    /请重新确认/,
  );
});
