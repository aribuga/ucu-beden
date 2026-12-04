import { deriveCharacterEvolution, measureCharacterStyle, selectCharacterPeriod, type CharacterReview, type CharacterStyleMetrics } from "./characterEvolution";
import { listGeneratedPoems, readJsonFile, storagePaths, writeJsonFile } from "./fileStorage";
import { tokenize, topWords } from "./inputPoems";
import type { DailyPoem, YearlyReport } from "./types";

export type EvidencedYearlyReport = YearlyReport & {
  evidence_refs: string[];
  style_metrics: CharacterStyleMetrics;
  style_review: CharacterReview | null;
};

function average(values: number[]): number {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : 0;
}

function frequencies(values: string[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const value of values.map((item) => item.trim()).filter(Boolean)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "tr"));
}

/** Report windows follow the target age interval, never the current end of the archive. */
export async function maybeCreateYearlyReport(poem: DailyPoem): Promise<YearlyReport | null> {
  if (!Number.isInteger(poem.age_months) || poem.age_months <= 0 || poem.age_months % 12 !== 0) return null;
  const year = poem.age_months / 12;
  const fileName = `${storagePaths.yearlyReports}/year_${String(year).padStart(2, "0")}.json`;
  const existing = await readJsonFile<YearlyReport | null>(fileName, null);
  if (existing) return existing; // Historical reports are immutable, including older report formats.

  const poems = await listGeneratedPoems();
  const current = selectCharacterPeriod(poems, poem.age_months, poem.date);
  const previous = selectCharacterPeriod(poems, poem.age_months - 12, poem.date);
  if (!current.length) return null;
  const currentWords = current.flatMap((item) => tokenize(item.poem_text));
  const previousAvg = average(previous.map((item) => item.poem_text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0));
  const currentAvg = average(current.map((item) => item.poem_text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0));
  const dominantWords = topWords(currentWords, 12);
  const recurringImages = frequencies(current.flatMap((item) => item.analysis.new_images ?? [])).slice(0, 12).map(([image]) => image);
  const walkSegments = frequencies(current.filter((item) => item.walk_state.did_walk).map((item) => item.walk_state.current_segment)).slice(0, 6);
  const homeObjects = frequencies(current.map((item) => item.daily_life.object_focus)).slice(0, 6);
  const metrics = measureCharacterStyle(current);
  const evolution = deriveCharacterEvolution({ date: poem.date, poems, dreams: [], phase: "after" });
  const review = evolution.reviews.find((item) => item.age_to === poem.age_months) ?? null;
  const recalled = new Set(current.flatMap((item) => item.memory_selection?.selected_trace_ids ?? []));
  const suppressed = new Set(current.flatMap((item) => item.memory_selection?.suppressed_trace_ids ?? []));
  const comparison = !previous.length ? "Önceki dönemde karşılaştırmaya uygun metin kanıtı yok."
    : currentAvg < previousAvg ? "Önceki döneme göre şiir başına ortalama sözcük sayısı azaldı."
      : currentAvg > previousAvg ? "Önceki döneme göre şiir başına ortalama sözcük sayısı arttı."
        : "Önceki döneme yakın ortalama sözcük sayısı korundu.";
  const report: EvidencedYearlyReport = {
    year, age_months: poem.age_months, completed_at: poem.date, poem_count: current.length,
    dominant_words: dominantWords, recurring_images: recurringImages, average_word_count: currentAvg,
    comparison_to_previous_year: comparison,
    home_observations: homeObjects.map(([object, count]) => `${object}: ${count} günlük yaşam kaydında odak.`),
    walk_observations: walkSegments.map(([segment, count]) => `${segment}: ${count} yürüyüş kaydında seçilmiş rota bölümü.`),
    memory_observations: [
      `Dönemde ${current.length} güvenilir şiir kaydı ve ${recalled.size} farklı çağrılmış hafıza izi var.`,
      `${suppressed.size} farklı bastırılmış iz, kayıtlı seçimlerde yeniden görünmüş.`,
      ...review?.changes.map((change) => change.reason) ?? []
    ],
    summary: `UCU BEDEN'in ${year}. üretim yılı, ${poem.age_months - 11}–${poem.age_months}. üretim aylarını kapsıyor. ${current.length} uygun şiirde dize başına ortalama ${metrics.mean_words_per_line} sözcük var. Öne çıkan sözcükler: ${dominantWords.slice(0, 6).join(", ")}.`,
    evidence_refs: current.map((item) => `data/generated_poems/${item.date}.json`),
    style_metrics: metrics, style_review: review
  };
  await writeJsonFile(fileName, report);
  return report;
}
