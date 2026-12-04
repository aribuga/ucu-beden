import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatAge, nextAgeMonths } from "../lib/age";
import { deriveCharacterEvolution } from "../lib/characterEvolution";
import { createDailyLifeRecord } from "../lib/dayStateEngine";
import {
  listDreams, listGeneratedPoems, listMemoryTraces, listSourceDigests, readJsonFile,
  readPersonalitySettings, readSourceDigest, readState, readWorld, storagePaths, writeJsonFile
} from "../lib/fileStorage";
import { runGenerationLifecycle, type GenerationLifecycleResult } from "../lib/generationLifecycle";
import { analyzeInputPoems } from "../lib/inputPoems";
import { selectMemoryFragments } from "../lib/memoryEngine";
import { calculateActiveMemoryPressure, selectMemoryForGeneration, validateMemoryPromptFragments } from "../lib/memoryTraceEngine";
import { calculateMood } from "../lib/moodEngine";
import { generateVisualImage } from "../lib/openaiImageProvider";
import { generatePoemWithLLM } from "../lib/poemGenerator";
import { isVisualEligible } from "../lib/publicationPolicy";
import { analyzeRepetitionPressure } from "../lib/repetitionPressure";
import { parseGenerationArgs, todayInIstanbul } from "../lib/scheduler";
import { collectSources } from "../lib/sourceCollectors";
import { digestSourcesWithOpenAI } from "../lib/sourceDigestion";
import { createPoemVisual } from "../lib/visualEngine";
import { reconcileVisualImagePath, visualImageStatus } from "../lib/visualFileStatus";
import { createWalkState } from "../lib/walkEngine";
import { createDailyLife } from "../lib/worldEngine";
import type { DailyPoem, GenerationContext, SourceBundle, VisualMetadata } from "../lib/types";

async function repairPoemVisual(poem: DailyPoem): Promise<void> {
  if (!isVisualEligible(poem)) {
    console.log(JSON.stringify({ stage: "poem_visual", status: "skipped", date: poem.date, reason: "publication_or_legacy_review_required" }));
    return;
  }
  const target = `${storagePaths.visuals}/${poem.date}-poem.json`;
  const stored = await readJsonFile<VisualMetadata | null>(target, null);
  const fresh = createPoemVisual(poem);
  const prepared = await reconcileVisualImagePath(stored ? {
    ...fresh, ...stored, visual_prompt: fresh.visual_prompt, negative_prompt: fresh.negative_prompt,
    visual_brief: fresh.visual_brief, visual_brief_generation: fresh.visual_brief_generation, style_tags: fresh.style_tags
  } : fresh);
  const visual = prepared.hadUsableImage ? prepared.visual : await generateVisualImage(prepared.visual, poem.poem_text);
  await writeJsonFile(target, visual);
  console.log(JSON.stringify({ stage: "poem_visual", status: visualImageStatus(visual), date: poem.date, provider: visual.provider, error: visual.error ?? null }));
}

/** Text, life and memory are committed before potentially slow image work. */
export async function runDailyPoem(args: { date?: string; force?: boolean } = {}): Promise<GenerationLifecycleResult> {
  const date = args.date ?? todayInIstanbul();
  const result = await runGenerationLifecycle({
    date, kind: "poem", force: args.force,
    create: async () => {
      const [world, storedState, inputAnalysis, storedSources, personalitySettings, poems, dreams, traces, digestHistory, existingDigest] = await Promise.all([
        readWorld(), readState(), analyzeInputPoems(), readJsonFile<SourceBundle | null>(`${storagePaths.sources}/${date}.json`, null), readPersonalitySettings(),
        listGeneratedPoems(), listDreams(), listMemoryTraces(), listSourceDigests(), readSourceDigest(date)
      ]);
      // Source and life snapshots stay in memory until publication succeeds.
      const sources = storedSources ?? await collectSources(date);
      // A previously stored digest belongs to its stored source snapshot. Never
      // pair it with newly collected headlines merely because the date matches.
      const sourceDigest = storedSources && existingDigest ? existingDigest : await digestSourcesWithOpenAI({
        source: sources, history: digestHistory.filter((item) => item.date < date), recentPoems: poems.filter((poem) => poem.date < date)
      });
      const pressure = calculateActiveMemoryPressure(traces, date);
      const previousState = { ...storedState, memory_density: Math.round(pressure.value * 100), memory_pressure_analysis: { ...pressure, as_of: date } };
      const characterEvolution = deriveCharacterEvolution({ date, poems, dreams });
      const ageMonths = nextAgeMonths(previousState.age_months);
      const { mood, sentence, metadata: moodMetadata } = calculateMood({ date, state: previousState, sources, inputAnalysis, characterEvolution });
      const baseDailyLife = createDailyLife({ date, world, mood, sources });
      const dailyLife = createDailyLifeRecord({ date, base: baseDailyLife, mood, sources, state: previousState, personality: personalitySettings, characterEvolution });
      const walkState = createWalkState({ date, world, mood, sources, dailyLife });
      const repetitionPressure = await analyzeRepetitionPressure(30, date);
      const selection = await selectMemoryForGeneration({ date, mood, mode: "poem", repetition: repetitionPressure, traces });
      const legacy = selection.prompt_fragments.length ? [] : await selectMemoryFragments({ date, state: previousState, inputAnalysis });
      const validation = await validateMemoryPromptFragments(selection.prompt_fragments.length ? selection.prompt_fragments : legacy);
      const memoryFragments = validation.safe_fragments;
      const memorySelection = { ...selection, prompt_fragments: memoryFragments, memory_prompt_fragments: memoryFragments };
      const context: GenerationContext = {
        date, age_months: ageMonths, age_display: formatAge(ageMonths), state: previousState, world, sources,
        source_digest: sourceDigest, input_analysis: inputAnalysis, mood, mood_sentence: sentence, mood_metadata: moodMetadata,
        daily_life: dailyLife, walk_state: walkState, personality_settings: personalitySettings,
        memory_fragments: memoryFragments, memory_selection: memorySelection, repetition_pressure: repetitionPressure,
        character_evolution: characterEvolution
      };
      const poem = await generatePoemWithLLM(context);
      return { record: poem, snapshot: { previous_state: previousState, input_analysis: inputAnalysis, sources, source_digest: sourceDigest, daily_life: dailyLife } };
    }
  });
  console.log(JSON.stringify({ stage: "poem", status: result.status, date, provider: result.record.generation.provider,
    publication: result.journal?.publication ?? null, journal_stage: result.journal?.stage ?? "legacy_complete" }));
  if (result.status !== "provisional") await repairPoemVisual(result.record as DailyPoem);
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  Promise.resolve().then(() => runDailyPoem(parseGenerationArgs(process.argv.slice(2)))).then((result) => {
    if (result.status === "provisional") process.exitCode = 2;
  }).catch((error) => {
    console.error(JSON.stringify({ stage: "morning_generation", status: "failed", error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  });
}
