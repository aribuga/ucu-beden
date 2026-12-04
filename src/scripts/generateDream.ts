import path from "node:path";
import { fileURLToPath } from "node:url";
import { deriveCharacterEvolution } from "../lib/characterEvolution";
import { createDailyLifeRecord } from "../lib/dayStateEngine";
import { generateDream } from "../lib/dreamEngine";
import {
  listDreams, listGeneratedPoems, readDailyLife, readInputAnalysis, readJsonFile, readPersonalitySettings,
  readSourceDigest, readState, storagePaths, writeJsonFile
} from "../lib/fileStorage";
import { runGenerationLifecycle, type GenerationLifecycleResult } from "../lib/generationLifecycle";
import { selectMemoryForGeneration, validateMemoryPromptFragments } from "../lib/memoryTraceEngine";
import { generateVisualImage } from "../lib/openaiImageProvider";
import { evaluatePublication, isVisualEligible } from "../lib/publicationPolicy";
import { analyzeRepetitionPressure } from "../lib/repetitionPressure";
import { parseGenerationArgs, todayInIstanbul } from "../lib/scheduler";
import { createDreamVisual } from "../lib/visualEngine";
import { reconcileVisualImagePath, visualImageStatus } from "../lib/visualFileStatus";
import type { DailyPoem, DreamRecord, VisualMetadata } from "../lib/types";

async function repairDreamVisual(dream: DreamRecord): Promise<void> {
  if (!isVisualEligible(dream)) {
    console.log(JSON.stringify({ stage: "dream_visual", status: "skipped", date: dream.date, reason: "publication_or_legacy_review_required" }));
    return;
  }
  const target = `${storagePaths.visuals}/${dream.date}-dream.json`;
  const stored = await readJsonFile<VisualMetadata | null>(target, null);
  const fresh = createDreamVisual(dream);
  const prepared = await reconcileVisualImagePath(stored ? {
    ...fresh, ...stored, visual_prompt: fresh.visual_prompt, negative_prompt: fresh.negative_prompt,
    visual_brief: fresh.visual_brief, visual_brief_generation: fresh.visual_brief_generation, style_tags: fresh.style_tags
  } : fresh);
  const visual = prepared.hadUsableImage ? prepared.visual : await generateVisualImage(prepared.visual, dream.dream_text);
  await writeJsonFile(target, visual);
  // The public page reads visual metadata; image repair never rewrites published writing.
  console.log(JSON.stringify({ stage: "dream_visual", status: visualImageStatus(visual), date: dream.date, provider: visual.provider, error: visual.error ?? null }));
}

export async function runNightDream(args: { date?: string; force?: boolean } = {}): Promise<GenerationLifecycleResult> {
  const date = args.date ?? todayInIstanbul();
  const result = await runGenerationLifecycle({
    date, kind: "dream", force: args.force,
    create: async () => {
      const poem = await readJsonFile<DailyPoem | null>(`${storagePaths.generatedPoems}/${date}.json`, null);
      if (!poem) throw new Error(`Dream generation is waiting for a completed poem for ${date}.`);
      if (!evaluatePublication(poem).publishable) {
        throw new Error(`Dream generation requires an accepted source poem for ${date}; fallback, unsafe, or unreviewed legacy writing cannot create new lived memory.`);
      }
      const [state, personality, inputAnalysis, repetition, sourceDigest, existingLife, poems, dreams] = await Promise.all([
        readState(), readPersonalitySettings(), readInputAnalysis(), analyzeRepetitionPressure(30, date),
        readSourceDigest(date), readDailyLife(date), listGeneratedPoems(), listDreams()
      ]);
      const characterEvolution = deriveCharacterEvolution({ date, poems, dreams, phase: "after" });
      const dailyLife = existingLife ?? createDailyLifeRecord({
        date, base: poem.daily_life, mood: poem.mood, sources: poem.sources, state, personality, characterEvolution
      });
      const selection = await selectMemoryForGeneration({ date, mood: poem.mood, mode: "dream", repetition });
      const validation = await validateMemoryPromptFragments(selection.memory_prompt_fragments);
      const memorySelection = { ...selection, prompt_fragments: validation.safe_fragments, memory_prompt_fragments: validation.safe_fragments };
      const dream = await generateDream({ date, poem, dailyLife, state, repetition, memorySelection, sourceDigest,
        personalitySettings: personality, inputAnalysis, characterEvolution });
      return { record: dream, snapshot: { previous_state: state, input_analysis: inputAnalysis, daily_life: dailyLife } };
    }
  });
  console.log(JSON.stringify({ stage: "dream", status: result.status, date, provider: result.record.generation.provider,
    publication: result.journal?.publication ?? null, journal_stage: result.journal?.stage ?? "legacy_complete" }));
  if (result.status !== "provisional") await repairDreamVisual(result.record as DreamRecord);
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  Promise.resolve().then(() => runNightDream(parseGenerationArgs(process.argv.slice(2)))).then((result) => {
    if (result.status === "provisional") process.exitCode = 2;
  }).catch((error) => {
    console.error(JSON.stringify({ stage: "dream_generation", status: "failed", error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  });
}
