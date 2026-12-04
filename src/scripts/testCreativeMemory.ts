import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DailyLifeRecord, DailyPoem, GenerationContext, InputPoemsAnalysis, MemorySelection, MemoryTrace, PersonalitySettings, UcuBedenState, World } from "../lib/types";

const repo = process.cwd();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ucu-creative-memory-"));
const originalFetch = globalThis.fetch;
const originalKey = process.env.OPENAI_API_KEY;
const readFixture = async <T>(file: string): Promise<T> => JSON.parse(await fs.readFile(path.join(repo, file), "utf8")) as T;
const [poem, state, world, personality, analysis, dailyLife] = await Promise.all([
  readFixture<DailyPoem>("data/generated_poems/2026-12-04.json"),
  readFixture<UcuBedenState>("data/state/ucu_beden_state.json"),
  readFixture<World>("data/world/ucu_beden_world.json"),
  readFixture<PersonalitySettings>("data/settings/personality_settings.json"),
  readFixture<InputPoemsAnalysis>("data/analysis/input_poems_analysis.json"),
  readFixture<DailyLifeRecord>("data/daily_life/2026-12-04.json")
]);

// Import storage only after chdir: no test writes can touch the real archive.
process.chdir(dir);
try {
  const { writeJsonFile } = await import("../lib/fileStorage");
  const { buildCompactPoemPrompt, buildCompactDreamPrompt, selectCompactPoemMemory, selectCompactDreamMemory } = await import("../lib/compactCreativePrompt");
  const { generatePoemWithLLM } = await import("../lib/poemGenerator");
  const { generateDream } = await import("../lib/dreamEngine");
  const { previewMemoryCycleEffects } = await import("../lib/memoryTraceEngine");
  const a = "Unutulan söz beklenmedik anda yön değiştirdi";
  const b = "Yarım kalan itiraz kendine başka neden buldu";
  const c = "Verilmemiş cevap uzun süredir boğazda bekliyor";
  const d = "Gecikmiş sevinç sahibini bulamadan usulca söndü";
  const e = "Anlaşılmamış yakınlık zamanla tuhaf cesarete dönüştü";
  const fragments = ["Silinen ilk iz eşleşmeyi kaydırmamalı", a, a, "provider=example items=tracking category=private", b, c, d, e];
  const ids = ["removed", "a", "duplicate-a", "technical", "b", "c", "d", "e"];
  const traces: MemoryTrace[] = fragments.map((text, index) => ({
    id: ids[index], date: "2026-12-02", source: "poem", source_ref: "fixture.json", kind: "episodic", text,
    transformed_text: text, emotional_weight: 0.5, repression: index === 1 ? 0.8 : 0.1, mutation_rate: 0.3,
    linked_traces: [], mood_tags: [], origin: "observed", last_recalled_at: null, times_recalled: 0,
    last_dream_return_at: null, times_returned_in_dream: 0, recallability: 0.7, decay: 0, status: index === 1 ? "suppressed" : "active"
  }));
  traces.find((trace) => trace.id === "d")!.date = "2026-10-01";
  // Simulate the safety filter removing the first fragment and deduplicating
  // another one. Positional ID matching would now attribute every recall wrong.
  const allowed = [...new Set(fragments.slice(1))];
  const selection: MemorySelection = {
    mode: "poem", selected_trace_ids: ids, direct_trace_ids: ids.slice(0, 5), indirect_trace_ids: ids.slice(5),
    suppressed_trace_ids: ["a"], prompt_fragments: allowed, memory_prompt_fragments: allowed
  };
  const repetition = { ...poem.repetition_pressure!, repeated_images: [], repeated_locations: [], repeated_words: [], repeated_pairs: [], soft_avoid: [] };
  const context: GenerationContext = {
    date: "2026-12-05", age_months: 184, age_display: "15 yaş 4 ay", state, world, sources: poem.sources,
    input_analysis: analysis, mood: poem.mood, mood_sentence: poem.mood_sentence, daily_life: dailyLife,
    walk_state: poem.walk_state, personality_settings: personality, memory_fragments: allowed,
    memory_selection: selection, repetition_pressure: repetition
  };
  const before = structuredClone(selection);
  const compact = selectCompactPoemMemory(context, traces);
  assert.deepEqual(selection, before, "compilation must not mutate retrieval metadata");
  assert.deepEqual(compact.selected_trace_ids, ["b", "c", "d", "a"]);
  assert.deepEqual(compact.direct_trace_ids, ["a", "b"]);
  assert.deepEqual(compact.indirect_trace_ids, ["c", "d"]);
  assert.deepEqual(compact.suppressed_trace_ids, ["a"]);
  assert.deepEqual(compact.memory_prompt_fragments, [b, c, d, a]);
  assert.deepEqual(selectCompactPoemMemory(context, [] as MemoryTrace[]).selected_trace_ids, [], "unknown provenance must never be guessed");
  const languageEdge = "memory attention voice Unutulan söz beklenmedik anda yön değiştirdi yarım itiraz kendine başka neden buldu sessizce soldu yavaşça eğildi şimdi sustu";
  const languageTrace = { ...traces[0], id: "language-edge", text: languageEdge, transformed_text: languageEdge };
  const languageSelection = { ...selection, selected_trace_ids: [languageTrace.id], direct_trace_ids: [languageTrace.id], indirect_trace_ids: [], suppressed_trace_ids: [], prompt_fragments: [languageEdge], memory_prompt_fragments: [languageEdge] };
  const { analyzeGeneratedLanguage } = await import("../lib/languageValidator");
  assert.equal(analyzeGeneratedLanguage(languageEdge).severe, false, "the full trace passes the language guard");
  assert.equal(analyzeGeneratedLanguage(languageEdge.split(" ").slice(0, 16).join(" ")).severe, true, "truncation makes the retained fragment fail");
  const languageCompact = selectCompactPoemMemory({ ...context, memory_selection: languageSelection }, [languageTrace]);
  assert.deepEqual(languageCompact.selected_trace_ids, [], "a fragment rejected after truncation must not count as recalled");
  assert.deepEqual(languageCompact.memory_prompt_fragments, []);
  const compactContext = { ...context, memory_selection: compact, memory_fragments: compact.memory_prompt_fragments };
  const prompt = buildCompactPoemPrompt(compactContext);
  for (const fragment of compact.memory_prompt_fragments) assert.ok(prompt.includes(fragment));
  assert.ok(!prompt.includes(e));
  assert.match(prompt, /Bastırılmış kalıntı: Unutulan söz/);
  assert.match(prompt, /Dolaylı çağrışım: Verilmemiş cevap/);
  assert.match(prompt, /Miras kalan ritim:/);
  assert.match(prompt, /Miras kalan üslup:/);
  assert.match(prompt, /İç ses:/);
  assert.doesNotMatch(prompt, /selected_trace_ids|hidden_voice_traits|private_prompt_note|provider=/);
  const changedVoice = structuredClone(compactContext);
  changedVoice.personality_settings.hidden_voice_traits.panic_comedy = 0;
  changedVoice.personality_settings.tone_balance.sentimental_leak = 0.9;
  assert.notEqual(buildCompactPoemPrompt(changedVoice), prompt, "private voice settings must reach the actual prompt");
  const changedGenetics = structuredClone(compactContext);
  changedGenetics.input_analysis.global.rhythm_notes = "Duraksayan uzun cümleler birbirini kesmeden yavaşça ilerlesin.";
  changedGenetics.input_analysis.global.repeated_phrases = ["BU DİZE ASLA KOPYALANMAMALI"];
  const geneticPrompt = buildCompactPoemPrompt(changedGenetics);
  assert.notEqual(geneticPrompt, prompt);
  assert.ok(!geneticPrompt.includes("BU DİZE ASLA KOPYALANMAMALI"));
  const dreamParams = { date: context.date, poem, dailyLife: context.daily_life, state, repetition, memorySelection: { ...selection, mode: "dream" as const }, personalitySettings: personality, inputAnalysis: analysis };
  const compactDream = selectCompactDreamMemory(dreamParams, traces);
  assert.deepEqual(compactDream.selected_trace_ids, ["a", "c", "d"]);
  assert.match(buildCompactDreamPrompt({ ...dreamParams, memorySelection: compactDream }), /İç ses:/);
  const externalTraces = [a, b, c].map((fragment, index) => ({ ...traces[index], id: `external-${index}`, source: "source" as const, kind: "external_pressure" as const, text: fragment, transformed_text: fragment }));
  const externalIds = externalTraces.map((trace) => trace.id);
  const externalOnly = { ...selection, selected_trace_ids: externalIds, direct_trace_ids: externalIds, indirect_trace_ids: [], suppressed_trace_ids: [], prompt_fragments: [a, b, c], memory_prompt_fragments: [a, b, c] };
  assert.equal(selectCompactPoemMemory({ ...context, memory_selection: externalOnly }, externalTraces).selected_trace_ids.length, 2, "external sources cannot occupy every compact memory slot");

  await writeJsonFile("data/memory/traces/2026-12-02.json", { version: 1, date: "2026-12-02", traces });
  await writeJsonFile("data/settings/personality_settings.json", personality);
  await writeJsonFile("data/analysis/input_poems_analysis.json", analysis);
  process.env.OPENAI_API_KEY = "offline-fixture";
  const requests: Array<{ name: string; input: string }> = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    const body = JSON.parse(String(init?.body));
    const name = body.text.format.name;
    requests.push({ name, input: body.input });
    const output = name === "ucu_beden_poem_title" ? { title: "Ertelenmiş İtiraz" }
      : name === "ucu_beden_dream" ? { title: "Unutulan Yanıt", dream_text: "Söylenmemiş söz kendini unuttu.\nBekleyen yanıt benden erken uyandı.", symbols: ["unutulan yanıt"], mood_after: "Sessiz ve kararsız.", memory_mutations: ["Yanıt verilmeden yön değiştirdi."] }
      : { poem: "Yarım bir söz bıraktım.\nBenden önce yoruldu.\nSesimi kıstım.\nSusmak bile gecikti.", mood_sentence: "Bugünkü hali: Dalgın ve kararsız." };
    return Response.json({ output_text: JSON.stringify(output) });
  };
  const generatedPoem = await generatePoemWithLLM(context);
  assert.deepEqual(generatedPoem.memory_selection, compact, "saved poem must record only prompt-visible memories");
  assert.deepEqual(generatedPoem.memory_fragments, compact.memory_prompt_fragments);
  const poemRequests = requests.filter((request) => request.name === "ucu_beden_daily_poem");
  assert.ok(poemRequests.length > 0);
  for (const request of poemRequests) {
    for (const fragment of generatedPoem.memory_selection!.memory_prompt_fragments) assert.ok(request.input.includes(fragment));
    assert.ok(!request.input.includes(e));
    assert.match(request.input, /Miras kalan ritim:/);
  }
  // No explicit settings here: the live dream entry point must load them too.
  const generatedDream = await generateDream({ ...dreamParams, personalitySettings: undefined, inputAnalysis: undefined });
  assert.deepEqual(generatedDream.memory_selection, compactDream);
  for (const request of requests.filter((item) => item.name === "ucu_beden_dream")) {
    assert.match(request.input, /İç ses:/);
    assert.match(request.input, /Miras kalan ritim:/);
    for (const fragment of generatedDream.memory_selection!.memory_prompt_fragments) assert.ok(request.input.includes(fragment));
    assert.ok(!request.input.includes(b));
  }
  const projected = previewMemoryCycleEffects({ date: context.date, recalled_at: "2026-12-05T12:00:00Z", traces,
    poem_selection: generatedPoem.memory_selection!, dream_selection: generatedDream.memory_selection!, sources: [] });
  const recalls = new Map(projected.traces.map((trace) => [trace.id, trace.times_recalled]));
  assert.equal(recalls.get("a"), 2);
  assert.equal(recalls.get("b"), 1);
  assert.equal(recalls.get("c"), 2);
  assert.equal(recalls.get("d"), 2);
  for (const id of ["removed", "duplicate-a", "technical", "e"]) assert.equal(recalls.get(id), 0);
  console.log(JSON.stringify({ status: "passed", checks: ["voice_and_genetic_prompt_wiring", "trace_provenance_after_filter_and_dedup", "actual_provider_prompts_match_saved_selection", "recall_updates_exclude_unsent_traces"], network: "mocked", archive_mutations: 0 }));
} finally {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalKey;
  process.chdir(repo);
  await fs.rm(dir, { recursive: true, force: true });
}
