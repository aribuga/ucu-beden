import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import sharp from "sharp";

import { buildVisualPrompt } from "./visualEngine";
import { readVisualConcept, VISUAL_CONCEPT_VERSION } from "./visualFeeling";
import { planVisualDirection, type RecentVisualScene } from "./visualDirection";
import { listFiles, readJsonFile, resolvePath, storagePaths } from "./fileStorage";
import { loadVisualReferences, type VisualReferenceBundle } from "./visualStyleReferences";
import { requestVisualJson } from "./visualProviderRequest";
import type { VisualMetadata } from "./types";
import {
  inspectVisualImageFile,
  inspectVisualImagePath,
  publicVisualImagePath,
  type VisualImageInspection,
  type VisualMetadataWithImageStatus,
  visualImageIsUsable
} from "./visualFileStatus";

type ImageFormat = "png" | "webp" | "jpeg";
type ImageQuality = "low" | "medium" | "high";
type OpenAIImageSize = "768x960" | "1024x1024" | "1024x1536" | "1536x1024";

type GenerateVisualOptions = {
  force?: boolean;
  /** Reviewed archive refreshes publish a new URL and retain the old image. */
  outputNamespace?: string;
  requireStyleReferences?: boolean;
};

type OpenAIImageResponse = {
  data?: Array<{ b64_json?: string }>;
  error?: { message?: string };
};

const FINAL_WIDTH = 768;
const FINAL_HEIGHT = 960;
const DEFAULT_VALIDATION_ATTEMPTS = 1;

function imageFormat(value: string | undefined): ImageFormat {
  return value === "png" || value === "jpeg" ? value : "webp";
}

function imageQuality(value: string | undefined): ImageQuality {
  return value === "medium" || value === "high" ? value : "low";
}

function apiImageSize(value: string | undefined): OpenAIImageSize {
  if (value === "1024x1280") return "1024x1536"; // Legacy portrait configuration.
  if (value === "1024x1536" || value === "1024x1024" || value === "1536x1024") {
    return value;
  }
  return "768x960";
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, " ").slice(0, 240);
}

function promptHash(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex");
}

function withImageStatus(visual: VisualMetadata, image_status: VisualMetadataWithImageStatus["image_status"]): VisualMetadata {
  return { ...visual, image_status } as VisualMetadataWithImageStatus;
}

async function shouldSkip(visual: VisualMetadata, force: boolean): Promise<boolean> {
  if (force || !visual.image_path) {
    return false;
  }
  return visualImageIsUsable(visual);
}

function validationAttempts(): number {
  const parsed = Number(process.env.OPENAI_IMAGE_VALIDATION_ATTEMPTS);
  return Number.isFinite(parsed) ? Math.min(5, Math.max(1, Math.floor(parsed))) : DEFAULT_VALIDATION_ATTEMPTS;
}

function inspectionSummary(inspection: VisualImageInspection): string {
  return [
    inspection.reason ?? "unknown_image_validation_failure",
    inspection.alpha_mean === undefined ? null : `alpha_mean=${inspection.alpha_mean}`,
    inspection.transparent_ratio === undefined ? null : `transparent_ratio=${inspection.transparent_ratio}`,
    inspection.luminance_stddev === undefined ? null : `luminance_stddev=${inspection.luminance_stddev}`,
    inspection.edge_score === undefined ? null : `edge_score=${inspection.edge_score}`,
    inspection.strong_edge_ratio === undefined ? null : `strong_edge_ratio=${inspection.strong_edge_ratio}`,
    inspection.entropy === undefined ? null : `entropy=${inspection.entropy}`
  ]
    .filter(Boolean)
    .join("; ");
}

async function writeAirbrushImage(rawImage: Buffer, diskPath: string, format: ImageFormat): Promise<void> {
  const output = sharp(rawImage).flatten({ background: "#14172a" }).resize(FINAL_WIDTH, FINAL_HEIGHT, { fit: "cover" });
  if (format === "webp") await output.webp({ quality: 85, effort: 6 }).toFile(diskPath);
  else await output.toFormat(format).toFile(diskPath);
}

async function requestImage(args: {
  apiKey: string;
  model: string;
  prompt: string;
  size: OpenAIImageSize;
  quality: ImageQuality;
  references: VisualReferenceBundle["references"];
}): Promise<Buffer> {
  const fields = { model: args.model, prompt: args.prompt, n: 1, size: args.size, quality: args.quality, output_format: "png" };
  const hasReferences = args.references.length > 0;
  let payload: BodyInit;
  if (hasReferences) {
    const form = new FormData();
    for (const [index, reference] of args.references.entries()) {
      const extension = reference.mimeType === "image/jpeg" ? "jpg" : reference.mimeType === "image/png" ? "png" : "webp";
      form.append("image[]", new Blob([new Uint8Array(reference.data)], { type: reference.mimeType }), `style-${index + 1}.${extension}`);
    }
    for (const [key, value] of Object.entries(fields)) form.set(key, String(value));
    payload = form;
  } else {
    payload = JSON.stringify(fields);
  }
  const body = await requestVisualJson<OpenAIImageResponse>(`https://api.openai.com/v1/images/${hasReferences ? "edits" : "generations"}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${args.apiKey}`, ...(!hasReferences ? { "Content-Type": "application/json" } : {}) },
    body: payload
  }, "OpenAI image", 240_000);
  const encoded = body.data?.[0]?.b64_json;
  if (!encoded) throw new Error("OpenAI image returned invalid_image_payload.");
  return Buffer.from(encoded, "base64");
}

async function recentScenes(visual: VisualMetadata): Promise<RecentVisualScene[]> {
  const current = `${visual.date}-${visual.type}.json`;
  const files = (await listFiles(storagePaths.visuals, ".json"))
    .filter(file => /^\d{4}-\d{2}-\d{2}-(poem|dream)\.json$/u.test(path.basename(file)) &&
      path.basename(file) !== current && path.basename(file).slice(0, 10) <= visual.date)
    .reverse().slice(0, 12);
  const records = await Promise.all(files.map(file => readJsonFile<VisualMetadata | null>(file, null)));
  return records.flatMap(record => record?.visual_concept?.scene
    ? [{ scene: record.visual_concept.scene, form_family: record.visual_concept.form_family }] : []).slice(0, 4);
}

export async function generateVisualImage(
  visual: VisualMetadata,
  sourceText: string,
  options: GenerateVisualOptions = {}
): Promise<VisualMetadata> {
  if (options.outputNamespace !== undefined && !/^refresh-[a-z0-9][a-z0-9-]{0,70}$/u.test(options.outputNamespace)) {
    throw new Error("Invalid visual output namespace");
  }
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.OPENAI_IMAGE_MODEL?.trim() || "gpt-image-2.6-flare";
  const requestedSize = process.env.OPENAI_IMAGE_SIZE?.trim() || "768x960";
  const apiSize = apiImageSize(requestedSize);
  const quality = imageQuality(process.env.OPENAI_IMAGE_QUALITY);
  const format = imageFormat(process.env.OPENAI_IMAGE_FORMAT);

  if (await shouldSkip(visual, options.force ?? false)) {
    return withImageStatus({ ...visual, fallback: false, error: null }, "ready");
  }

  const staleInspection = visual.image_path ? await inspectVisualImagePath(visual.image_path) : null;
  const staleImageIssue = staleInspection && !staleInspection.usable ? inspectionSummary(staleInspection) : null;

  const source = sourceText?.trim() ?? "";
  const sourceHash = promptHash(visual.type + "\n" + source);
  const direction = planVisualDirection(visual.date, visual.type);
  let concept = visual.visual_concept?.source_hash === sourceHash && visual.visual_concept.version === VISUAL_CONCEPT_VERSION &&
    visual.visual_concept.form_family === direction.form.id && visual.visual_concept.composition_family === direction.composition.id
    ? visual.visual_concept : undefined;
  let reference: VisualReferenceBundle["provenance"] | undefined;
  let prompt = "";
  let inputHash: string | undefined;

  try {
    if (!apiKey) throw new Error("OPENAI_API_KEY is not configured.");
    if (!source) throw new Error("Visual reading requires the published text.");
    concept ??= await readVisualConcept(apiKey, visual.type, source, sourceHash, direction, await recentScenes(visual));
    const references = await loadVisualReferences({ date: visual.date, kind: visual.type, sourceHash, previous: visual.style_reference });
    reference = references.provenance;
    if (options.requireStyleReferences && (!references.references.length || !["arena", "cache"].includes(reference.status))) {
      throw new Error("Reviewed refresh requires a verified Are.na style reference; original cover retained.");
    }
    prompt = buildVisualPrompt(visual.type, concept, reference);
    inputHash = promptHash(JSON.stringify({ prompt, sourceHash, model, apiSize, quality, style: reference.version,
      references: reference.references.map(item => ({ id: item.block_id, sha256: item.sha256, role: item.role })) }));
    const fileName = `${visual.date}-${visual.type}.${format}`;
    const publicPath = options.outputNamespace
      ? `/generated/visuals/${options.outputNamespace}/${fileName}`
      : publicVisualImagePath(visual.date, visual.type, format);
    const diskPath = resolvePath(`public${publicPath}`);
    await fs.mkdir(path.dirname(diskPath), { recursive: true });

    let lastInspection: VisualImageInspection | null = null;
    const attempts = validationAttempts();
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const rawImage = await requestImage({ apiKey, model, prompt, size: apiSize, quality, references: references.references });
      const tempPath = `${diskPath}.tmp-${process.pid}-${Date.now()}-${attempt}.${format}`;
      try {
        await writeAirbrushImage(rawImage, tempPath, format);
      } catch (error) {
        await fs.rm(tempPath, { force: true });
        throw error;
      }
      const inspection = await inspectVisualImageFile(tempPath);
      if (inspection.usable) {
        await fs.rename(tempPath, diskPath);
        lastInspection = inspection;
        break;
      }
      lastInspection = inspection;
      await fs.rm(tempPath, { force: true });
      console.log(
        JSON.stringify({
          stage: "visual_image_validation",
          status: "failed",
          date: visual.date,
          type: visual.type,
          attempt,
          attempts,
          reason: inspection.reason,
          alpha_mean: inspection.alpha_mean,
          transparent_ratio: inspection.transparent_ratio,
          luminance_stddev: inspection.luminance_stddev,
          edge_score: inspection.edge_score,
          strong_edge_ratio: inspection.strong_edge_ratio,
          entropy: inspection.entropy
        })
      );
    }

    if (!lastInspection?.usable) {
      throw new Error(`Generated image failed validation after ${attempts} attempt(s): ${lastInspection ? inspectionSummary(lastInspection) : "no inspection result"}`);
    }

    return withImageStatus({
      ...visual,
      aspect_ratio: "4:5",
      generated_at: new Date().toISOString(),
      image_path: publicPath,
      provider: "openai",
      model,
      size: `${FINAL_WIDTH}x${FINAL_HEIGHT}`,
      api_size: apiSize,
      quality,
      output_format: format,
      feeling: { text: concept.feeling, source_hash: sourceHash },
      visual_concept: concept,
      style_reference: reference,
      visual_prompt: prompt,
      prompt_hash: promptHash(prompt),
      input_hash: inputHash,
      fallback: false,
      error: null,
      last_attempt_error: null
    }, "ready");
  } catch (error) {
    // A failed forced replacement must not hide a previously usable published cover.
    if (staleInspection?.usable) {
      return withImageStatus({ ...visual, fallback: false, error: null, last_attempt_error: shortError(error) }, "ready");
    }
    return withImageStatus({
      ...visual,
      aspect_ratio: "4:5",
      image_path: null,
      provider: "metadata-fallback",
      model,
      size: `${FINAL_WIDTH}x${FINAL_HEIGHT}`,
      api_size: apiSize,
      quality,
      output_format: format,
      feeling: concept ? { text: concept.feeling, source_hash: sourceHash } : undefined,
      visual_concept: concept,
      style_reference: reference,
      visual_prompt: prompt,
      prompt_hash: prompt ? promptHash(prompt) : undefined,
      input_hash: inputHash,
      fallback: true,
      error: staleImageIssue
        ? `${shortError(error)}; stored image is not usable: ${staleImageIssue}`
        : shortError(error)
    }, "failed");
  }
}
