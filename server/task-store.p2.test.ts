import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createApp } from "./app.ts";
import { createJsonTaskStore } from "./task-store.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "todo-p2-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "tasks.json");
  return { store: createJsonTaskStore(file), file };
}

test("旧文件直接读取，属性更新与显式清除不移除其他字段", (t) => {
  const { store, file } = fixture(t);
  writeFileSync(
    file,
    JSON.stringify([{ id: "old", title: "旧任务", done: false, priority: 1, extra: "保留" }]),
  );
  assert.deepEqual(store.list(), [
    { id: "old", title: "旧任务", done: false, priority: 1, extra: "保留" },
  ]);
  assert.equal(
    store.update("old", { dueDate: "2028-02-29", priority: "high", effort: "small" })?.priority,
    "high",
  );
  assert.deepEqual(store.update("old", { effort: null, dueDate: null, priority: null }), {
    id: "old",
    title: "旧任务",
    done: false,
    extra: "保留",
  });
  assert.throws(() => store.create("非法日期", { dueDate: "2027-02-29" }));
  assert.equal(store.list().length, 1);
});

test("创建任务树整体写入，完成父子之一不影响另一方", (t) => {
  const { store } = fixture(t);
  const { parent, children } = store.createTree({ title: "发布检查", effort: "large" }, [
    { title: "验证文档" },
    { title: "运行测试", dueDate: "2027-01-02" },
  ]);
  assert.equal(
    children.every((child) => child.parentId === parent.id),
    true,
  );
  store.update(children[0].id, { done: true });
  assert.equal(store.list()[0].done, false);
  store.update(parent.id, { done: true });
  assert.equal(store.list().find((task) => task.id === children[1].id)?.done, false);
  assert.throws(() => store.createTree({ title: "无效树" }, [{ title: "  " }]));
  assert.equal(store.list().length, 3);
});

test("父任务删除可取消、解除关系或级联，旧确认不执行", (t) => {
  const { store } = fixture(t);
  const { parent, children } = store.createTree({ title: "准备展会" }, [{ title: "检查设备" }]);
  assert.throws(() => store.remove(parent.id));
  const initial = store.deletionPlan(parent.id)!;
  assert.equal(store.confirmDelete(parent.id, initial.version, "cancel"), "cancelled");
  assert.equal(store.confirmDelete(parent.id, initial.version, "cascade"), "stale");
  assert.equal(store.list().length, 2);
  store.update(children[0].id, { title: "清点设备" });
  assert.equal(store.confirmDelete(parent.id, initial.version, "cascade"), "stale");
  assert.equal(store.list().length, 2);
  const current = store.deletionPlan(parent.id)!;
  assert.equal(store.confirmDelete(parent.id, current.version, "detach"), "deleted");
  assert.deepEqual(store.list(), [{ id: children[0].id, title: "清点设备", done: false }]);
  const next = store.createTree({ title: "第二个安排" }, [{ title: "整理资料" }]);
  assert.equal(
    store.confirmDelete(next.parent.id, store.deletionPlan(next.parent.id)!.version, "cascade"),
    "deleted",
  );
  assert.equal(store.list().length, 1);
});

test("关系校验拒绝不存在父任务、自引用、循环与隔层引用且不损坏原文件", (t) => {
  const { store, file } = fixture(t);
  const { parent, children } = store.createTree({ title: "整理旅行" }, [{ title: "准备背包" }]);
  const before = readFileSync(file, "utf8");
  assert.throws(() => store.create("无父任务", { parentId: "missing" }));
  assert.throws(() => store.update(parent.id, { parentId: parent.id }));
  assert.throws(() => store.update(parent.id, { parentId: children[0].id }));
  assert.throws(() => store.create("多层", { parentId: children[0].id }));
  assert.equal(readFileSync(file, "utf8"), before);
  const corrupted = JSON.stringify([
    { id: "broken", title: "坏数据", done: false, parentId: "missing" },
  ]);
  writeFileSync(file, corrupted);
  assert.throws(() => store.create("避免覆盖"));
  assert.equal(readFileSync(file, "utf8"), corrupted);
});

test("HTTP 扩展共享字段校验、筛选及删除确认协议", async (t) => {
  const { store } = fixture(t);
  const server = createApp({ tasks: store, reply: async () => "收到" }).listen(0, "127.0.0.1");
  t.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/tasks";
  async function request(path: string, method = "GET", input?: unknown) {
    return fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }
  const bad = await request("", "POST", {
    title: "安排",
    dueDate: "2027-02-29",
    priority: "urgent",
  });
  assert.equal(bad.status, 400);
  const treeResponse = await request("/tree", "POST", {
    parent: { title: "课程" },
    children: [{ title: "备课", dueDate: "2028-02-29", priority: "high", effort: "small" }],
  });
  assert.equal(treeResponse.status, 201);
  const { parent, children } = await treeResponse.json();
  const filtered = await request("?done=false&priority=high&effort=small&dueDate=2028-02-29");
  assert.equal(filtered.status, 200);
  assert.deepEqual(await filtered.json(), children);
  const plan = await request("/" + parent.id, "DELETE");
  assert.equal(plan.status, 409);
  const { confirmation } = await plan.json();
  const confirmed = await request("/" + parent.id + "/delete-confirm", "POST", {
    version: confirmation.version,
    mode: "detach",
  });
  assert.equal(confirmed.status, 204);
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].parentId, undefined);
});

test("独立存储实例在确认时复核父任务与实际子任务范围", (t) => {
  const { store, file } = fixture(t);
  const other = createJsonTaskStore(file);
  const { parent, children } = store.createTree({ title: "出差" }, [{ title: "预订住宿" }]);
  const unrelated = other.create("无关事项");
  const plan = store.deletionPlan(parent.id)!;

  other.update(unrelated.id, { done: true });
  assert.equal(store.deletionPlan(parent.id)?.version, plan.version);

  const lateChild = other.create("整理证件", { parentId: parent.id });
  assert.equal(store.confirmDelete(parent.id, plan.version, "cascade"), "stale");
  assert.equal(other.list().length, 4);

  const target = store.deletionPlan(parent.id)!;
  assert.deepEqual(
    target.children.map((task) => task.id),
    [children[0].id, lateChild.id],
  );
  assert.equal(store.confirmDelete(parent.id, target.version, "cascade"), "deleted");
  assert.deepEqual(
    other.list().map((task) => [task.id, task.done]),
    [[unrelated.id, true]],
  );
});
