export function todayInIstanbul(date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });

  const parts = formatter.formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;

  if (!year || !month || !day) {
    const istanbul = new Date(date.getTime() + 3 * 60 * 60 * 1000);
    return `${istanbul.getUTCFullYear()}-${String(istanbul.getUTCMonth() + 1).padStart(2, "0")}-${String(istanbul.getUTCDate()).padStart(2, "0")}`;
  }

  return `${year}-${month}-${day}`;
}

export function addCalendarDays(date: string, days: number): string {
  assertGenerationDate(date);
  if (!Number.isSafeInteger(days)) throw new Error("Calendar day offset must be an integer.");
  const target = new Date(`${date}T00:00:00.000Z`);
  target.setUTCDate(target.getUTCDate() + days);
  const result = target.toISOString().slice(0, 10);
  assertGenerationDate(result);
  return result;
}

export function previousCalendarDate(date: string): string {
  return addCalendarDays(date, -1);
}

export function parseGenerationArgs(args: string[]): { force: boolean; date?: string } {
  let force = false;
  let date: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--force" || argument === "-f") {
      if (force) throw new Error("Duplicate --force flag.");
      force = true;
    } else if (argument === "--date" || argument.startsWith("--date=")) {
      if (date !== undefined) throw new Error("Only one --date is allowed.");
      date = argument === "--date" ? args[++index] : argument.slice("--date=".length);
      assertGenerationDate(date);
    } else {
      throw new Error(`Unknown generation argument: ${argument}. Use --date=YYYY-MM-DD and optionally --force for an unpublished attempt.`);
    }
  }
  return { force, date };
}

export function assertGenerationDate(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) {
    throw new Error("Generation date must be a real calendar date in YYYY-MM-DD format.");
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid generation calendar date: ${value}.`);
  }
}
