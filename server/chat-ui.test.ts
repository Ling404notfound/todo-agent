import assert from "node:assert/strict";
import { test } from "node:test";
import { requestReply } from "../src/chat-client.ts";

test("聊天客户端保留结构化事件及选择标识，只发送必要的对话字段", async (t) => {
  const selectionId = "44ad80ec-0e94-4ef9-bd60-5983f977c2ac";
  const events = [{ kind: "list", tasks: [{ id: "result", title: "完成提案", done: false }] }];
  const previous = { role: "assistant" as const, content: "选择", selectionId, events };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/chat");
    assert.deepEqual(JSON.parse(String(init.body)).messages, [
      { role: "assistant", content: "选择", selectionId },
      { role: "user", content: "看清单" },
    ]);
    return Response.json({ reply: "真实清单", selectionId, events });
  });
  assert.deepEqual(await requestReply([previous, { role: "user", content: "看清单" }]), {
    reply: "真实清单",
    selectionId,
    events,
  });
});

test("旧版 reply 仍可用，异常事件安全降级为普通消息", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ reply: "任务已添加", selectionId: "bogus", events: [{ kind: "unknown" }] }),
  );
  assert.equal((await requestReply([{ role: "user", content: "添加事项" }])).reply, "任务已添加");
  assert.equal(
    (await requestReply([{ role: "user", content: "添加事项" }])).selectionId,
    undefined,
  );
});

test("不把异常 HTTP 响应中的上游内容暴露给用户", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "upstream raw secret" }, { status: 502 }),
  );
  await assert.rejects(requestReply([{ role: "user", content: "看看" }]), {
    message: "暂时无法发送，请重试。",
  });
});
