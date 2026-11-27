import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createAgent } from "./agent.ts";
import { createModelCompletion, type ModelReply } from "./model.ts";
import { createJsonTaskStore } from "./task-store.ts";

function store(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "taskflow-timeout-"));
  t.after(() => rmSync(path, { force: true, recursive: true }));
  return createJsonTaskStore(join(path, "tasks.json"));
}

function create(id: string, title: string): ModelReply {
  return {
    content: null,
    tool_calls: [
      {
        id,
        type: "function",
        function: { name: "create_task", arguments: JSON.stringify({ title }) },
      },
    ],
  };
}

const messages = [{ role: "user" as const, content: "记两件事" }];

test("单次模型超时取消请求，忽略迟到工具调用", async (t) => {
  const tasks = store(t);
  let signal: AbortSignal | undefined;
  let release: ((reply: ModelReply) => void) | undefined;
  const reply = createAgent({
    tasks,
    turnBudgetMs: 25,
    complete: async (_messages, _tools, _choice, request) => {
      signal = request?.signal;
      return new Promise((resolve, reject) => {
        release = resolve;
        setTimeout(() => reject(new Error("test safety fallback")), 300);
      });
    },
  });
  const result = await reply(messages);
  assert.equal(signal?.aborted, true);
  assert.match(result.reply, /超时.*未写入/);
  release?.(create("late", "迟到任务"));
  await Promise.resolve();
  assert.equal(tasks.list().length, 0);
});

test("已完成写入保持真实结果，下一次模型请求受整轮剩余预算限制", async (t) => {
  const tasks = store(t);
  let now = 0;
  const budgets: number[] = [];
  const reply = createAgent({
    tasks,
    now: () => now,
    complete: async (_messages, _tools, _choice, request) => {
      budgets.push(request?.timeout ?? -1);
      if (budgets.length === 1) {
        now = 29_985;
        return create("ok", "已确认任务");
      }
      return new Promise((resolve) => setTimeout(() => resolve(create("late", "未执行任务")), 40));
    },
  });
  const result = await reply(messages);
  assert.deepEqual(budgets, [12_000, 15]);
  assert.deepEqual(
    tasks.list().map((task) => task.title),
    ["已确认任务"],
  );
  assert.match(result.reply, /已添加「已确认任务」/);
  assert.match(result.reply, /超时.*核对.*未完成/);
  assert.deepEqual(
    result.events?.map((event) => event.kind === "result" && event.ok),
    [true, false],
  );
});

test("模型耗尽整轮预算后返回的工具不能写入", async (t) => {
  const tasks = store(t);
  let now = 0;
  const reply = createAgent({
    tasks,
    now: () => now,
    complete: async () => {
      now = 30_000;
      return create("late", "过期任务");
    },
  });
  const result = await reply(messages);
  assert.match(result.reply, /超时/);
  assert.equal(tasks.list().length, 0);
});

test("同一批工具在前个写入耗尽剩余时间时保留已写入结果并停止", async (t) => {
  const tasks = store(t);
  let now = 0;
  let calls = 0;
  const reply = createAgent({
    tasks: {
      ...tasks,
      create(...args) {
        const result = tasks.create(...args);
        now = 30_000;
        return result;
      },
    },
    now: () => now,
    complete: async () => {
      calls += 1;
      return {
        content: null,
        tool_calls: [...create("a", "第一件").tool_calls!, ...create("b", "第二件").tool_calls!],
      };
    },
  });
  const result = await reply(messages);
  assert.equal(calls, 1);
  assert.deepEqual(
    tasks.list().map((task) => task.title),
    ["第一件"],
  );
  assert.match(result.reply, /已添加「第一件」/);
  assert.match(result.reply, /超时/);
});

test("实际 SDK Fetch 接收取消信号", async () => {
  const upstream = new AbortController();
  let started!: () => void;
  const start = new Promise<void>((resolve) => {
    started = resolve;
  });
  let upstreamRequest: AbortSignal | undefined;
  const complete = createModelCompletion({
    apiKey: "fixture-no-network",
    fetch: async (_input, init) => {
      upstreamRequest = init?.signal ?? undefined;
      started();
      return new Promise((_resolve, reject) => {
        upstreamRequest?.addEventListener("abort", () => reject(upstreamRequest?.reason), {
          once: true,
        });
        setTimeout(() => reject(new Error("test safety fallback")), 300);
      });
    },
  });
  const req = complete(messages, [], undefined, { signal: upstream.signal, timeout: 10_000 });
  const settled = assert.rejects(req);
  await start;
  upstream.abort();
  await settled;
  assert.equal(upstreamRequest?.aborted, true);
});
