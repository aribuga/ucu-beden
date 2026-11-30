import { providerFailure, retryDelay } from "./providerFailure";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import sharp from "sharp";

import { resolvePath } from "./fileStorage";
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
};

type OpenAIImageResponse = {
  data?: Array<{ b64_json?: string }>;
  error?: { message?: string };
};

const API_URL = "https://api.openai.com/v1/images/generations";
const FINAL_WIDTH = 768;
const FINAL_HEIGHT = 960;
const DEFAULT_VALIDATION_ATTEMPTS = 1;

const sharedStyle =
  "Soft airbrushed pigment in a small remembered image. One recognizable silhouette and one drifting shape. Broad fields of color bleed into each other with a narrow luminous halo. Keep some deep negative space. Choose the palette from this work. Keep surfaces smooth; fine grain is applied after rendering.";

const kindExtensions = {
  poem: "Let the main form carry the poem’s emotional tension. Use one small shift in light or movement.",
  dream: "Allow the two forms to drift into one another as if their outlines are being forgotten."
} as const;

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

function promptFor(visual: VisualMetadata): string {
  return [
    sharedStyle,
    kindExtensions[visual.type],
    `Source for shapes and color: ${visual.visual_prompt}`,
    "Crop tightly around one form from this source. Let it occupy an edge of the frame and let a second form dissolve into open color. Translate a room or landscape into the curve of a single object. No photographic lighting, furniture arrangement or rendered room.",
    "Absolute image rule: no visible text of any kind. Do not render letters, words, captions, subtitles, handwriting, signage, labels, logos, watermarks, UI text, or fake alphabets.",
    "Use a fully opaque 4:5 composition with a readable light-dark silhouette. Avoid hard outlines, busy scenery, scratches, individual particles and visible brush marks.",
    `Avoid: ${visual.negative_prompt}; no premium concept art, no hyperrealistic render, no text, no typography, no UI mockup inside the image.`,
    "Compose for a 4:5 portrait crop. Keep important visual material away from the extreme top and bottom edges."
  ].join("\n\n");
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

async function writeAirbrushImage(rawImage: Buffer, diskPath: string, format: ImageFormat, seed: number): Promise<void> {
  // Smoothing at this working size removes material detail before the final grain.
  const soft = await sharp(rawImage).flatten({ background: "#14172a" })
    .resize(240, 300, { fit: "cover" }).blur(0.85).png().toBuffer();
  const { data, info } = await sharp(soft).resize(FINAL_WIDTH, FINAL_HEIGHT, { kernel: "cubic" })
    .modulate({ saturation: 1.08 }).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let state = seed >>> 0;
  for (let i = 0; i < data.length; i += info.channels) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const grain = Math.round((((state >>> 24) + ((state >>> 16) & 255) + ((state >>> 8) & 255)) / 255 - 1.5) * 8);
    for (let channel = 0; channel < 3; channel++) {
      data[i + channel] = Math.max(0, Math.min(255, data[i + channel] + grain));
    }
  }
  const output = sharp(data, { raw: info });
  if (format === "webp") await output.webp({ quality: 85, effort: 6 }).toFile(diskPath);
  else await output.toFormat(format).toFile(diskPath);
}

async function requestImage(args: {
  apiKey: string;
  model: string;
  prompt: string;
  size: OpenAIImageSize;
  quality: ImageQuality;
}): Promise<Buffer> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${args.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: args.model,
        prompt: args.prompt,
        n: 1,
        size: args.size,
        quality: args.quality,
        output_format: "png"
      })
    });
    const body = (await response.json()) as OpenAIImageResponse;
    const encoded = body.data?.[0]?.b64_json;
    if (response.ok && encoded) {
      return Buffer.from(encoded, "base64");
    }

    const failure = response.ok ? "invalid_image_payload" : providerFailure(response.status, body);
    const delay = retryDelay(response, failure, attempt + 1);
    if (delay === null) {
      throw new Error(`OpenAI image HTTP ${response.status} (${failure}): ${body.error?.message ?? "no image returned"}`);
    }
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  throw new Error("OpenAI image generation ended without an image.");
}

export async function generateVisualImage(
  visual: VisualMetadata,
  options: GenerateVisualOptions = {}
): Promise<VisualMetadata> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.OPENAI_IMAGE_MODEL?.trim() || "gpt-image-2.6-flare";
  const requestedSize = process.env.OPENAI_IMAGE_SIZE?.trim() || "768x960";
  const apiSize = apiImageSize(requestedSize);
  const quality = imageQuality(process.env.OPENAI_IMAGE_QUALITY);
  const format = imageFormat(process.env.OPENAI_IMAGE_FORMAT);
  const prompt = promptFor(visual);
  const hash = promptHash(prompt);

  if (await shouldSkip(visual, options.force ?? false)) {
    return withImageStatus({ ...visual, fallback: false, error: null }, "ready");
  }

  const staleInspection = visual.image_path ? await inspectVisualImagePath(visual.image_path) : null;
  const staleImageIssue = staleInspection && !staleInspection.usable ? inspectionSummary(staleInspection) : null;

  if (!apiKey) {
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
      prompt_hash: hash,
      fallback: true,
      error: staleImageIssue
        ? `OPENAI_API_KEY is not configured and stored image is not usable: ${staleImageIssue}`
        : "OPENAI_API_KEY is not configured."
    }, "failed");
  }

  try {
    const fileName = `${visual.date}-${visual.type}.${format}`;
    const publicPath = publicVisualImagePath(visual.date, visual.type, format);
    const diskPath = resolvePath(`public/generated/visuals/${fileName}`);
    await fs.mkdir(path.dirname(diskPath), { recursive: true });

    let lastInspection: VisualImageInspection | null = null;
    const attempts = validationAttempts();
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const rawImage = await requestImage({ apiKey, model, prompt, size: apiSize, quality });
      const tempPath = `${diskPath}.tmp-${process.pid}-${Date.now()}-${attempt}.${format}`;
      await writeAirbrushImage(rawImage, tempPath, format, visual.fallback_seed);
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
      prompt_hash: hash,
      fallback: false,
      error: null
    }, "ready");
  } catch (error) {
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
      prompt_hash: hash,
      fallback: true,
      error: staleImageIssue
        ? `${shortError(error)}; stored image is not usable: ${staleImageIssue}`
        : shortError(error)
    }, "failed");
  }
}
