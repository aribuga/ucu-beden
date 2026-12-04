import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ensureDataDirs, listDreams, listFiles, listGeneratedPoems, pathExists, readJsonFile, readState,
  resolvePath, storagePaths, writeJsonFile
} from "./fileStorage";
import { updateMemoryAfterPoem } from "./memoryEngine";
import { buildMemoryArchive, writeMemoryArchive } from "./memoryTraceEngine";
import { deriveCharacterEvolution } from "./characterEvolution";
import { evaluatePublication, withPublicationDecision, type PublicationDecision } from "./publicationPolicy";
import { assertGenerationDate } from "./scheduler";
import { maybeCreateYearlyReport } from "./yearlyReport";
import type { DailyLifeRecord, DailyPoem, DreamRecord, InputPoemsAnalysis, SourceBundle, SourceDigestRecord, UcuBedenState } from "./types";

export type GenerationKind = "poem" | "dream";
export type GenerationRecord = DailyPoem | DreamRecord;
export type GenerationSnapshot = {
  previous_state: UcuBedenState;
  input_analysis: InputPoemsAnalysis;
  daily_life?: DailyLifeRecord;
  sources?: SourceBundle;
  source_digest?: SourceDigestRecord;
};
export type GenerationCandidate = { record: GenerationRecord; snapshot: GenerationSnapshot };
export type GenerationJournal = {
  version: 1;
  date: string;
  kind: GenerationKind;
  stage: "provisional" | "generated" | "memory_committed" | "complete";
  attempt: number;
  updated_at: string;
  record_hash: string;
  publication: PublicationDecision;
  candidate: GenerationCandidate;
};
export type LifecycleFaultPoint = "after_journal" | "after_publish" | "after_memory" | "after_memory_committed" | "after_complete";
type LifecycleHooks = {
  commitMemory?: (journal: GenerationJournal) => Promise<void>;
  /** Fault injection is supplied by offline tests, never by a CLI environment flag. */
  fault?: (point: LifecycleFaultPoint, journal: GenerationJournal) => Promise<void>;
};
export type GenerationLifecycleResult = {
  status: "generated" | "recovered" | "existing" | "provisional";
  record: GenerationRecord;
  journal: GenerationJournal | null;
};

const LOCK_DIR = ".cache/generation.lock";
const RECLAIM_DIR = ".cache/generation-lock-recovery";
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const journalPath = (date: string, kind: GenerationKind) => `${storagePaths.generationRuns}/${date}-${kind}.json`;
export const generationArchivePath = (date: string, kind: GenerationKind) => `${kind === "poem" ? storagePaths.generatedPoems : storagePaths.dreams}/${date}.json`;

/** Visual repairs may update image_path without changing the published writing. */
function recordHash(record: GenerationRecord): string {
  const value = { ...record } as Record<string, unknown>;
  delete value.image_path;
  delete value.visual_prompt;
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function validateRecord(value: unknown, date: string, kind: GenerationKind): asserts value is GenerationRecord {
  if (!object(value) || value.date !== date || !object(value.generation) ||
      typeof value[kind === "poem" ? "poem_text" : "dream_text"] !== "string") {
    throw new Error(`Invalid ${kind} archive record for ${date}; refusing to overwrite it.`);
  }
}

async function readPublished(date: string, kind: GenerationKind): Promise<GenerationRecord | null> {
  const target = generationArchivePath(date, kind);
  const record = await readJsonFile<unknown>(target, null);
  if (record === null && !(await pathExists(target))) return null;
  validateRecord(record, date, kind);
  return record;
}

function validateJournal(value: unknown, file: string): asserts value is GenerationJournal {
  if (!object(value) || value.version !== 1 || (value.kind !== "poem" && value.kind !== "dream") ||
      !["provisional", "generated", "memory_committed", "complete"].includes(String(value.stage)) ||
      !Number.isSafeInteger(value.attempt) || Number(value.attempt) < 1 || !object(value.candidate) ||
      !object(value.candidate.snapshot) || !object(value.candidate.snapshot.previous_state) ||
      !object(value.candidate.snapshot.input_analysis)) throw new Error(`Invalid generation journal: ${file}`);
  assertGenerationDate(value.date);
  if (file !== journalPath(value.date, value.kind)) throw new Error(`Generation journal filename does not match its record: ${file}`);
  validateRecord(value.candidate.record, value.date, value.kind);
  if (recordHash(value.candidate.record) !== value.record_hash) throw new Error(`Generation journal snapshot failed its hash check: ${file}`);
}

async function readJournal(file: string): Promise<GenerationJournal | null> {
  const value = await readJsonFile<unknown>(file, null);
  if (value === null && !(await pathExists(file))) return null;
  validateJournal(value, file);
  return value;
}

function processIsAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException)?.code !== "ESRCH"; }
}

/** A single writer protects shared state across morning, dream, and recovery runs. */
export async function withGenerationLock<T>(work: () => Promise<T>): Promise<T> {
  const lockPath = resolvePath(LOCK_DIR);
  await fs.mkdir(path.dirname(lockPath), { recursive: true });
  const token = randomUUID();
  for (let attempt = 0; ; attempt += 1) {
    try { await fs.mkdir(lockPath); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") throw error;
      const reclaimPath = resolvePath(RECLAIM_DIR);
      try { await fs.mkdir(reclaimPath); }
      catch { throw new Error("Another generation is checking a stale lock; retry after it finishes."); }
      try {
        let owner: unknown;
        try { owner = JSON.parse(await fs.readFile(path.join(lockPath, "owner.json"), "utf8")); }
        catch { throw new Error("Generation lock has no readable owner; refusing to steal it. Check .cache/generation.lock before retrying."); }
        if (attempt > 0 || !object(owner) || owner.hostname !== os.hostname() || typeof owner.pid !== "number" ||
            !Number.isSafeInteger(owner.pid) || owner.pid <= 0 || processIsAlive(owner.pid)) {
          throw new Error("Another generation owns .cache/generation.lock; retry after it finishes.");
        }
        // Serialize reclaimers and re-read the owner under that guard. A second
        // reclaimer must never delete a newly acquired live lock.
        await fs.rm(lockPath, { recursive: true });
        await fs.mkdir(lockPath);
        break;
      } finally { await fs.rm(reclaimPath, { recursive: true }); }
    }
  }
  let ownerWritten = false;
  try {
    await fs.writeFile(path.join(lockPath, "owner.json"), JSON.stringify({ pid: process.pid, hostname: os.hostname(), token }), { flag: "wx", mode: 0o600 });
    ownerWritten = true;
    return await work();
  } finally {
    if (!ownerWritten) {
      // No other process can legitimately acquire a lock with an unknown owner.
      await fs.rm(lockPath, { recursive: true, force: true });
    } else try {
      const owner = JSON.parse(await fs.readFile(path.join(lockPath, "owner.json"), "utf8"));
      if (owner.token === token) await fs.rm(lockPath, { recursive: true });
    } catch (error) { if (!missing(error)) throw error; }
  }
}

async function writeSnapshotFiles(journal: GenerationJournal): Promise<void> {
  const { snapshot } = journal.candidate;
  if (journal.kind === "poem") {
    if (snapshot.sources) await writeJsonFile(`${storagePaths.sources}/${journal.date}.json`, snapshot.sources);
    if (snapshot.source_digest) await writeJsonFile(`${storagePaths.sourceDigests}/${journal.date}.json`, snapshot.source_digest);
    await writeJsonFile(storagePaths.inputAnalysis, snapshot.input_analysis);
  }
  if (snapshot.daily_life) {
    const target = `${storagePaths.dailyLife}/${journal.date}.json`;
    // A dream may reuse an older day's life record; it must not replace it.
    if (journal.kind === "poem" || !(await pathExists(target))) await writeJsonFile(target, snapshot.daily_life);
  }
}

/** Re-running this callback rebuilds counts from accepted files; it never increments counters blindly. */
export async function commitAcceptedGenerationMemory(journal: GenerationJournal): Promise<void> {
  const { record, snapshot } = journal.candidate;
  // The first commit and a replay must observe the same report history at a
  // 12-month boundary. Reports are themselves immutable and deterministic.
  if (journal.kind === "poem") await maybeCreateYearlyReport(record as DailyPoem);
  let state = await updateMemoryAfterPoem({ previousState: snapshot.previous_state, inputAnalysis: snapshot.input_analysis });
  if (journal.kind === "dream") {
    const dream = record as DreamRecord;
    const layers = state.memory_layers ?? { short_term: [], mid_term: [], long_term: [], dim_suppressed: [] };
    state = { ...state, memory_layers: { ...layers, dim_suppressed: [...new Set([...dream.memory_mutations, ...layers.dim_suppressed])].slice(0, 18) } };
  }
  const archive = await buildMemoryArchive();
  await writeMemoryArchive(archive);
  const [poems, dreams] = await Promise.all([listGeneratedPoems(), listDreams()]);
  const asOf = state.last_generated_date && state.last_generated_date > journal.date ? state.last_generated_date : journal.date;
  state.character_evolution = deriveCharacterEvolution({ date: asOf, poems, dreams, phase: "after" });
  await writeJsonFile(storagePaths.state, state);
}

async function finishJournal(journal: GenerationJournal, hooks: LifecycleHooks): Promise<GenerationJournal> {
  if (journal.stage === "provisional" || journal.stage === "complete") return journal;
  const file = journalPath(journal.date, journal.kind);
  const { record } = journal.candidate;
  if (!evaluatePublication(record).publishable) throw new Error(`Pending ${journal.kind} ${journal.date} no longer passes publication policy; review its journal before continuing.`);
  const stored = await readPublished(journal.date, journal.kind);
  if (stored && recordHash(stored) !== journal.record_hash) throw new Error(`Published ${journal.kind} ${journal.date} differs from its pending snapshot; refusing replacement.`);
  if (journal.stage === "generated") {
    await writeSnapshotFiles(journal);
    if (!stored) await writeJsonFile(generationArchivePath(journal.date, journal.kind), record);
    await hooks.fault?.("after_publish", journal);
    await (hooks.commitMemory ?? commitAcceptedGenerationMemory)(journal);
    await hooks.fault?.("after_memory", journal);
    journal = { ...journal, stage: "memory_committed", updated_at: record.generated_at };
    await writeJsonFile(file, journal);
    await hooks.fault?.("after_memory_committed", journal);
  }
  if (!stored && journal.stage === "memory_committed" && !(await pathExists(generationArchivePath(journal.date, journal.kind)))) {
    await writeJsonFile(generationArchivePath(journal.date, journal.kind), record);
  }
  journal = { ...journal, stage: "complete", updated_at: record.generated_at };
  await writeJsonFile(file, journal);
  await hooks.fault?.("after_complete", journal);
  return journal;
}

async function recoverPending(hooks: LifecycleHooks): Promise<Set<string>> {
  const recovered = new Set<string>();
  const files = await listFiles(storagePaths.generationRuns, ".json");
  const journals = (await Promise.all(files.map(readJournal))).filter((journal): journal is GenerationJournal => journal !== null);
  journals.sort((a, b) => a.date.localeCompare(b.date) || Number(a.kind === "dream") - Number(b.kind === "dream"));
  for (const journal of journals) {
    if (journal.stage !== "generated" && journal.stage !== "memory_committed") continue;
    await finishJournal(journal, hooks);
    recovered.add(`${journal.date}-${journal.kind}`);
  }
  return recovered;
}

export async function runGenerationLifecycle(args: {
  date: string;
  kind: GenerationKind;
  force?: boolean;
  create: () => Promise<GenerationCandidate>;
} & LifecycleHooks): Promise<GenerationLifecycleResult> {
  assertGenerationDate(args.date);
  return withGenerationLock(async () => {
    await ensureDataDirs();
    const recovered = await recoverPending(args);
    const file = journalPath(args.date, args.kind);
    const prior = await readJournal(file);
    const existing = await readPublished(args.date, args.kind);
    if (existing) {
      if (args.force) throw new Error(`Published ${args.kind} ${args.date} is immutable. --force retries unpublished attempts; it cannot replace published writing. Use backfill:visuals for missing images.`);
      return { status: recovered.has(`${args.date}-${args.kind}`) ? "recovered" : "existing", record: existing, journal: prior };
    }
    if (prior?.stage === "complete" || prior?.stage === "memory_committed") throw new Error(`Completed ${args.kind} ${args.date} is missing its archive file; restore it from its journal before continuing.`);
    const [allPoems, state] = await Promise.all([listGeneratedPoems(), readState()]);
    const livedPoems = allPoems.filter((poem) => poem.generation.publication?.status !== "provisional" &&
      !(poem.generation.provider === "mock" && poem.generation.publication));
    const latest = livedPoems.at(-1);
    if (state.generated_days !== livedPoems.length || state.age_months !== (latest?.age_months ?? 0) ||
        state.last_generated_date !== (latest?.date ?? null)) {
      throw new Error("State does not agree with the published poem archive. Restore or inspect data/state/ucu_beden_state.json before generating; age and history will not be reset automatically.");
    }
    if (args.kind === "poem") {
      if (latest && latest.date >= args.date) throw new Error(`Cannot create retrospective poem ${args.date} after published ${latest.date}. Historical backfill requires an explicit separate migration.`);
    }
    const candidate = await args.create();
    validateRecord(candidate.record, args.date, args.kind);
    candidate.record = withPublicationDecision(candidate.record);
    const decision = evaluatePublication(candidate.record);
    if (decision.publishable && args.kind === "poem" && (candidate.record as DailyPoem).age_months !== state.age_months + 1) {
      throw new Error(`New poem ${args.date} must have age_months ${state.age_months + 1}; refusing to reset or skip the poet's age.`);
    }
    let journal: GenerationJournal = {
      version: 1, date: args.date, kind: args.kind,
      stage: decision.publishable ? "generated" : "provisional",
      attempt: (prior?.attempt ?? 0) + 1, updated_at: candidate.record.generated_at,
      record_hash: recordHash(candidate.record), publication: decision, candidate
    };
    if (!decision.publishable) {
      await writeJsonFile(`${storagePaths.provisional}/${args.kind}/${args.date}.json`, journal);
      await writeJsonFile(file, journal);
      return { status: "provisional", record: candidate.record, journal };
    }
    await writeJsonFile(file, journal);
    await args.fault?.("after_journal", journal);
    journal = await finishJournal(journal, args);
    return { status: "generated", record: candidate.record, journal };
  });
}
