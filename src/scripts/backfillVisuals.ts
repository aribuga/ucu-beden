import {
  ensureDataDirs,
  listDreams,
  listGeneratedPoems,
  pathExists,
  readJsonFile,
  storagePaths,
  writeJsonFile
} from "../lib/fileStorage";
import { generateVisualImage } from "../lib/openaiImageProvider";
import { assertGenerationDate, todayInIstanbul } from "../lib/scheduler";
import { isVisualEligible } from "../lib/publicationPolicy";
import type { DailyPoem, DreamRecord, VisualKind, VisualMetadata } from "../lib/types";
import { createDreamVisual, createPoemVisual } from "../lib/visualEngine";
import { findExistingVisualImage, reconcileVisualImagePath, visualImageIsUsable } from "../lib/visualFileStatus";

type BackfillStats = {
  total: number;
  metadata_created: number;
  path_repaired: number;
  images_generated: number;
  fallback_kept: number;
  skipped: number;
  errors: number;
  completed_dates: string[];
  skipped_dates: string[];
  failed: Array<{ date: string; error: string }>;
};

function optionValue(args: string[], name: string): string | undefined {
  return args.find((arg) => arg.startsWith(`${name}=`))?.split("=")[1];
}

function numberOption(args: string[], name: string, fallback: number): number {
  const value = optionValue(args, name);
  if (value === undefined) return fallback;
  if (!/^\d+$/u.test(value)) throw new Error(name + " must be a nonnegative integer");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(name + " is too large");
  return parsed;
}

function inRange(date: string, from?: string, to?: string): boolean {
  return (!from || date >= from) && (!to || date <= to);
}

function newStats(total: number): BackfillStats {
  return {
    total,
    metadata_created: 0,
    path_repaired: 0,
    images_generated: 0,
    fallback_kept: 0,
    skipped: 0,
    errors: 0,
    completed_dates: [],
    skipped_dates: [],
    failed: []
  };
}

function recordFailure(stats: BackfillStats, type: VisualKind, date: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  stats.errors += 1;
  stats.failed.push({ date: `${type}:${date}`, error: message.replace(/\s+/g, " ").slice(0, 240) });
}

async function wait(ms: number): Promise<void> {
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const supported = /^(?:--dry-run|--images-only|--reviewed|--(?:kind|from|to|limit|delay-ms)=.+)$/u;
  if (args.some((arg) => !supported.test(arg))) throw new Error("Unknown or incomplete visual backfill option");
  const flags = args.map((arg) => arg.split("=")[0]);
  if (new Set(flags).size !== flags.length) throw new Error("Duplicate visual backfill option");
  const dryRun = args.includes("--dry-run");
  const kindFilter = optionValue(args, "--kind");
  if (kindFilter && !["poem", "dream"].includes(kindFilter)) throw new Error("Use --kind=poem or --kind=dream");
  if (args.includes("--force")) throw new Error("Backfill only supports missing images");

  const imagesOnly = args.includes("--images-only");
  const from = optionValue(args, "--from");
  const to = optionValue(args, "--to");
  if (from) assertGenerationDate(from);
  if (to) assertGenerationDate(to);
  if (from && to && from > to) throw new Error("--from must not be later than --to");
  const limit = numberOption(args, "--limit", Number.POSITIVE_INFINITY);
  const delayMs = numberOption(args, "--delay-ms", Number(process.env.OPENAI_IMAGE_DELAY_MS) || 1_200);
  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 60_000) throw new Error("Image delay must be between 0 and 60000 milliseconds");
  const shouldDelay = Boolean(process.env.OPENAI_API_KEY?.trim());
  const localDate = todayInIstanbul();
  const [allPoems, allDreams] = await Promise.all([listGeneratedPoems(), listDreams()]);
  const reviewed = args.includes("--reviewed");
  if (reviewed && (!kindFilter || !from || from !== to || !/^\d{4}-\d{2}-\d{2}$/.test(from))) {
    throw new Error("--reviewed requires one exact date (--from=DATE --to=DATE) and --kind");
  }
  const eligible = (record: DailyPoem | DreamRecord) => {
    return isVisualEligible(record, { reviewed }) && inRange(record.date, from, to);
  };
  const poems = kindFilter === "dream" ? [] : allPoems.filter(eligible).reverse();
  const dreams = kindFilter === "poem" ? [] : allDreams.filter(eligible).reverse();
  if (reviewed && poems.length + dreams.length !== 1) throw new Error("Reviewed text missing or ineligible");
  if (!dryRun) await ensureDataDirs();
  const poemStats = newStats(poems.length);
  const dreamStats = newStats(dreams.length);
  let attempted = 0;

  const processVisual = async ({
    date,
    kind,
    visualPath,
    createVisual,
    sourceText,
    stats,
    updateDream
  }: {
    date: string;
    kind: VisualKind;
    visualPath: string;
    createVisual: () => VisualMetadata;
    sourceText: string;
    stats: BackfillStats;
    updateDream?: (visual: VisualMetadata) => Promise<void>;
  }) => {
    try {
      const exists = await pathExists(visualPath);
      if (imagesOnly && !exists) {
        stats.skipped += 1;
        stats.skipped_dates.push(date);
        return;
      }
      const stored = exists ? await readJsonFile<VisualMetadata | null>(visualPath, null) : null;
      const storedReconciled = stored ? await reconcileVisualImagePath(stored) : null;
      if (!stored && await findExistingVisualImage(date, kind)) {
        stats.skipped += 1;
        stats.skipped_dates.push(date);
        return;
      }
      if (dryRun) {
        if (storedReconciled?.hadUsableImage) {
          stats.skipped += 1;
          stats.skipped_dates.push(date);
        } else {
          attempted += 1;
          console.log(JSON.stringify({ stage: "visual_backfill_item", status: "would_generate", type: kind, date }));
        }
        return;
      }
      if (storedReconciled?.repaired) {
        await writeJsonFile(visualPath, storedReconciled.visual);
        await updateDream?.(storedReconciled.visual);
        stats.path_repaired += 1;
        console.log(
          JSON.stringify({
            stage: "visual_backfill_item",
            status: storedReconciled.hadUsableImage
              ? "path_repaired"
              : storedReconciled.reason === "missing_file" || storedReconciled.reason === "missing_image_path"
                ? "missing_path_cleared"
                : "invalid_image_cleared",
            type: kind,
            date,
            image_path: storedReconciled.visual.image_path,
            reason: storedReconciled.reason
          })
        );
      }

      if (storedReconciled && (await visualImageIsUsable(storedReconciled.visual))) {
        stats.skipped += 1;
        stats.skipped_dates.push(date);
        return;
      }

      const refreshed = createVisual();
      const visual = storedReconciled
        ? {
            ...refreshed,
            ...storedReconciled.visual,
            visual_prompt: refreshed.visual_prompt,
            negative_prompt: refreshed.negative_prompt,
            visual_brief: refreshed.visual_brief,
            visual_brief_generation: refreshed.visual_brief_generation,
            style_tags: refreshed.style_tags
          }
        : refreshed;
      if (!stored) stats.metadata_created += 1;

      const generated = await generateVisualImage(visual, sourceText);
      await writeJsonFile(visualPath, generated);
      await updateDream?.(generated);
      attempted += 1;
      if (generated.provider === "openai") {
        stats.images_generated += 1;
        stats.completed_dates.push(date);
        console.log(JSON.stringify({ stage: "visual_backfill_item", status: "generated", type: kind, date, image_path: generated.image_path }));
      } else {
        stats.fallback_kept += 1;
        recordFailure(stats, kind, date, generated.error ?? "Image generation failed; fallback kept.");
        console.log(JSON.stringify({ stage: "visual_backfill_item", status: "failed", type: kind, date, error: generated.error }));
      }
      if (shouldDelay) await wait(delayMs);
    } catch (error) {
      attempted += 1;
      recordFailure(stats, kind, date, error);
      console.log(JSON.stringify({ stage: "visual_backfill_item", status: "failed", type: kind, date, error: String(error) }));
    }
  };

  for (const poem of poems) {
    if (attempted >= limit) break;
    await processVisual({
      date: poem.date,
      kind: "poem",
      visualPath: `${storagePaths.visuals}/${poem.date}-poem.json`,
      createVisual: () => createPoemVisual(poem),
      sourceText: poem.poem_text,
      stats: poemStats
    });
  }

  for (const dream of dreams) {
    if (attempted >= limit) break;
    await processVisual({
      date: dream.date,
      kind: "dream",
      visualPath: `${storagePaths.visuals}/${dream.date}-dream.json`,
      createVisual: () => createDreamVisual(dream),
      sourceText: dream.dream_text,
      stats: dreamStats,
      updateDream: async (visual) => {
        if (dream.image_path === visual.image_path) return;
        const updatedDream: DreamRecord = { ...dream, image_path: visual.image_path };
        await writeJsonFile(`${storagePaths.dreams}/${dream.date}.json`, updatedDream);
      }
    });
  }

  if (reviewed && poemStats.errors + dreamStats.errors > 0) process.exitCode = 1;
  console.log(
    JSON.stringify(
      {
        status: poemStats.errors + dreamStats.errors ? "completed_with_failures" : "completed",
        dry_run: dryRun,
        images_only: imagesOnly,
        from: from ?? null,
        to: to ?? null,
        local_date_europe_istanbul: localDate,
        limit: Number.isFinite(limit) ? limit : null,
        delay_ms: delayMs,
        attempted,
        poems: poemStats,
        dreams: dreamStats,
        failed_dates: [
          ...poemStats.failed.map((item) => item.date),
          ...dreamStats.failed.map((item) => item.date)
        ]
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(JSON.stringify({ stage: "visual_backfill", status: "failed", error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
