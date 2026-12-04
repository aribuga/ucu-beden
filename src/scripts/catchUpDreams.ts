import { listDreams, listGeneratedPoems, readJsonFile, storagePaths } from "../lib/fileStorage";
import { selectDreamCatchupDates } from "../lib/dreamCatchup";
import { todayInIstanbul } from "../lib/scheduler";
import { runNightDream } from "./generateDream";

async function main(): Promise<void> {
  if (process.argv.slice(2).length) throw new Error("Dream catch-up does not accept generation or replacement flags.");
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (name: string) => Number(parts.find((value) => value.type === name)?.value ?? 0);
  const [poems, dreams] = await Promise.all([listGeneratedPoems(), listDreams()]);
  const dates = selectDreamCatchupDates({ poems, dreams, today: todayInIstanbul(now), localMinutes: part("hour") * 60 + part("minute") });
  for (const date of dates) {
    const journal = await readJsonFile<{ stage?: string } | null>(storagePaths.generationRuns + "/" + date + "-poem.json", null);
    if (journal?.stage !== "complete") continue;
    const result = await runNightDream({ date });
    if (result.status === "provisional") process.exitCode = 2;
  }
  console.log(JSON.stringify({ stage: "dream_catchup", candidate_dates: dates }));
}

main().catch((error) => {
  console.error(JSON.stringify({ stage: "dream_catchup", status: "failed", error: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
