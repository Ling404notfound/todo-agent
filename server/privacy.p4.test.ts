import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "./app.ts";
import { createJsonTaskStore } from "./task-store.ts";

test("服务异常响应和日志不会输出损坏数据内容或异常对象", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "taskflow-private-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, "tasks.json");
  await writeFile(filename, JSON.stringify([{ title: "敏感测试内容", done: "wrong" }]));
  const log = t.mock.method(console, "error", () => undefined);
  const app = createApp({
    tasks: createJsonTaskStore(filename),
    reply: async () => {
      throw new Error("上游敏感测试详情");
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const root = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const malformedStore = await fetch(root + "/api/tasks");
  const upstream = await fetch(root + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "查清单" }] }),
  });
  for (const response of [malformedStore, upstream]) {
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /敏感测试/);
  }
  assert.deepEqual(
    log.mock.calls.map((call) => call.arguments),
    [["任务服务请求处理失败。"], ["任务服务请求处理失败。"]],
  );
});
