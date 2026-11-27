import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { chatReplySchema, type ChatMessage } from "../shared/chat.ts";
import { createAgent } from "./agent.ts";
import { createApp } from "./app.ts";
import { missingModelKey, type ModelReply, type ToolCall } from "./model.ts";
import { createJsonTaskStore } from "./task-store.ts";

let serial = 0;
function call(name: string, args: unknown): ToolCall {
  return {
    id: String(++serial),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}
function model(...tools: ToolCall[]): ModelReply {
  return { content: null, tool_calls: tools };
}
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "todo-p3-agent-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tasks = createJsonTaskStore(join(dir, "tasks.json"));
  const responses: ModelReply[] = [];
  const reply = createAgent({
    tasks,
    complete: async () => responses.shift() ?? { content: null },
  });
  const history: ChatMessage[] = [];
  async function send(content: string, result?: ModelReply) {
    if (result) responses.push(result);
    history.push({ role: "user", content });
    const answer = chatReplySchema.parse(await reply(history));
    history.push({ role: "assistant", content: answer.reply, selectionId: answer.selectionId });
    return answer;
  }
  return { tasks, send, reply, history };
}

test("混合成功与失败的结构化卡片和清单反映真实保存结果", async (t) => {
  const { tasks, send } = setup(t);
  const answer = await send(
    "记一条高优先级交表，然后看清单",
    model(
      call("create_task", { title: "交表", priority: "high" }),
      call("update_task", { reference: "找不到", changes: { done: true } }),
      call("list_tasks", { for_action: "create_task" }),
    ),
  );
  const [task] = tasks.list();
  assert.deepEqual(
    answer.events?.map((event) => event.kind),
    ["result", "result", "list"],
  );
  assert.deepEqual(answer.events?.[0], {
    kind: "result",
    ok: true,
    message: "已添加「交表」 待办 · 优先级高。",
    tasks: [task],
  });
  assert.match(JSON.stringify(answer.events?.[1]), /"ok":false/);
  assert.deepEqual(answer.events?.[2], { kind: "list", tasks: [task] });
});

test("候选卡片携带父任务标签，编号执行并消费绑定快照", async (t) => {
  const { tasks, send, reply, history } = setup(t);
  const a = tasks.create("文档");
  const b = tasks.create("影视");
  const first = tasks.create("检查", { parentId: a.id });
  const chosen = tasks.create("检查", { parentId: b.id });
  const ask = await send("完成检查", model(call("complete_task", { reference: "检查" })));
  assert.ok(ask.selectionId);
  assert.deepEqual(ask.events, [
    {
      kind: "choices",
      items: [
        { number: 1, task: first, parentTitle: a.title },
        { number: 2, task: chosen, parentTitle: b.title },
      ],
    },
  ]);
  const old = history.slice();
  const answer = await send("第2条");
  assert.deepEqual(answer.events?.[0]?.kind === "result" ? answer.events[0].tasks : undefined, [
    { ...chosen, done: true },
  ]);
  await reply([...old, { role: "user", content: "第1条" }]);
  assert.equal(tasks.list().find((task) => task.id === first.id)?.done, false);
});

test("候选与父任务变化后不能执行旧编号", async (t) => {
  const { tasks, send } = setup(t);
  const parent = tasks.create("父任务");
  const first = tasks.create("检查", { parentId: parent.id });
  tasks.create("检查");
  await send("删除检查", model(call("delete_task", { reference: "检查" })));
  tasks.update(parent.id, { title: "已更名" });
  const answer = await send("第1条");
  assert.match(answer.reply, /变化/);
  assert.ok(tasks.list().some((x) => x.id === first.id));
});

test("删除卡片不暴露内部版本，确认始终复核真实范围", async (t) => {
  const { tasks, send } = setup(t);
  const parent = tasks.create("差旅");
  const child = tasks.create("车票", { parentId: parent.id });
  const ask = await send("删除差旅", model(call("delete_task", { reference: "差旅" })));
  assert.deepEqual(ask.events, [{ kind: "delete", title: parent.title, children: [child] }]);
  assert.ok(ask.selectionId);
  tasks.create("酒店", { parentId: parent.id });
  const rejected = await send("删除全部");
  assert.equal(rejected.events?.[0]?.kind, "result");
  assert.match(rejected.reply, /失效/);
  assert.equal(tasks.list().length, 3);
});

test("离线返回结构化不可用状态及安全提示", async (t) => {
  const { tasks } = setup(t);
  const reply = createAgent({
    tasks,
    complete: async () => {
      throw new Error(missingModelKey);
    },
  });
  const answer = await reply([{ role: "user", content: "新建任务" }]);
  assert.deepEqual(answer.events, [{ kind: "unavailable", message: missingModelKey }]);
  assert.equal(tasks.list().length, 0);
});

test("HTTP 聊天事件与手动任务 API 读写同一份真实数据", async (t) => {
  const { tasks } = setup(t);
  const modelSteps = [
    model(call("create_task", { title: "交表" })),
    { content: null },
    model(call("list_tasks", {})),
    { content: null },
  ];
  const reply = createAgent({
    tasks,
    complete: async () => modelSteps.shift() ?? { content: null },
  });
  const server = createApp({ tasks, reply }).listen(0, "127.0.0.1");
  t.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  async function chat(content: string) {
    const response = await fetch(base + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content }] }),
    });
    assert.equal(response.status, 200);
    return chatReplySchema.parse(await response.json());
  }
  const created = await chat("添加交表");
  const [task] = await (await fetch(base + "/api/tasks")).json();
  const result = created.events?.[0];
  assert.equal(result?.kind, "result");
  assert.deepEqual(result.tasks, [task]);
  const updated = await fetch(base + "/api/tasks/" + task.id, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ done: true, priority: "medium" }),
  });
  assert.equal(updated.status, 200);
  const list = await chat("查看任务");
  assert.deepEqual(list.events, [{ kind: "list", tasks: [await updated.json()] }]);
});
