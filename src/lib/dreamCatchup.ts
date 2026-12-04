import { evaluatePublication } from "./publicationPolicy";
import { addCalendarDays } from "./scheduler";
import type { DailyPoem, DreamRecord } from "./types";

/** Only new lifecycle records are eligible. Historic gaps are not silently backfilled. */
export function selectDreamCatchupDates(params: {
  poems: DailyPoem[];
  dreams: DreamRecord[];
  today: string;
  localMinutes: number;
  limit?: number;
}): string[] {
  const existing = new Set(params.dreams.map((dream) => dream.date));
  const earliest = addCalendarDays(params.today, -2);
  return params.poems.filter((poem) =>
    poem.date >= earliest && poem.date <= params.today && !existing.has(poem.date) &&
    (poem.date < params.today || params.localMinutes >= 8 * 60 + 37) &&
    poem.generation.publication?.policy_version === 1 &&
    poem.generation.publication.publishable && evaluatePublication(poem).publishable)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, Math.min(3, Math.max(0, params.limit ?? 3)))
    .map((poem) => poem.date);
}
