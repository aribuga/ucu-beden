import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DailyPoem, DreamRecord, InputPoemsAnalysis, PersonalitySettings, UcuBedenState } from "../lib/types";

const repo = process.cwd();
const read = async <T>(file: string): Promise<T> => JSON.parse(await fs.readFile(path.join(repo, file), "utf8")) as T;
const [originalPoem, originalDream, storedState, personality, inputAnalysis] = await Promise.all([
  read<DailyPoem>("data/generated_poems/2026-12-04.json"), read<DreamRecord>("data/dreams/2026-12-03.json"),
  read<UcuBedenState>("data/state/ucu_beden_state.json"), read<PersonalitySettings>("data/settings/personality_settings.json"),
  read<InputPoemsAnalysis>("data/analysis/input_poems_analysis.json")
]);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "ucu-character-"));
const originalFetch = globalThis.fetch;
process.chdir(root);

try {
  const { deriveCharacterEvolution, characterDayContext, compactCharacterInstructions, focusCharacterIntention, measureCharacterStyle } = await import("../lib/characterEvolution");
  const { calculateMood } = await import("../lib/moodEngine");
  const { createDailyLifeRecord } = await import("../lib/dayStateEngine");
  const { maybeCreateYearlyReport } = await import("../lib/yearlyReport");
  const { writeJsonFile } = await import("../lib/fileStorage");
  globalThis.fetch = async () => { throw new Error("Character replay must not call a provider."); };
  const accepted = { provider: "openai" as const, model: "fixture", fallback_reason: null,
    language_validation_passed: true, language_violations: [], surface_validation_passed: true, surface_violations: [] };
  const date = (day: number) => `2027-01-${String(day).padStart(2, "0")}`;
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const poem = (day: number, text = "Mektup yavaşça kenarda durdu.\nKorku bugün içimde kaldı."): DailyPoem => ({
    ...structuredClone(originalPoem), date: date(day), age_months: day, age_display: `${day} ay`,
    generated_at: `${date(day)}T06:00:00Z`, poem_text: text,
    mood: { ...originalPoem.mood, hope: 35 + day, fatigue: 70 - day },
    generation: { ...accepted },
    analysis: { ...structuredClone(originalPoem.analysis), episode: undefined, new_images: ["mektup"], word_count: text.split(/\s+/u).length }
  });
  const dream = (day: number, moodAfter = "Sabaha daha sakin uyandı."): DreamRecord => ({
    ...structuredClone(originalDream), date: date(day), source_date: date(day), generated_at: `${date(day)}T20:00:00Z`,
    dream_text: "İnce bir ses kabın içinde yer değiştirdi.", mood_after: moodAfter, generation: { ...accepted }
  });
  const poems = Array.from({ length: 24 }, (_, index) => poem(index + 1, index < 12
    ? "Mektup yavaşça kenarda durdu.\nKorku bugün içimde kaldı."
    : "Vapur kırmızı taşlar arasında kendine uzun bir yol arıyordu.\nİskele cevap vermedi."));
  const originalInputs = JSON.stringify(poems);
  const firstPeriod = deriveCharacterEvolution({ date: date(13), poems, dreams: [dream(12)] });
  const replay = deriveCharacterEvolution({ date: date(13), poems: [...poems].reverse(), dreams: [dream(12)] });
  assert.deepEqual(replay, firstPeriod, "replay is independent of array order and never rerolls");
  assert.equal(JSON.stringify(poems), originalInputs, "original archive records are immutable");
  assert.deepEqual(firstPeriod, deriveCharacterEvolution({ date: date(13), poems: poems.slice(0, 12), dreams: [dream(12)] }), "future poems cannot change a past character");
  assert.equal(firstPeriod.completed_days, 12);
  assert.equal(firstPeriod.evidence_poem_count, 12);
  assert.equal(firstPeriod.reviews.length, 1);
  assert.ok(firstPeriod.reviews[0].changes.length > 0 && firstPeriod.reviews[0].changes.length <= 2);
  for (const change of firstPeriod.reviews[0].changes) {
    assert.ok(Math.abs(change.after - change.before) <= 0.08);
    assert.ok(change.after >= 0.2 && change.after <= 0.8);
    assert.equal(change.evidence_refs.length, 12);
    assert.ok(change.evidence_refs.every((ref) => !ref.includes(date(13))));
  }
  assert.equal(deriveCharacterEvolution({ date: date(12), poems, dreams: [] }).reviews.length, 0, "the boundary poem is not visible before generation");
  const afterBoundary = deriveCharacterEvolution({ date: date(12), poems, dreams: [dream(12)], phase: "after" });
  assert.equal(afterBoundary.reviews.length, 1);
  assert.equal(afterBoundary.dream_aftereffect, null, "the same day's dream never feeds itself");
  assert.deepEqual(afterBoundary.reviews[0], firstPeriod.reviews[0], "a completed review remains stable after later generations");
  const secondPeriod = deriveCharacterEvolution({ date: date(25), poems, dreams: [] });
  assert.equal(secondPeriod.reviews.length, 2);
  assert.deepEqual(secondPeriod.reviews[0], firstPeriod.reviews[0]);
  assert.deepEqual(secondPeriod.reviews[1].metrics, measureCharacterStyle(poems.slice(12)), "year two measures only ages 13–24");

  const provisional = poem(11);
  provisional.age_months = 500;
  provisional.generation.publication = { policy_version: 1, publishable: false, status: "provisional", reasons: ["fixture"], warnings: [] };
  assert.deepEqual(deriveCharacterEvolution({ date: date(13), poems: [...poems, provisional], dreams: [dream(12)] }), firstPeriod, "provisional text cannot advance age, reviews, or mood");
  const legacyMock = poem(12);
  legacyMock.generation.provider = "mock";
  const legacy = deriveCharacterEvolution({ date: date(13), poems: [...poems.slice(0, 11), legacyMock], dreams: [] });
  assert.equal(legacy.completed_days, 12, "historical age labels are not renumbered");
  assert.equal(legacy.evidence_poem_count, 11, "legacy mock text is excluded from causal interpretation");
  assert.equal(legacy.reviews[0].metrics.poem_count, 11);

  assert.ok(firstPeriod.dream_aftereffect);
  assert.equal(firstPeriod.dream_aftereffect.source_ref, `data/dreams/${date(12)}.json`);
  assert.equal(firstPeriod.dream_aftereffect.delta.clarity, 2);
  assert.ok(Object.values(firstPeriod.dream_aftereffect.delta).every((value) => Math.abs(value) <= 3));
  assert.ok(firstPeriod.dream_aftereffect.evidence.every((item) => item.source_date < date(13)));
  const faded = deriveCharacterEvolution({ date: date(15), poems: poems.slice(0, 12), dreams: [dream(12)] });
  assert.ok(faded.dream_aftereffect!.decay < firstPeriod.dream_aftereffect.decay);
  assert.ok(faded.dream_aftereffect!.delta.clarity! < firstPeriod.dream_aftereffect.delta.clarity!);
  assert.equal(deriveCharacterEvolution({ date: date(21), poems: poems.slice(0, 12), dreams: [dream(12)] }).dream_aftereffect, null);
  assert.equal(deriveCharacterEvolution({ date: date(13), poems, dreams: [dream(12, "Sakin değildi.")] }).dream_aftereffect, null, "negated relief is not relief");
  for (const moodAfter of ["Rahatlayamadım.", "Rahatlamadım.", "Rahatlayamıyorum.", "Rahatlayamam.", "İsteksizim.", "Hevessizim."]) {
    assert.equal(deriveCharacterEvolution({ date: date(13), poems, dreams: [dream(12, moodAfter)] }).dream_aftereffect, null,
      `negated or absent positive feelings are not positive cues: ${moodAfter}`);
  }
  const relieved = deriveCharacterEvolution({ date: date(13), poems, dreams: [dream(12, "Rahatladım.")] }).dream_aftereffect;
  assert.equal(relieved?.label, "kısmi rahatlama");
  assert.equal(relieved?.delta.clarity, 2);
  for (const moodAfter of ["Rahatsızım.", "Huzursuzum."]) {
    const effect = deriveCharacterEvolution({ date: date(13), poems, dreams: [dream(12, moodAfter)] }).dream_aftereffect;
    assert.equal(effect?.label, "süren gerginlik");
    assert.equal(effect?.delta.clarity, -2, `${moodAfter} must not become relief`);
  }
  assert.deepEqual(deriveCharacterEvolution({ date: date(13), poems, dreams: [dream(12), dream(13), dream(20)] }), firstPeriod, "future and same-date dreams are excluded");
  assert.equal(deriveCharacterEvolution({ date: date(13), poems, dreams: [{ ...dream(11), source_date: date(12) }] }).dream_aftereffect, null, "a dream cannot precede its source poem");

  const state = { ...storedState, mood_history: [], last_mood: null, last_generated_date: null, character_evolution: undefined };
  const withoutDream = deriveCharacterEvolution({ date: date(13), poems, dreams: [] });
  const noDreamMood = calculateMood({ date: date(13), state, sources: originalPoem.sources, inputAnalysis, characterEvolution: withoutDream });
  const withDreamMood = calculateMood({ date: date(13), state, sources: originalPoem.sources, inputAnalysis, characterEvolution: firstPeriod });
  assert.equal(withDreamMood.mood.clarity - noDreamMood.mood.clarity, 2, "the prior dream affects the real mood decision");
  assert.equal(withDreamMood.metadata.character_influence?.dream_source_ref, firstPeriod.dream_aftereffect.source_ref);
  assert.deepEqual(calculateMood({ date: date(13), state: { ...state, age_months: 900 }, sources: originalPoem.sources, inputAnalysis, characterEvolution: firstPeriod }).mood,
    withDreamMood.mood, "age does not imply a predefined personality stage");
  assert.deepEqual(calculateMood({ date: date(13), state: { ...state, mood_history: [{ date: date(30), mood: poem(24).mood, sentence: "future" }] },
    sources: originalPoem.sources, inputAnalysis, characterEvolution: firstPeriod }).mood, withDreamMood.mood);

  const attachTension = (record: DailyPoem, quote: string, summary: string, image: string) => {
    const start = record.poem_text.indexOf(quote);
    const imageStart = record.poem_text.indexOf(image);
    record.analysis.episode = { version: 1, source_date: record.date, source_ref: `data/generated_poems/${record.date}.json#poem_text`,
      source_hash: hash(record.poem_text), event_relation: null, language_experiment: null, provider: "deterministic", validation: { valid: true },
      images: [{ text: image, interpretation: false, evidence: [{ start: imageStart, end: imageStart + image.length, quote: image }] }],
      unresolved_tension: { text: summary, interpretation: true, evidence: [{ start, end: start + quote.length, quote }] } };
    return record;
  };
  const open = attachTension(poem(1, "Mektubu henüz açmadım.\nBardak kenarda duruyor."), "Mektubu henüz açmadım.",
    "Mektup çevresindeki erteleme kapanmamış bir ilişki olarak kalıyor.", "Mektubu");
  const unrelated = poem(2, "Bardağı sonunda yerine koydum.");
  const questioned = poem(3, "Mektubu sonunda açtım mı?");
  const resolved = poem(4, "Mektubu sonunda açtım.");
  const intentionState = deriveCharacterEvolution({ date: date(4), poems: [open, unrelated, questioned], dreams: [] });
  assert.equal(intentionState.open_intentions.length, 1);
  assert.equal(intentionState.intentions[0].status, "open", "another object's completion and a question cannot resolve the intention");
  assert.equal(intentionState.intentions[0].evidence[0].quote, "Mektubu henüz açmadım.");
  const closed = deriveCharacterEvolution({ date: date(5), poems: [open, unrelated, questioned, resolved], dreams: [] });
  assert.equal(closed.open_intentions.length, 0);
  assert.equal(closed.intentions[0].status, "resolved");
  assert.equal(closed.intentions[0].resolution?.source_date, date(4));
  const tampered = structuredClone(open);
  tampered.analysis.episode!.source_hash = "wrong-hash";
  assert.equal(deriveCharacterEvolution({ date: date(2), poems: [tampered], dreams: [] }).intentions.length, 0);
  const badSpan = structuredClone(open);
  badSpan.analysis.episode!.unresolved_tension!.evidence[0].start = 2;
  assert.equal(deriveCharacterEvolution({ date: date(2), poems: [badSpan], dreams: [] }).intentions.length, 0);
  assert.equal(deriveCharacterEvolution({ date: date(2), poems: [poem(1)], dreams: [] }).intentions.length, 0, "no decorative intention is invented for a legacy poem");
  const abstractTensions = [1, 2].map((day) => attachTension(poem(day, "Yarım."), "Yarım.",
    "Tamamlanmamışlık belirsiz bir bekleyişe işaret ediyor.", "Yarım"));
  assert.equal(deriveCharacterEvolution({ date: date(3), poems: abstractTensions, dreams: [] }).intentions.length, 0,
    "an unresolved fragment without an observed object/action anchor must not create permanent duplicate intentions");
  const cues = compactCharacterInstructions(intentionState);
  assert.ok(cues.length <= 4);
  assert.ok(cues.join(" ").includes(intentionState.intentions[0].summary));
  assert.ok(!cues.join(" ").includes("Mektubu henüz açmadım."), "raw evidence quotes never become prompt cues");
  const additional = ["Kutuyu", "Bileti", "Düğümü"].map((object, index) => {
    const record = poem(index + 2, `${object} henüz bırakamadım.`);
    return attachTension(record, record.poem_text, `${object} çevresindeki bekleme hâlâ kapanmamış bir ilişki olarak kalıyor.`, object);
  });
  const several = deriveCharacterEvolution({ date: date(5), poems: [open, ...additional], dreams: [] });
  assert.equal(several.open_intentions.length, 3);
  assert.equal(characterDayContext(several).focus_intention_id, focusCharacterIntention(several)?.id);
  assert.ok(compactCharacterInstructions(several).join(" ").includes(focusCharacterIntention(several)!.summary));
  const dailyParams = { date: date(5), base: originalPoem.daily_life, mood: originalPoem.mood, sources: originalPoem.sources,
    state, personality, characterEvolution: several, generatedAt: `${date(5)}T06:00:00Z` };
  const daily = createDailyLifeRecord(dailyParams);
  assert.deepEqual(createDailyLifeRecord(dailyParams), daily, "rerunning a day does not reroll its intention or schedule");
  assert.equal(daily.character_context?.focus_intention_id, characterDayContext(several).focus_intention_id);
  assert.equal(daily.obsession, focusCharacterIntention(several)!.summary);

  for (const record of poems) await writeJsonFile(`data/generated_poems/${record.date}.json`, record);
  const report = await maybeCreateYearlyReport(poems[11]);
  assert.equal(report?.poem_count, 12);
  assert.equal(report?.completed_at, date(12));
  assert.ok(!report?.dominant_words.includes("vapur"), "an old missing year report must not summarize the newest twelve poems");
  const reportFile = path.join(root, "data/yearly_reports/year_01.json");
  const originalReportBytes = await fs.readFile(reportFile);
  await writeJsonFile(`data/generated_poems/${date(1)}.json`, poem(1, "Farklı içerik raporu geriye dönük değiştirmemeli."));
  await maybeCreateYearlyReport(poems[11]);
  assert.deepEqual(await fs.readFile(reportFile), originalReportBytes, "existing yearly reports are never rewritten");
  assert.equal(await maybeCreateYearlyReport(poems[10]), null);
  console.log(JSON.stringify({ status: "passed", checks: ["causal_replay_and_future_exclusion", "bounded_decaying_dream_effect", "no_age_stages",
    "grounded_intention_continuity_and_resolution", "retry_stability", "evidenced_bounded_12day_reviews", "historical_report_window_and_immutability"], archive_mutations: 0 }));
} finally {
  globalThis.fetch = originalFetch;
  process.chdir(repo);
  await fs.rm(root, { recursive: true, force: true });
}
