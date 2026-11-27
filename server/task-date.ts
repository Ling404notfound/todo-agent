type CalendarOptions = {
  timeZone?: string;
  now?: () => Date;
};

const isoDate = /^(?!0000)\d{4}-\d{2}-\d{2}$/;
const chineseDate = /^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})[日号]$/;
const relativeWeekday = /^(本|这|下)(?:周|星期|礼拜)([一二三四五六日天])$/;
const weekdays = "一二三四五六日";

function utcDate(value: string): Date | undefined {
  if (!isoDate.test(value)) return;
  const date = new Date(value + "T00:00:00.000Z");
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) {
    return date;
  }
}

function shiftDate(anchor: Date, days: number): string | undefined {
  anchor.setUTCDate(anchor.getUTCDate() + days);
  const value = anchor.toISOString().slice(0, 10);
  return isoDate.test(value) ? value : undefined;
}

export function createTaskCalendar({
  timeZone = process.env.TASK_TIME_ZONE?.trim() || "Asia/Shanghai",
  now = () => new Date(),
}: CalendarOptions = {}) {
  if (/^[+-]/.test(timeZone)) throw new RangeError("TASK_TIME_ZONE 必须是有效的 IANA 时区。");
  const formatter = new Intl.DateTimeFormat("en-CA-u-ca-gregory-nu-latn", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  function today(): string {
    const parts = formatter.formatToParts(now());
    const year = parts.find(({ type }) => type === "year")!.value.padStart(4, "0");
    const month = parts.find(({ type }) => type === "month")!.value;
    const day = parts.find(({ type }) => type === "day")!.value;
    return `${year}-${month}-${day}`;
  }

  function parse(text: string, currentDate?: string): string | undefined {
    const expression = text.normalize("NFKC").trim();
    const explicit = expression.match(chineseDate);
    if (explicit || isoDate.test(expression)) {
      const value = explicit
        ? `${explicit[1]}-${explicit[2].padStart(2, "0")}-${explicit[3].padStart(2, "0")}`
        : expression;
      return utcDate(value) ? value : undefined;
    }

    const offset = ["今天", "明天", "后天"].indexOf(expression);
    const week = expression.match(relativeWeekday);
    if (offset < 0 && !week) return;

    const anchor = utcDate(currentDate ?? today());
    if (!anchor) return;
    if (offset >= 0) return shiftDate(anchor, offset);
    if (week) {
      const dayOfWeek = (anchor.getUTCDay() + 6) % 7;
      const target = weekdays.indexOf(week[2] === "天" ? "日" : week[2]);
      return shiftDate(anchor, target - dayOfWeek + (week[1] === "下" ? 7 : 0));
    }
  }

  return { timeZone, today, parse };
}
