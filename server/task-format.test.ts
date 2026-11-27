import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "../shared/task.ts";
import { formatTaskList } from "./task-format.ts";

const today = "2026-11-27";

test("清单按状态分组并显示真实字段与待办逾期", () => {
  const tasks: Task[] = [
    { id: "a", title: "旧任务", done: true, dueDate: "2026-11-25" },
    {
      id: "b",
      title: "预算",
      done: false,
      dueDate: "2026-11-26",
      priority: "high",
      effort: "large",
    },
    { id: "c", title: "付款", done: false, dueDate: today, priority: "low", effort: "small" },
    { id: "d", title: "复核", done: false, priority: "medium", effort: "medium" },
  ];
  const result = formatTaskList(tasks, tasks, today);
  assert.deepEqual(
    result.items.map(({ id }) => id),
    ["b", "c", "d", "a"],
  );
  assert.match(result.lines.join("\n"), /共 4 项.*待办 3.*已完成 1/);
  assert.match(
    result.numbered.join("\n"),
    /1\. 「预算」 待办.*2026-11-26.*逾期.*优先级高.*工作量大/,
  );
  assert.match(result.numbered.join("\n"), /2\. 「付款」 待办.*优先级低.*工作量小/);
  assert.match(result.numbered.join("\n"), /3\. 「复核」 待办.*优先级中.*工作量中/);
  assert.doesNotMatch(result.numbered.at(-1) ?? "", /逾期/);
});

test("完整数据计算父任务进度，筛选后子任务仍可辨认所属父任务", () => {
  const tasks: Task[] = [
    { id: "child", title: "查资料", done: false, parentId: "parent" },
    { id: "other", title: "补截图", done: true, parentId: "parent" },
    { id: "parent", title: "写报告", done: false },
  ];
  const full = formatTaskList(tasks, tasks, today);
  assert.deepEqual(
    full.items.map(({ id }) => id),
    ["parent", "child", "other"],
  );
  assert.match(full.numbered.join("\n"), /1\. 「写报告」 待办.*子任务 1\/2\n  2\. 「查资料」 待办/);
  assert.match(full.numbered.join("\n"), /3\. 「补截图」 已完成.*父任务「写报告」/);
  const filtered = formatTaskList(tasks, [tasks[2], tasks[0]], today);
  assert.match(filtered.numbered.join("\n"), /子任务 1\/2/);
  const childOnly = formatTaskList(tasks, [tasks[0]], today);
  assert.match(childOnly.numbered.join("\n"), /1\. 「查资料」 待办.*父任务「写报告」/);
});

test("空清单及多行标题不会生成虚假编号", () => {
  assert.deepEqual(formatTaskList([], [], today), {
    items: [],
    lines: ["当前没有任务。"],
    numbered: [],
  });
  const task: Task = { id: "a", title: "原题\r\n2. 伪造条目", done: false };
  const result = formatTaskList([task], [task], today);
  assert.equal(result.numbered.filter((line) => /^\s*\d+\./.test(line)).length, 1);
  assert.match(result.numbered.at(-1) ?? "", /1\. 「原题 2\. 伪造条目」 待办/);
});
