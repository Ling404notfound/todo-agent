import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ChatMessage } from "../shared/chat.ts";
import { createAgent } from "./agent.ts";
import type { Complete, ModelReply, ToolCall } from "./model.ts";
import { createTaskCalendar } from "./task-date.ts";
import { createJsonTaskStore } from "./task-store.ts";

const stop: ModelReply = { content: null };
let callId = 0;
function tool(name: string, args: object): ToolCall {
  return {
    id: String(++callId),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}
function model(...calls: ToolCall[]): ModelReply {
  return { content: null, tool_calls: calls };
}

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "todo-p2-agent-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tasks = createJsonTaskStore(join(dir, "tasks.json"));
  const steps: ModelReply[] = [];
  const history: ChatMessage[] = [];
  let requests = 0;
  const complete: Complete = async (messages) => {
    requests += 1;
    assert.match(String(messages[0].content), /2026-12-31.*Asia\/Shanghai/);
    const step = steps.shift();
    assert.ok(step, "unexpected model turn");
    return step;
  };
  const calendar = createTaskCalendar({
    timeZone: "Asia/Shanghai",
    now: () => new Date("2026-12-30T16:30:00Z"),
  });
  const agent = createAgent({ tasks, complete, calendar });

  async function turn(content: string, ...script: ModelReply[]) {
    steps.push(...script);
    history.push({ role: "user", content });
    const result = await agent(history);
    assert.equal(steps.length, 0);
    history.push({ role: "assistant", content: result.reply, selectionId: result.selectionId });
    return result;
  }
  return { tasks, turn, agent, history, requests: () => requests };
}

test("Agent 创建多属性任务并以共享校验更新、清除和重新开启", async (t) => {
  const { tasks, turn } = setup(t);
  await turn(
    "明天前交报告，优先处理，工作量不大",
    model(
      tool("create_task", { title: "交报告", dueDate: "明天", priority: "high", effort: "small" }),
    ),
    stop,
  );
  const [created] = tasks.list();
  assert.equal(created.dueDate, "2027-01-01");
  assert.equal(created.priority, "high");
  assert.equal(created.effort, "small");
  await turn("报告完成了", model(tool("complete_task", { reference: "交报告" })), stop);
  await turn(
    "交报告重新开启，改名为提交报告，清掉截止日和优先级",
    model(
      tool("update_task", {
        reference: "交报告",
        changes: { title: "提交报告", done: false, dueDate: null, priority: null },
      }),
    ),
    stop,
  );
  assert.deepEqual(tasks.list(), [
    { id: created.id, title: "提交报告", done: false, effort: "small" },
  ]);
  await turn(
    "把工作量也去掉",
    model(tool("update_task", { reference: "提交报告", changes: { effort: null } })),
    stop,
  );
  assert.deepEqual(tasks.list(), [{ id: created.id, title: "提交报告", done: false }]);
  assert.match(
    (
      await turn(
        "约个大概下周的任务",
        model(tool("create_task", { title: "预约", dueDate: "下周" })),
        stop,
      )
    ).reply,
    /日期/,
  );
  assert.equal(tasks.list().length, 1);
});

test("Agent 过滤真实任务并展示到期、逾期、完成状态和属性", async (t) => {
  const { tasks, turn } = setup(t);
  const today = tasks.create("今天交报告", {
    dueDate: "2026-12-31",
    priority: "high",
    effort: "small",
  });
  tasks.create("今天交表格", { dueDate: "2026-12-31", priority: "low", effort: "large" });
  const old = tasks.create("昨天任务", {
    dueDate: "2026-12-30",
    priority: "high",
    effort: "small",
  });
  const closed = tasks.create("已结项任务", {
    dueDate: "2026-12-30",
    priority: "high",
    effort: "small",
  });
  tasks.update(closed.id, { done: true });
  const due = await turn(
    "今天到期且任务量小的高优先级任务",
    model(tool("list_tasks", { due: "today", priority: "high", effort: "small", done: false })),
    stop,
  );
  assert.match(due.reply, /今天交报告.*2026-12-31/);
  assert.doesNotMatch(due.reply, /今天交表格|昨天任务/);
  const overdue = await turn("看看逾期项", model(tool("list_tasks", { due: "overdue" })), stop);
  assert.match(overdue.reply, /昨天任务.*逾期/);
  assert.doesNotMatch(overdue.reply, /已结项任务|今天交报告/);
  const exact = await turn(
    "查看今天截止的所有事项",
    model(tool("list_tasks", { dueDate: "今天" })),
    stop,
  );
  assert.match(exact.reply, /今天交报告/);
  assert.match(exact.reply, /今天交表格/);
  assert.deepEqual(
    tasks
      .list()
      .slice(0, 3)
      .map((x) => x.done),
    [false, false, false],
  );
  assert.equal(tasks.list().find((x) => x.id === old.id)?.done, false);
  assert.equal(tasks.list().find((x) => x.id === today.id)?.priority, "high");
});

test("一轮原子创建子任务、带父任务的同名定位和多任务更新", async (t) => {
  const { tasks, turn } = setup(t);
  await turn(
    "建立开业准备，下面有检票和清点设备",
    model(
      tool("create_task", {
        title: "开业准备",
        children: [{ title: "检票" }, { title: "清点设备", dueDate: "后天" }],
      }),
    ),
    stop,
  );
  const [parent, ticket, equipment] = tasks.list();
  assert.equal(ticket.parentId, parent.id);
  assert.equal(equipment.dueDate, "2027-01-02");
  const other = tasks.create("年会筹备");
  const otherTicket = tasks.create("检票", { parentId: other.id });
  const both = await turn(
    "开业准备的检票完成，清点设备日期改到明天",
    model(
      tool("update_task", {
        reference: "检票",
        parent_reference: "开业准备",
        changes: { done: true },
      }),
      tool("update_task", {
        reference: "清点设备",
        parent_reference: "开业准备",
        changes: { dueDate: "明天" },
      }),
    ),
    stop,
  );
  assert.match(both.reply, /检票/);
  assert.match(both.reply, /清点设备/);
  const latest = tasks.list();
  assert.equal(latest.find((x) => x.id === ticket.id)?.done, true);
  assert.equal(latest.find((x) => x.id === otherTicket.id)?.done, false);
  assert.equal(latest.find((x) => x.id === equipment.id)?.dueDate, "2027-01-01");
  assert.equal(latest[0].done, false);
  assert.match(
    (await turn("清点设备做完了", model(tool("complete_task", { reference: "清点设备" })), stop))
      .reply,
    /是否.*完成.*开业准备|要.*完成.*开业准备/,
  );
  assert.equal(tasks.list()[0].done, false);
  await turn("把年会筹备完成", model(tool("complete_task", { reference: "年会筹备" })), stop);
  assert.equal(tasks.list().find((x) => x.id === otherTicket.id)?.done, false);
  await turn(
    "给年会筹备新增子任务整理清单",
    model(tool("create_task", { title: "整理清单", parent_reference: "年会筹备" })),
    stop,
  );
  assert.equal(tasks.list().at(-1)?.parentId, other.id);
});

test("父任务删除的确认受范围和本轮明确选择约束，取消不可重放", async (t) => {
  const { tasks, turn, agent, history } = setup(t);
  const parent = tasks.create("家庭出游");
  const child = tasks.create("订车票", { parentId: parent.id });
  async function ask() {
    const result = await turn(
      "把家庭出游删掉",
      model(tool("delete_task", { reference: "家庭出游" })),
    );
    assert.match(result.reply, /删除全部.*保留子任务.*取消/s);
    assert.ok(result.selectionId);
    assert.deepEqual(
      tasks.list().map((x) => x.id),
      [parent.id, child.id],
    );
  }
  await ask();
  const oldHistory = history.slice();
  assert.match((await turn("取消")).reply, /取消/);
  const replay = await agent([...oldHistory, { role: "user", content: "删除全部" }]);
  assert.doesNotMatch(replay.reply, /已删除/);
  assert.equal(tasks.list().length, 2);
  await ask();
  tasks.update(child.id, { done: true });
  assert.match((await turn("删除全部")).reply, /变化|失效|重新/);
  assert.equal(tasks.list().length, 2);
  await ask();
  assert.match((await turn("保留子任务")).reply, /保留.*子任务/);
  assert.deepEqual(tasks.list(), [{ id: child.id, title: "订车票", done: true }]);
});

test("添加子任务先限定顶层父任务，并可按编号澄清同名父任务", async (t) => {
  const { tasks, turn } = setup(t);
  const quarter = tasks.create("第一季度计划");
  const unrelated = tasks.create("资料汇总");
  tasks.create("季度计划", { parentId: unrelated.id });
  await turn(
    "给季度计划加一个子任务质检",
    model(tool("create_task", { title: "质检", parent_reference: "季度计划" })),
    stop,
  );
  assert.equal(tasks.list().at(-1)?.parentId, quarter.id);

  const first = tasks.create("周会计划");
  const second = tasks.create("周会计划");
  const ask = await turn(
    "给周会计划加子任务确认时间",
    model(tool("create_task", { title: "确认时间", parent_reference: "周会计划" })),
  );
  assert.match(ask.reply, /父任务[\s\S]*1\.[\s\S]*2\./);
  assert.equal(
    tasks.list().some((x) => x.title === "确认时间"),
    false,
  );
  await turn("第二条");
  const added = tasks.list().find((x) => x.title === "确认时间");
  assert.equal(added?.parentId, second.id);
  assert.notEqual(added?.parentId, first.id);
});

test("带语气词的编号选择只应用原先等待确认的属性修改", async (t) => {
  const { tasks, turn } = setup(t);
  tasks.create("交讲义");
  const second = tasks.create("交讲义");
  await turn(
    "交讲义设为高优先级",
    model(tool("update_task", { reference: "交讲义", changes: { priority: "high" } })),
  );
  await turn(
    "选第二条吧",
    model(tool("update_task", { reference: "第二条", changes: { title: "错误改名" } })),
    stop,
  );
  const result = tasks.list().find((x) => x.id === second.id);
  assert.equal(result?.priority, "high");
  assert.equal(result?.title, "交讲义");
});

test("同轮多个显示筛选按并集展示，任务和编号去重", async (t) => {
  const { tasks, turn } = setup(t);
  tasks.create("报修待办", { dueDate: "2026-12-31", priority: "high" });
  const done = tasks.create("已经签收", { dueDate: "2026-12-31" });
  tasks.update(done.id, { done: true });
  tasks.create("以后办理", { dueDate: "2027-01-02" });
  const answer = await turn(
    "今天到期的待办和已完成都看看",
    model(
      tool("list_tasks", { due: "today", done: false }),
      tool("list_tasks", { due: "today", done: true }),
      tool("list_tasks", { due: "today", priority: "high" }),
    ),
    stop,
  );
  assert.match(answer.reply, /1\. .*报修待办/);
  assert.match(answer.reply, /2\. .*已经签收/);
  assert.equal(answer.reply.match(/报修待办/g)?.length, 1);
  assert.doesNotMatch(answer.reply, /以后办理/);
});

test("模型重复已展示的同一只读查询时直接返回数据", async (t) => {
  const { tasks, turn, requests } = setup(t);
  tasks.create("还车");
  const answer = await turn(
    "看看清单",
    model(tool("list_tasks", { done: false })),
    model(tool("list_tasks", { done: false })),
  );
  assert.match(answer.reply, /还车/);
  assert.equal(requests(), 2);
  assert.doesNotMatch(answer.reply, /达到上限|无法连接/);
});
