import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DailyLifeRecord, DailyPoem, GenerationContext, MemoryTrace, UcuBedenState, InputPoemsAnalysis } from "../lib/types";

const repo = process.cwd();
const fixture = JSON.parse(await fs.readFile(path.join(repo, "data/generated_poems/2026-12-04.json"), "utf8")) as DailyPoem;
const previousState = JSON.parse(await fs.readFile(path.join(repo, "data/state/ucu_beden_state.json"), "utf8")) as UcuBedenState;
const inputAnalysis = JSON.parse(await fs.readFile(path.join(repo, "data/analysis/input_poems_analysis.json"), "utf8")) as InputPoemsAnalysis;
const dailyLifeFixture = JSON.parse(await fs.readFile(path.join(repo, "data/daily_life/2026-12-04.json"), "utf8")) as DailyLifeRecord;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ucu-episodes-"));
const originalFetch = globalThis.fetch;
const originalKey = process.env.OPENAI_API_KEY;
process.chdir(dir);
try {
  const { extractEpisodicMemory, validateEpisodeCandidate, episodeMatchesSource, episodePromptResidue, extractNovelImages, turkishMemoryStem } = await import("../lib/episodicMemory");
  const { coolMemoryTraces, calculateActiveMemoryPressure, buildMemoryArchive, selectMemoryForGeneration } = await import("../lib/memoryTraceEngine");
  const { updateMemoryAfterPoem } = await import("../lib/memoryEngine");
  const { writeJsonFile, readWorld, readPersonalitySettings } = await import("../lib/fileStorage");
  const { selectCompactPoemMemory, buildCompactPoemPrompt } = await import("../lib/compactCreativePrompt");
  const { withPublicationDecision } = await import("../lib/publicationPolicy");
  const date = "2026-12-05";
  const poemText = "Kırık kumandayı çekmeceden çıkardım.\nKavanozun kapağını hâlâ açamıyorum.\nDur, dur; sözüm mandalinanın kabuğunda kaldı.";
  const params = { date, poemText, sources: [], geneticLines: [] };
  const candidate = {
    event_relation: { text: "Kumanda çevresinde eksik bir ilişki hatırlanıyor.", evidence_quotes: ["Kırık kumandayı çekmeceden çıkardım."] },
    images: [
      { text: "kırık kumandayı", evidence_quotes: ["Kırık kumandayı"] },
      { text: "Kavanozun kapağını", evidence_quotes: ["Kavanozun kapağını"] },
      { text: "mandalinanın kabuğunda", evidence_quotes: ["mandalinanın kabuğunda"] }
    ],
    unresolved_tension: { text: "Kapak çevresinde çözümlenmemiş gerilim kalıyor.", evidence_quotes: ["Kavanozun kapağını hâlâ açamıyorum."] },
    language_experiment: { text: "Dur sözü cümlede yineleniyor.", evidence_quotes: ["Dur, dur"] }
  };
  const grounded = await validateEpisodeCandidate(candidate, params);
  assert.deepEqual(grounded.reasons, []);
  assert.ok(grounded.episode);
  const episode = grounded.episode;
  assert.equal(episodeMatchesSource(episode, date, poemText), true);
  assert.equal(episodeMatchesSource(episode, date, poemText + " "), false, "source hash detects even a whitespace revision");
  const tampered = structuredClone(episode);
  tampered.images[0].evidence[0].start += 1;
  assert.equal(episodeMatchesSource(tampered, date, poemText), false);
  assert.equal(episodeMatchesSource({ ...episode, source_ref: "data/generated_poems/another.json#poem_text" }, date, poemText), false);
  assert.equal(episode.images.length, 3);
  assert.ok(episode.event_relation?.interpretation);
  assert.equal(episode.images[0].interpretation, false);
  const residue = episodePromptResidue(episode);
  assert.ok(residue.includes(candidate.event_relation.text));
  for (const line of poemText.split("\n")) assert.ok(!residue.includes(line), "evidence never becomes a later prompt quotation");
  const imagined = { ...candidate, event_relation: { text: "Annesi öldükten sonra İzmir şehrine taşındı.", evidence_quotes: candidate.event_relation.evidence_quotes } };
  assert.ok((await validateEpisodeCandidate(imagined, params)).reasons.includes("ungrounded_event_relation"));
  const forgedQuote = { ...candidate, images: [{ text: "porselen fil", evidence_quotes: ["Porselen fil konuştu."] }] };
  assert.ok((await validateEpisodeCandidate(forgedQuote, params)).reasons.includes("ungrounded_image"));
  const copiedLine = { ...candidate, event_relation: { text: poemText.split("\n")[0], evidence_quotes: [poemText.split("\n")[0]] } };
  assert.ok((await validateEpisodeCandidate(copiedLine, params)).reasons.includes("ungrounded_event_relation"));
  assert.ok((await validateEpisodeCandidate(candidate, { ...params, geneticLines: [candidate.event_relation.text] })).reasons.includes("ungrounded_event_relation"));
  assert.ok((await validateEpisodeCandidate(candidate, { ...params, geneticLines: ["Kırık kumandayı"] })).reasons.includes("ungrounded_image"), "short complete genetic lines are not recycled as images");
  const unsafe = { event_relation: null, images: [{ text: "Türkiye", evidence_quotes: ["Türkiye"] }], unresolved_tension: null, language_experiment: null };
  assert.ok((await validateEpisodeCandidate(unsafe, { ...params, poemText: "Türkiye bir kelime olarak kaldı." })).reasons.includes("unsafe_source_or_entity"));
  const noOpenTension = { ...candidate, unresolved_tension: { text: "Kumanda çevresinde eksik bir ilişki hatırlanıyor.", evidence_quotes: ["Kırık kumandayı çekmeceden çıkardım."] } };
  assert.ok((await validateEpisodeCandidate(noOpenTension, params)).reasons.includes("ungrounded_unresolved_tension"));
  assert.equal(turkishMemoryStem("gözlüklerime"), turkishMemoryStem("gözlük"));
  assert.equal(turkishMemoryStem("kapağını"), turkishMemoryStem("kapak"));
  const novel = extractNovelImages("Paslı dürbünümü kaldırdım.\nMor mandalinalarımı saydım.", 3);
  assert.ok(novel.some((image) => image.includes("dürbün")), "unlisted inflected Turkish images survive");
  assert.ok(novel.some((image) => image.includes("mandalina")));
  assert.deepEqual(extractNovelImages("Şefkatten yorgunluğumuzu açamıyorum."), [], "abstract inflections and an obvious finite verb are not concrete images");
  assert.ok(extractNovelImages("Mavi bilye avucumda bekliyor.").includes("mavi bilye"), "a concrete bilye must not be collapsed into abstract bilim");

  process.env.OPENAI_API_KEY = "offline-fixture";
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls += 1;
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.input, poemText);
    assert.equal(body.max_output_tokens, 900);
    assert.ok(init?.signal);
    return Response.json({ status: "completed", output_text: JSON.stringify(candidate) });
  };
  assert.equal((await extractEpisodicMemory(params)).provider, "openai");
  assert.equal(calls, 1);
  globalThis.fetch = async () => { calls += 1; return Response.json({ output_text: JSON.stringify(imagined) }); };
  calls = 0;
  const rejected = await extractEpisodicMemory(params);
  assert.equal(calls, 2, "invalid extraction has a strict two-call budget");
  assert.equal(rejected.provider, "deterministic");
  assert.ok(rejected.validation.rejected_reasons?.includes("ungrounded_event_relation"));
  assert.ok(episodeMatchesSource(rejected, date, poemText));
  globalThis.fetch = async () => { calls += 1; return Response.json({ error: { code: "insufficient_quota" } }, { status: 429 }); };
  calls = 0;
  const quotaFallback = await extractEpisodicMemory(params);
  assert.equal(calls, 1, "billing failures are not retried");
  assert.equal(quotaFallback.provider, "deterministic");
  assert.ok(quotaFallback.images.some((image) => image.text.includes("kumanda")));
  delete process.env.OPENAI_API_KEY;
  calls = 0;
  const offline = await extractEpisodicMemory(params);
  assert.equal(calls, 0);
  assert.equal(offline.provider, "deterministic");
  assert.ok(episodeMatchesSource(offline, date, poemText));

  const trace = (id: string, overrides: Partial<MemoryTrace> = {}): MemoryTrace => ({
    id, date: "2026-11-01", source: "poem", source_ref: "fixture.json", kind: "episodic",
    text: "Kumanda çevresinde eksik bir ilişki hatırlanıyor.", transformed_text: id + " çevresinde eksik bir ilişki hatırlanıyor.",
    emotional_weight: 0.6, recallability: 0.5, decay: 0.4, repression: 0.1, mutation_rate: 0.2,
    status: "overexposed", linked_traces: [], mood_tags: [], origin: "observed",
    last_recalled_at: "2026-11-04T12:00:00Z", times_recalled: 99, last_dream_return_at: null, times_returned_in_dream: 0,
    recall_dates: ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"], ...overrides
  });
  const old = trace("eski");
  const recent = trace("yakın", { recall_dates: ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"], last_recalled_at: "2026-12-05T12:00:00Z" });
  assert.notEqual(coolMemoryTraces([old], date)[0].status, "overexposed", "old lifetime recalls do not ban a memory forever");
  assert.equal(coolMemoryTraces([recent], date)[0].status, "overexposed");
  assert.notEqual(coolMemoryTraces([recent], "2026-12-13")[0].status, "overexposed");
  assert.equal(coolMemoryTraces([old], date)[0].times_recalled, 99, "audit counts remain intact");
  const available = await selectMemoryForGeneration({ date, mood: fixture.mood, mode: "poem", traces: [old, recent], sources: [] });
  assert.ok(available.selected_trace_ids.includes("eski"));
  assert.ok(!available.selected_trace_ids.includes("yakın"));
  const cooledContext: GenerationContext = {
    date, age_months: 184, age_display: "15 yaş 4 ay", state: previousState, world: await readWorld(), sources: fixture.sources,
    input_analysis: inputAnalysis, mood: fixture.mood, mood_sentence: fixture.mood_sentence, daily_life: dailyLifeFixture,
    walk_state: fixture.walk_state, personality_settings: await readPersonalitySettings(), memory_fragments: available.memory_prompt_fragments,
    memory_selection: available, repetition_pressure: { ...fixture.repetition_pressure!, repeated_images: [], repeated_locations: [], repeated_words: [], repeated_pairs: [], soft_avoid: [] }
  };
  const compactCooled = selectCompactPoemMemory(cooledContext, [old, recent]);
  assert.ok(compactCooled.selected_trace_ids.includes(old.id), "the persisted old status must not undo a recall cooldown during compact compilation");
  const cooledPrompt = buildCompactPoemPrompt({ ...cooledContext, memory_selection: compactCooled, memory_fragments: compactCooled.memory_prompt_fragments });
  for (const fragment of compactCooled.memory_prompt_fragments) assert.ok(cooledPrompt.includes(fragment), "a cooled recall reaches the actual creative prompt");
  const oldPile = Array.from({ length: 1000 }, (_, index) => trace("fossil-" + index, { date: "2025-01-01", recall_dates: [], last_recalled_at: null, times_recalled: 0 }));
  assert.equal(calculateActiveMemoryPressure(oldPile, date).value, 0);
  const active = trace("etkin", { date, recall_dates: [], last_recalled_at: null, times_recalled: 0, status: "active" });
  const single = calculateActiveMemoryPressure([active], date);
  assert.ok(single.value > 0 && single.value < 1);
  assert.deepEqual(calculateActiveMemoryPressure([...oldPile, active], date), single, "archive size alone does not inflate pressure");
  const unresolved = calculateActiveMemoryPressure([{ ...active, kind: "avoidance" }], date);
  assert.ok(unresolved.value > single.value);
  assert.equal(calculateActiveMemoryPressure([{ ...active, date: "2027-01-01" }], date).value, 0);

  const accepted: DailyPoem = { ...fixture, date, poem_text: poemText, title: "Kapağın Gecikmesi", analysis: { ...fixture.analysis, episode, new_images: episode.images.map((image) => image.text) },
    memory_selection: { mode: "poem", selected_trace_ids: [], direct_trace_ids: [], indirect_trace_ids: [], suppressed_trace_ids: [], prompt_fragments: [], memory_prompt_fragments: [] },
    generation: { ...fixture.generation, provider: "openai", surface_validation_passed: true, surface_violations: [], language_validation_passed: true, publication: undefined } };
  await writeJsonFile("data/generated_poems/" + date + ".json", accepted);
  const provisional = withPublicationDecision({ ...accepted, date: "2026-12-06", generation: { ...accepted.generation, provider: "mock" as const } });
  await writeJsonFile("data/generated_poems/2026-12-06.json", provisional);
  const archive = await buildMemoryArchive();
  const episodic = archive.traces.find((item) => item.source === "poem" && item.kind === "episodic" && item.date === date);
  assert.ok(episodic?.transformed_text.includes(candidate.event_relation.text));
  assert.ok(archive.traces.some((item) => item.date === date && item.kind === "avoidance"));
  assert.ok(!archive.traces.some((item) => item.date === "2026-12-06"));
  for (const line of poemText.split("\n")) assert.ok(!episodic?.transformed_text.includes(line));
  const stateA = await updateMemoryAfterPoem({ previousState, inputAnalysis });
  const stateB = await updateMemoryAfterPoem({ previousState, inputAnalysis });
  assert.deepEqual(stateA, stateB, "replaying the same journal snapshot derives identical state");
  assert.equal(stateA.generated_days, 1);
  assert.equal(stateA.memory_density, Math.round(calculateActiveMemoryPressure(archive.traces, date).value * 100));
  assert.equal(JSON.parse(await fs.readFile("data/generated_poems/" + date + ".json", "utf8")).poem_text, poemText);
  console.log(JSON.stringify({ status: "passed", checks: ["exact_evidence_and_hash", "invented_unsafe_and_copied_extraction_rejected", "novel_Turkish_image_fallback", "bounded_provider_retries", "recall_cooling", "active_pressure_not_archive_size", "provisional_exclusion_and_idempotent_state"], archive_mutations: 0, network: "mocked" }));
} finally {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalKey;
  process.chdir(repo);
  await fs.rm(dir, { recursive: true, force: true });
}
