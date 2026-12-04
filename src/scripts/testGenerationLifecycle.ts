import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DailyLifeRecord, DailyPoem, DreamRecord, InputPoemsAnalysis, UcuBedenState } from "../lib/types";
import type { GenerationCandidate, GenerationJournal, LifecycleFaultPoint } from "../lib/generationLifecycle";

const repo = process.cwd();
const originalFetch = globalThis.fetch;
const originalRename = fs.rename;
const fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ucu-lifecycle-"));
const readFixture = async <T>(name: string): Promise<T> => JSON.parse(await fs.readFile(path.join(repo, name), "utf8")) as T;
const [poemFixture, dreamFixture, lifeFixture, analysis] = await Promise.all([
  readFixture<DailyPoem>("data/generated_poems/2026-12-04.json"),
  readFixture<DreamRecord>("data/dreams/2026-12-04.json"),
  readFixture<DailyLifeRecord>("data/daily_life/2026-12-04.json"),
  readFixture<InputPoemsAnalysis>("data/analysis/input_poems_analysis.json")
]);
process.chdir(fixtureRoot);
globalThis.fetch = async () => { throw new Error("Lifecycle regression tests must never call a live provider."); };

try {
  const storage = await import("../lib/fileStorage");
  const { runGenerationLifecycle, withGenerationLock } = await import("../lib/generationLifecycle");
  const { parseGenerationArgs, assertGenerationDate, addCalendarDays } = await import("../lib/scheduler");
  const { writeJsonFile, readJsonFile, readState, listGeneratedPoems, listMemoryTraces, pathExists, storagePaths } = storage;
  const target = (relative: string) => path.join(fixtureRoot, relative);
  const reset = async () => {
    await fs.rm(target("data"), { recursive: true, force: true });
    await fs.rm(target(".cache"), { recursive: true, force: true });
    await storage.ensureDataDirs();
  };
  const generation = () => ({
    ...structuredClone(poemFixture.generation), provider: "openai" as const,
    language_validation_passed: true, language_violations: [], surface_validation_passed: true,
    surface_violations: [], surface_validation_status: "accepted" as const, publication: undefined
  });
  const candidate = async (date: string, kind: "poem" | "dream" = "poem"): Promise<GenerationCandidate> => {
    const previous = await readState();
    const dailyLife = { ...structuredClone(lifeFixture), date, generated_at: `${date}T06:00:00.000Z` };
    const sources = { ...structuredClone(poemFixture.sources), date, collected_at: `${date}T05:50:00.000Z` };
    const memory = { mode: kind, selected_trace_ids: [], direct_trace_ids: [], indirect_trace_ids: [], suppressed_trace_ids: [], prompt_fragments: [], memory_prompt_fragments: [] };
    const record = kind === "poem" ? {
      ...structuredClone(poemFixture), date, generated_at: `${date}T06:00:00.000Z`,
      age_months: previous.age_months + 1, age_display: `${previous.age_months + 1} ay`,
      title: "Ertelenmiş İtiraz", poem_text: "Yarım bir söz bıraktım.\nBenden önce yoruldu.", sources,
      daily_life: dailyLife, generation: generation(), memory_selection: memory, memory_fragments: []
    } : {
      ...structuredClone(dreamFixture), date, source_date: date, generated_at: `${date}T07:00:00.000Z`,
      title: "Unutulan Yanıt", dream_text: "Söylenmemiş söz kendini unuttu.\nBekleyen yanıt benden erken uyandı.",
      generation: generation(), memory_selection: memory, memory_mutations: ["Yanıt verilmeden yön değiştirdi."], image_path: null, visual_prompt: ""
    };
    return { record, snapshot: { previous_state: previous, input_analysis: analysis, daily_life: dailyLife, ...(kind === "poem" ? { sources } : {}) } };
  };
  const journal = (date: string, kind = "poem") => readJsonFile<GenerationJournal | null>(`data/generation_runs/${date}-${kind}.json`, null);

  assert.deepEqual(parseGenerationArgs(["--date=2024-02-29"]), { force: false, date: "2024-02-29" });
  assert.deepEqual(parseGenerationArgs(["--date", "2026-12-04", "--force"]), { force: true, date: "2026-12-04" });
  assert.equal(addCalendarDays("2024-02-28", 1), "2024-02-29");
  assert.equal(addCalendarDays("0099-12-31", 1), "0100-01-01");
  for (const value of ["2026-02-29", "2026-02-31", "2026-13-01", "2026-00-01", "0000-01-01", "../state", "2026-12-4", "", "2026-12-04=bad"]) {
    assert.throws(() => assertGenerationDate(value));
  }
  for (const args of [["--date"], ["--date="], ["--unknown"], ["--force", "-f"], ["--date=2026-12-04", "--date=2026-12-05"]]) {
    assert.throws(() => parseGenerationArgs(args));
  }

  await reset();
  assert.deepEqual(await readJsonFile("missing.json", { missing: true }), { missing: true });
  const emptyState = await readState();
  assert.equal(emptyState.age_months, 0);
  for (const invalid of [{}, null, { ...emptyState, age_months: "183" }, { ...emptyState, last_generated_date: "2026-02-31" }, { ...emptyState, home_memory: {} }]) {
    await writeJsonFile(storagePaths.state, invalid);
    await assert.rejects(readState(), /Invalid state shape/);
  }
  await fs.writeFile(target(storagePaths.state), "{\"age_months\":");
  await assert.rejects(readState(), /Invalid JSON/);
  await assert.rejects(readJsonFile("data", {}), (error: unknown) => (error as NodeJS.ErrnoException).code === "EISDIR");
  const legacyState = { ...emptyState, external_memory: undefined };
  await writeJsonFile(storagePaths.state, legacyState);
  assert.deepEqual((await readState()).external_memory, emptyState.external_memory);
  await writeJsonFile("atomic.json", { version: 1, payload: "old" });
  fs.rename = (async () => { throw Object.assign(new Error("injected rename failure"), { code: "EIO" }); }) as typeof fs.rename;
  await assert.rejects(writeJsonFile("atomic.json", { version: 2, payload: "new" }), /injected rename failure/);
  fs.rename = originalRename;
  assert.deepEqual(await readJsonFile("atomic.json", null), { version: 1, payload: "old" });
  assert.equal((await fs.readdir(fixtureRoot)).filter((file) => file.includes(".tmp-")).length, 0);

  await reset();
  let createCount = 0;
  const mock = await candidate("2026-12-05");
  mock.record.generation.provider = "mock";
  const provisional = await runGenerationLifecycle({ date: "2026-12-05", kind: "poem", create: async () => { createCount += 1; return mock; } });
  assert.equal(provisional.status, "provisional");
  assert.equal(await pathExists("data/generated_poems/2026-12-05.json"), false);
  assert.equal(await pathExists("data/daily_life/2026-12-05.json"), false);
  assert.equal(await pathExists("data/sources/2026-12-05.json"), false);
  assert.equal(await pathExists(storagePaths.state), false);
  assert.equal((await readState()).age_months, 0);
  assert.equal((await listMemoryTraces()).length, 0);
  const accepted = await runGenerationLifecycle({ date: "2026-12-05", kind: "poem", create: async () => { createCount += 1; return candidate("2026-12-05"); } });
  assert.equal(accepted.status, "generated");
  assert.equal(createCount, 2);
  assert.equal(accepted.journal?.attempt, 2);
  assert.equal(accepted.journal?.stage, "complete");
  assert.equal((await readState()).generated_days, 1);
  assert.equal((await readState()).age_months, 1);

  for (const point of ["after_journal", "after_publish", "after_memory", "after_memory_committed", "after_complete"] as LifecycleFaultPoint[]) {
    await reset();
    let generations = 0;
    await assert.rejects(runGenerationLifecycle({ date: "2026-12-05", kind: "poem",
      create: async () => { generations += 1; return candidate("2026-12-05"); },
      fault: async (stage) => { if (stage === point) throw new Error(`injected:${point}`); }
    }), new RegExp(`injected:${point}`));
    assert.equal((await journal("2026-12-05"))?.stage, point === "after_memory_committed" ? "memory_committed" : point === "after_complete" ? "complete" : "generated");
    const recovered = await runGenerationLifecycle({ date: "2026-12-05", kind: "poem",
      create: async () => { generations += 1; throw new Error("published text must not regenerate during recovery"); }
    });
    assert.equal(generations, 1);
    assert.equal(recovered.journal?.stage, "complete");
    assert.equal((await listGeneratedPoems()).length, 1);
    assert.equal((await readState()).generated_days, 1);
    assert.equal((await readState()).age_months, 1);
    assert.equal(await pathExists(".cache/generation.lock"), false);
  }

  // Real memory rebuild, not a mocked increment: retries cannot double-recall a trace.
  await reset();
  await runGenerationLifecycle({ date: "2026-12-04", kind: "poem", create: () => candidate("2026-12-04") });
  const trace = (await listMemoryTraces()).find((item) => item.source === "poem")!;
  assert.ok(trace);
  const second = await candidate("2026-12-05");
  second.record.memory_selection = { mode: "poem", selected_trace_ids: [trace.id], direct_trace_ids: [trace.id], indirect_trace_ids: [], suppressed_trace_ids: [], prompt_fragments: [trace.transformed_text], memory_prompt_fragments: [trace.transformed_text] };
  await assert.rejects(runGenerationLifecycle({ date: "2026-12-05", kind: "poem", create: async () => second,
    fault: async (point) => { if (point === "after_memory") throw new Error("memory commit interrupted before checkpoint"); }
  }), /memory commit interrupted/);
  assert.equal((await listMemoryTraces()).find((item) => item.id === trace.id)?.times_recalled, 1);
  await runGenerationLifecycle({ date: "2026-12-05", kind: "poem", create: async () => { throw new Error("do not generate twice"); } });
  assert.equal((await listMemoryTraces()).find((item) => item.id === trace.id)?.times_recalled, 1);
  assert.equal((await readState()).age_months, 2);
  assert.equal((await readState()).generated_days, 2);

  // The next day automatically replays an unfinished dream before taking its state snapshot.
  await assert.rejects(runGenerationLifecycle({ date: "2026-12-05", kind: "dream", create: () => candidate("2026-12-05", "dream"),
    fault: async (point) => { if (point === "after_publish") throw new Error("night stopped"); }
  }), /night stopped/);
  await runGenerationLifecycle({ date: "2026-12-06", kind: "poem", create: async () => {
    assert.equal((await journal("2026-12-05", "dream"))?.stage, "complete");
    assert.equal((await readState()).generated_days, 2, "a dream never ages the poet");
    return candidate("2026-12-06");
  } });
  assert.equal((await readState()).age_months, 3);
  assert.equal((await readState()).memory_layers?.dim_suppressed.filter((value) => value === "Yanıt verilmeden yön değiştirdi.").length, 1);
  await assert.rejects(runGenerationLifecycle({ date: "2026-12-03", kind: "poem", create: () => candidate("2026-12-03") }), /retrospective/);
  await assert.rejects(runGenerationLifecycle({ date: "2026-12-04", kind: "poem", force: true, create: () => candidate("2026-12-04") }), /immutable/);
  await runGenerationLifecycle({ date: "2026-12-04", kind: "dream", create: () => candidate("2026-12-04", "dream") });
  assert.equal((await readState()).age_months, 3, "a catch-up dream does not change the published poem count");

  // A report created at a year boundary is visible in both the initial memory
  // commit and its replay. Otherwise the retry would silently change state.
  await reset();
  for (let day = 0; day < 11; day += 1) {
    const date = addCalendarDays("2026-11-20", day);
    await runGenerationLifecycle({ date, kind: "poem", create: () => candidate(date) });
  }
  const boundaryDate = "2026-12-01";
  await assert.rejects(runGenerationLifecycle({ date: boundaryDate, kind: "poem", create: () => candidate(boundaryDate),
    fault: async (point) => { if (point === "after_memory") throw new Error("year boundary interrupted"); }
  }), /year boundary interrupted/);
  const beforeReplay = {
    state: await readState(), traces: await listMemoryTraces(), index: await storage.readMemoryIndex(),
    reports: await storage.listYearlyReports(), vocabulary: await readJsonFile(storagePaths.vocabularyMemory, null)
  };
  assert.equal(beforeReplay.reports.length, 1);
  assert.equal(beforeReplay.state.age_months, 12);
  await runGenerationLifecycle({ date: boundaryDate, kind: "poem", create: async () => { throw new Error("no year-boundary regeneration"); } });
  assert.deepEqual({
    state: await readState(), traces: await listMemoryTraces(), index: await storage.readMemoryIndex(),
    reports: await storage.listYearlyReports(), vocabulary: await readJsonFile(storagePaths.vocabularyMemory, null)
  }, beforeReplay);

  await reset();
  const unsafe = await candidate("2026-12-05");
  unsafe.record.generation.surface_violations = [{ kind: "raw_source_unsafe", severity: "severe", matches: ["private source"] }];
  const held = await runGenerationLifecycle({ date: "2026-12-05", kind: "poem", create: async () => unsafe });
  assert.equal(held.status, "provisional");
  assert.equal((await listGeneratedPoems()).length, 0);
  assert.equal((await listMemoryTraces()).length, 0);
  assert.equal(await pathExists(storagePaths.state), false);

  // Existing legacy writing is not silently migrated, upgraded, or overwritten.
  await reset();
  const legacyMock = (await candidate("2026-12-04")).record;
  legacyMock.generation.provider = "mock";
  await writeJsonFile("data/generated_poems/2026-12-04.json", legacyMock);
  const beforeLegacy = await fs.readFile(target("data/generated_poems/2026-12-04.json"), "utf8");
  const existing = await runGenerationLifecycle({ date: "2026-12-04", kind: "poem", create: async () => { throw new Error("legacy migration forbidden"); } });
  assert.equal(existing.status, "existing");
  assert.equal(existing.journal, null);
  assert.equal(await fs.readFile(target("data/generated_poems/2026-12-04.json"), "utf8"), beforeLegacy);
  assert.equal(await pathExists(storagePaths.state), false);
  let inconsistentCreateCalls = 0;
  await assert.rejects(runGenerationLifecycle({ date: "2026-12-05", kind: "poem", create: async () => {
    inconsistentCreateCalls += 1;
    return candidate("2026-12-05");
  } }), /State does not agree/);
  assert.equal(inconsistentCreateCalls, 0, "a missing state with an existing archive must fail before any generation");
  await writeJsonFile(storagePaths.state, { ...emptyState, generated_days: 1, age_months: 1, last_generated_date: "2026-12-04" });
  await assert.rejects(runGenerationLifecycle({ date: "2026-12-05", kind: "poem", create: async () => {
    const wrongAge = await candidate("2026-12-05");
    (wrongAge.record as DailyPoem).age_months = 1;
    return wrongAge;
  } }), /must have age_months 2/);
  assert.equal(await pathExists("data/generated_poems/2026-12-05.json"), false);
  assert.equal((await readState()).age_months, 1);

  await reset();
  await withGenerationLock(async () => {
    await assert.rejects(withGenerationLock(async () => {}), /Another generation owns/);
  });
  await fs.mkdir(target(".cache/generation.lock"), { recursive: true });
  await fs.writeFile(target(".cache/generation.lock/owner.json"), JSON.stringify({ pid: 2_000_000_000, hostname: os.hostname(), token: "dead-fixture" }));
  let acquired = false;
  await withGenerationLock(async () => { acquired = true; });
  assert.equal(acquired, true, "only a dead PID on the same host can be reclaimed");
  assert.equal(await pathExists(".cache/generation.lock"), false);

  console.log(JSON.stringify({ status: "passed", checks: ["strict_dates_and_flags", "missing_only_fallback_and_state_shape", "atomic_write_failure_preserves_old_file", "provisional_retry_without_age_or_memory", "five_crash_boundaries", "persisted_recall_idempotency", "cross_day_cross_kind_recovery", "year_boundary_replay_equivalence", "immutable_legacy_and_force_guard", "archive_state_and_age_consistency", "single_writer_and_stale_pid_recovery"], live_provider_calls: 0, archive_mutations: 0 }));
} finally {
  fs.rename = originalRename;
  globalThis.fetch = originalFetch;
  process.chdir(repo);
  await fs.rm(fixtureRoot, { recursive: true, force: true });
}
