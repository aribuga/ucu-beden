import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { promisify } from "node:util";
import {
  listSources, readJsonFile, readWorld, resolvePath, storagePaths, writeJsonFile
} from "./fileStorage";
import { readGeneticLines } from "./geneticSafety";
import { analyzeGeneratedLanguage } from "./languageValidator";
import { generateVisualImage } from "./openaiImageProvider";
import { isBlockingSurfaceViolation } from "./publicationPolicy";
import { assertGenerationDate } from "./scheduler";
import { analyzeGeneratedPoemSurface } from "./surfaceValidator";
import { createDreamVisual, createPoemVisual } from "./visualEngine";
import { inspectVisualImagePath, publicPathToDiskPath } from "./visualFileStatus";
import type { DailyPoem, DreamRecord, VisualKind, VisualMetadata } from "./types";

export type VisualRefreshItem = {
  date: string;
  kind: VisualKind;
  source_hash: string;
  source_review: "reviewed_archive";
};
export type VisualRefreshRequest = {
  version: 1;
  id: string;
  from: string;
  to: string;
  style_version: string;
  max_items_per_run: number;
  preview_only?: boolean;
  items: VisualRefreshItem[];
};
type RefreshEntry = {
  status: "running" | "generated" | "complete" | "failed";
  attempts: number;
  source_hash: string;
  previous_image_path: string | null;
  image_sha256?: string;
  visual?: VisualMetadata;
  error: string | null;
};
export type VisualRefreshResult = {
  version: 1;
  id: string;
  scope_hash: string;
  from: string;
  to: string;
  style_version: string;
  items: Record<string, RefreshEntry>;
};
type Hooks = {
  generate?: typeof generateVisualImage;
  /** Offline fault injection only. */
  afterGenerated?: () => Promise<void>;
};
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const keyFor = (item: VisualRefreshItem) => `${item.date}-${item.kind}`;
const shortError = (error: unknown) => String(error instanceof Error ? error.message : error).replace(/\s+/gu, " ").slice(0, 400);
const command = promisify(execFile);

export function assertRefreshId(id: string): void {
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/u.test(id)) throw new Error("Invalid visual refresh request ID");
}

function validateRequest(value: unknown, id: string): asserts value is VisualRefreshRequest {
  if (!object(value) || value.version !== 1 || value.id !== id || typeof value.style_version !== "string" ||
      !value.style_version.trim() || !Number.isSafeInteger(value.max_items_per_run) ||
      Number(value.max_items_per_run) < 1 || Number(value.max_items_per_run) > 100 ||
      ("preview_only" in value && typeof value.preview_only !== "boolean") ||
      !Array.isArray(value.items) || !value.items.length || value.items.length > 200) {
    throw new Error("Invalid or unbounded visual refresh request");
  }
  assertGenerationDate(value.from);
  assertGenerationDate(value.to);
  if (value.from > value.to) throw new Error("Refresh date range is reversed");
  const seen = new Set<string>();
  for (const item of value.items) {
    if (!object(item) || !["poem", "dream"].includes(String(item.kind)) ||
        typeof item.source_hash !== "string" || !/^[a-f0-9]{64}$/u.test(item.source_hash) ||
        item.source_review !== "reviewed_archive") throw new Error("Refresh requires reviewed, hash-pinned archive entries");
    assertGenerationDate(item.date);
    if (item.date < value.from || item.date > value.to) throw new Error("Refresh item is outside the approved date range");
    const key = `${item.date}-${item.kind}`;
    if (seen.has(key)) throw new Error("Duplicate refresh item");
    seen.add(key);
  }
}

function allowedImagePath(id: string, item: VisualRefreshItem, imagePath: unknown): imagePath is string {
  return typeof imagePath === "string" && ["webp", "png", "jpeg"].some((format) =>
    imagePath === `/generated/visuals/refresh-${id}/${keyFor(item)}.${format}`);
}

async function imageHash(imagePath: string): Promise<string> {
  return sha(await fs.readFile(resolvePath(publicPathToDiskPath(imagePath))));
}

async function verifyCandidate(request: VisualRefreshRequest, item: VisualRefreshItem, entry: RefreshEntry): Promise<void> {
  const visual = entry.visual;
  if (!visual || visual.date !== item.date || visual.type !== item.kind || visual.provider !== "openai" ||
      visual.fallback || visual.error || visual.last_attempt_error ||
      !allowedImagePath(request.id, item, visual.image_path) || !entry.image_sha256 ||
      visual.visual_concept?.source_hash !== item.source_hash ||
      visual.style_reference?.version !== request.style_version ||
      !["arena", "cache"].includes(visual.style_reference.status) || !visual.style_reference.references.length ||
      !(await inspectVisualImagePath(visual.image_path)).usable ||
      await imageHash(visual.image_path) !== entry.image_sha256) {
    throw new Error(`Refresh candidate failed verification: ${keyFor(item)}`);
  }
}

/** Only explicit image/result paths can enter a production checkpoint. */
async function checkpoint(paths: string[]): Promise<void> {
  if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_REF !== "refs/heads/main") {
    throw new Error("Git checkpoints require the main-branch Actions workflow");
  }
  await command("git", ["add", "--", ...paths]);
  const { stdout } = await command("git", ["diff", "--cached", "--name-only"]);
  const staged = stdout.trim().split("\n").filter(Boolean);
  if (!staged.length) return;
  if (staged.some((file) => !file.startsWith("data/visuals/") &&
      !file.startsWith("data/visual_refresh/results/") &&
      !file.startsWith("public/generated/visuals/refresh-"))) {
    throw new Error("Unrelated staged files found; refusing an image checkpoint");
  }
  await command("git", ["commit", "-m", "[publish-only] Checkpoint reviewed archive visuals"]);
  for (let attempt = 0; ; attempt += 1) {
    try { await command("git", ["push", "origin", "HEAD:main"]); break; }
    catch (error) {
      const detail = `${shortError(error)} ${(error as { stderr?: string }).stderr ?? ""}`;
      if (attempt >= 1 || /non-fast-forward|fetch first|rejected|authentication|permission|denied|403/iu.test(detail)) throw error;
      await new Promise(resolve => setTimeout(resolve, 1_500));
    }
  }
}

/** A manual archive illustration never republishes text or updates age/memory. */
export async function runVisualRefresh(options: {
  requestId: string;
  dryRun?: boolean;
  checkpointGit?: boolean;
}, hooks: Hooks = {}) {
  assertRefreshId(options.requestId);
  const raw = await readJsonFile<unknown>(`data/visual_refresh/requests/${options.requestId}.json`, null);
  validateRequest(raw, options.requestId);
  const request = raw;
  const previewOnly = request.preview_only === true;
  const items = [...request.items].sort((a, b) => a.date.localeCompare(b.date) || Number(a.kind === "dream") - Number(b.kind === "dream"));
  // Batch size and preview approval may change after a canary; content and style stay fixed.
  const scopeHash = sha(JSON.stringify({ version: 1, id: request.id, from: request.from, to: request.to,
    style_version: request.style_version, items }));
  const settings = await readJsonFile<{ version?: string }>("data/settings/visual_style.json", {});
  if (settings.version !== request.style_version) throw new Error("Visual style changed after the refresh was reviewed");
  const resultPath = `data/visual_refresh/results/${request.id}.json`;
  const prior = await readJsonFile<VisualRefreshResult | null>(resultPath, null);
  if (prior && (prior.version !== 1 || prior.id !== request.id || prior.scope_hash !== scopeHash || !object(prior.items))) {
    throw new Error("Refresh scope changed; use a newly reviewed request instead");
  }
  const result: VisualRefreshResult = prior ?? { version: 1, id: request.id, scope_hash: scopeHash,
    from: request.from, to: request.to, style_version: request.style_version, items: {} };
  const approvedKeys = new Set(items.map(keyFor));
  if (Object.entries(result.items).some(([key, entry]) => !approvedKeys.has(key) || !object(entry) ||
      !["running", "generated", "complete", "failed"].includes(entry.status) ||
      !Number.isSafeInteger(entry.attempts) || entry.attempts < 1)) throw new Error("Invalid refresh result journal");
  const [world, sources, geneticLines] = await Promise.all([readWorld(), listSources(), readGeneticLines()]);
  const records = new Map<string, { record: DailyPoem | DreamRecord; text: string }>();

  // Validate the complete approved scope before spending any API credits.
  for (const item of items) {
    const file = `${item.kind === "poem" ? storagePaths.generatedPoems : storagePaths.dreams}/${item.date}.json`;
    const record = await readJsonFile<DailyPoem | DreamRecord | null>(file, null);
    const text = record && ("poem_text" in record ? record.poem_text : record.dream_text)?.trim();
    if (!record || record.date !== item.date || !text || sha(item.kind + "\n" + text) !== item.source_hash) {
      throw new Error(`Reviewed source changed or is missing: ${keyFor(item)}`);
    }
    if ([record.title, text].some((field) => analyzeGeneratedLanguage(field).severe)) {
      throw new Error(`Reviewed source failed Turkish validation: ${keyFor(item)}`);
    }
    const report = await analyzeGeneratedPoemSurface({ title: record.title, poem_text: text }, {
      date: item.date, world, sources, geneticLines, recentPoems: [], traces: [], mode: item.kind
    });
    const hard = report.surface_violations.filter(isBlockingSurfaceViolation);
    if (hard.length) throw new Error(`Reviewed source failed current safety validation: ${keyFor(item)} (${hard.map(v => v.kind).join(", ")})`);
    const entry = result.items[keyFor(item)];
    if (entry && entry.source_hash !== item.source_hash) throw new Error("Refresh journal source hash mismatch");
    if (entry?.status === "complete" || entry?.status === "generated") {
      await verifyCandidate(request, item, entry);
      if (entry.status === "complete") {
        const current = await readJsonFile<VisualMetadata | null>(`${storagePaths.visuals}/${keyFor(item)}.json`, null);
        if (JSON.stringify(current) !== JSON.stringify(entry.visual)) throw new Error(`Completed cover metadata changed: ${keyFor(item)}`);
      }
    }
    records.set(keyFor(item), { record, text });
  }
  const count = (status: RefreshEntry["status"]) => items.filter(item => result.items[keyFor(item)]?.status === status).length;
  const remainingPreviewSlots = () => Math.max(0, request.max_items_per_run - count("generated") - count("complete"));
  if (options.dryRun) return { status: "dry_run", total: items.length,
    completed: count("complete"), previewed: count("generated"), attempted: 0, failed: 0,
    next_items: items.filter(item => result.items[keyFor(item)]?.status !== "complete" &&
      (!previewOnly || result.items[keyFor(item)]?.status !== "generated"))
      .slice(0, previewOnly ? remainingPreviewSlots() : request.max_items_per_run).map(keyFor) };
  if (options.checkpointGit && (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_REF !== "refs/heads/main")) {
    throw new Error("Git checkpoints require the main-branch Actions workflow");
  }
  let attempted = 0;
  let failed = 0;
  const publish = async (item: VisualRefreshItem, entry: RefreshEntry) => {
    await verifyCandidate(request, item, entry);
    const metadataPath = `${storagePaths.visuals}/${keyFor(item)}.json`;
    await writeJsonFile(metadataPath, entry.visual!);
    result.items[keyFor(item)] = { ...entry, status: "complete", error: null };
    await writeJsonFile(resultPath, result);
    if (options.checkpointGit) await checkpoint([metadataPath, resultPath, publicPathToDiskPath(entry.visual!.image_path!)]);
    console.log(JSON.stringify({ stage: "visual_refresh", status: "complete", item: keyFor(item), image_path: entry.visual!.image_path }));
  };
  for (const item of items) {
    const key = keyFor(item);
    let entry = result.items[key];
    if (entry?.status === "complete") continue;
    if (entry?.status === "generated") {
      if (!previewOnly) await publish(item, entry);
      continue;
    }
    // Preview limits are cumulative. Retrying a reviewed two-image canary
    // cannot create two more images or publish the staged candidates.
    if (previewOnly && remainingPreviewSlots() === 0) break;
    if (attempted >= request.max_items_per_run) break;
    if ((entry?.attempts ?? 0) >= 3) throw new Error(`Refresh attempt limit reached; inspect ${key} before retrying`);
    const { record, text } = records.get(key)!;
    const existing = await readJsonFile<VisualMetadata | null>(`${storagePaths.visuals}/${key}.json`, null);
    const fresh = item.kind === "poem" ? createPoemVisual(record as DailyPoem) : createDreamVisual(record as DreamRecord);
    const input: VisualMetadata = { ...existing, ...fresh, image_path: existing?.image_path ?? null,
      visual_concept: undefined, style_reference: undefined, last_attempt_error: null };
    entry = { status: "running", attempts: (entry?.attempts ?? 0) + 1, source_hash: item.source_hash,
      previous_image_path: entry?.previous_image_path ?? existing?.image_path ?? null, error: null };
    result.items[key] = entry;
    await writeJsonFile(resultPath, result);
    attempted += 1;
    let generated: VisualMetadata;
    try {
      generated = await (hooks.generate ?? generateVisualImage)(input, text, {
        force: true, outputNamespace: `refresh-${request.id}`, requireStyleReferences: true
      });
      if (generated.last_attempt_error || generated.error || generated.fallback ||
          !allowedImagePath(request.id, item, generated.image_path)) {
        throw new Error(generated.last_attempt_error || generated.error || "No verified replacement was generated; previous cover retained");
      }
      entry = { ...entry, status: "generated", visual: generated,
        image_sha256: await imageHash(generated.image_path), error: null };
      await verifyCandidate(request, item, entry);
    } catch (error) {
      result.items[key] = { ...entry, status: "failed", error: shortError(error) };
      await writeJsonFile(resultPath, result);
      if (options.checkpointGit) await checkpoint([resultPath]);
      console.log(JSON.stringify({ stage: "visual_refresh", status: "failed", item: key, error: shortError(error) }));
      failed += 1;
      // Stop on provider failure; do not burn the rest of a large campaign's budget.
      break;
    }
    result.items[key] = entry;
    await writeJsonFile(resultPath, result);
    if (previewOnly && options.checkpointGit) await checkpoint([resultPath, publicPathToDiskPath(entry.visual!.image_path!)]);
    await hooks.afterGenerated?.();
    if (previewOnly) {
      console.log(JSON.stringify({ stage: "visual_refresh", status: "preview", item: key, image_path: entry.visual!.image_path }));
      continue;
    }
    await publish(item, entry);
  }
  const completed = count("complete");
  return { status: failed ? "failed" : previewOnly ? "preview" : completed === items.length ? "complete" : "partial",
    total: items.length, completed, previewed: count("generated"), attempted, failed };
}
