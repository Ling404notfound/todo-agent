import assert from "node:assert/strict";
import { test } from "node:test";
import { createTaskCalendar } from "./task-date.ts";

test("按显式时区计算当天，覆盖本地午夜与 UTC 日期不同的边界", () => {
  let instant = new Date("2026-12-31T15:59:59.000Z");
  const shanghai = createTaskCalendar({ timeZone: "Asia/Shanghai", now: () => instant });
  const newYork = createTaskCalendar({ timeZone: "America/New_York", now: () => instant });
  assert.equal(shanghai.today(), "2026-12-31");
  instant = new Date("2026-12-31T16:00:00.000Z");
  assert.equal(shanghai.today(), "2027-01-01");
  assert.equal(newYork.today(), "2026-12-31");
  assert.equal(shanghai.parse("明天"), "2027-01-02");
  assert.equal(newYork.parse("明天"), "2027-01-01");
});

test("日期增量按日历计算，覆盖闰日、跨月与跨年", () => {
  const calendar = createTaskCalendar({ timeZone: "Asia/Shanghai" });
  assert.equal(calendar.parse("今天", "2028-02-28"), "2028-02-28");
  assert.equal(calendar.parse("明天", "2028-02-28"), "2028-02-29");
  assert.equal(calendar.parse("后天", "2028-02-28"), "2028-03-01");
  assert.equal(calendar.parse("后天", "2026-12-31"), "2027-01-02");
  assert.equal(calendar.parse("明天", "9999-12-31"), undefined);
});

test("本周与下周按周一到周日计算，不滚动已经过去的本周日期", () => {
  const calendar = createTaskCalendar({ timeZone: "Asia/Shanghai" });
  assert.equal(calendar.parse("本周五", "2026-12-27"), "2026-12-25");
  assert.equal(calendar.parse("这周日", "2026-12-27"), "2026-12-27");
  assert.equal(calendar.parse("下周一", "2026-12-27"), "2026-12-28");
  assert.equal(calendar.parse("下星期五", "2026-12-30"), "2027-01-08");
  assert.equal(calendar.parse("本周天", "2026-12-28"), "2027-01-03");
});

test("完整绝对日期通过公历合法性校验，模糊表达保持未知", () => {
  const calendar = createTaskCalendar({ timeZone: "Asia/Shanghai" });
  assert.equal(calendar.parse("2028-02-29"), "2028-02-29");
  assert.equal(calendar.parse("２０２７年１月２日"), "2027-01-02");
  assert.equal(calendar.parse("2026年12月1号"), "2026-12-01");
  for (const invalid of [
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "0000-01-01",
    "2026-1-2",
    "12月1日",
    "月底",
    "周五",
    "明天下午三点",
    "本周",
    "最近几天",
  ]) {
    assert.equal(calendar.parse(invalid), undefined, invalid);
  }
  assert.equal(calendar.parse("明天", "2026-02-29"), undefined);
});

test("使用环境变量配置时区，拒绝不可识别的 IANA 时区", () => {
  const previous = process.env.TASK_TIME_ZONE;
  try {
    delete process.env.TASK_TIME_ZONE;
    assert.equal(createTaskCalendar().timeZone, "Asia/Shanghai");
    process.env.TASK_TIME_ZONE = "Pacific/Honolulu";
    assert.equal(createTaskCalendar().timeZone, "Pacific/Honolulu");
    assert.throws(() => createTaskCalendar({ timeZone: "Mars/Olympus" }), RangeError);
  } finally {
    if (previous === undefined) delete process.env.TASK_TIME_ZONE;
    else process.env.TASK_TIME_ZONE = previous;
  }
});
