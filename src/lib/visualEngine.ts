import { hashSeed } from "./random";
import type { DailyPoem, DreamRecord, VisualMetadata } from "./types";

const styleTags = [
  "airbrush",
  "soft blur",
  "digital illustration",
  "dreamy haze",
  "selective focus",
  "color bleeding",
  "dream still",
  "soft shading"
];

const palettes: Array<[string, string, string]> = [
  ["#ef6fb1", "#7bd5c7", "#172b5b"],
  ["#f5d45f", "#c56ecf", "#15385f"],
  ["#f19aa8", "#74b7d5", "#483d78"],
  ["#79c8aa", "#f0a3d3", "#152b38"],
  ["#cf7ac8", "#8dd3e7", "#4b315f"]
];

const negativePrompt = "literal retellings, photographic lighting, typography, logos, watermarks, grid layouts";

export const airbrushStyle =
  "Make a dreamlike digital airbrush illustration in a vertical 4:5 frame. Let the feeling suggest a gesture, an object, or an odd encounter. Give the forms simple, readable silhouettes, with an occasional awkward angle. Inside those edges, model volume with a large soft airbrush: broad pools of color, blurred shadows, and sparse surface detail. Choose one small detail to bring sharply into focus. Let an unexpected color bleed softly into a nearby surface. Draw the palette and the crop from the feeling of this particular piece. The attached board contains twelve isolated details of paint handling. Take only their edges, shading and highlights. Invent the subject, palette and composition from the feeling. Fill one continuous frame." +
  ` Avoid ${negativePrompt}.`;

export function createPoemVisual(poem: DailyPoem): VisualMetadata {
  const palette = palettes[hashSeed(`${poem.date}:poem-visual`) % palettes.length];
  return {
    date: poem.date,
    type: "poem",
    aspect_ratio: "4:5",
    source_id: poem.date,
    title: poem.title,
    generated_at: new Date().toISOString(),
    visual_prompt: "",
    negative_prompt: negativePrompt,
    alt_text: `${poem.title} şiirinin duygusal iklimini ve hafıza basıncını taşıyan airbrush yorumu.`,
    image_path: null,
    provider: "metadata-fallback",
    model: null,
    size: "768x960",
    quality: "low",
    output_format: "webp",
    fallback: true,
    error: null,
    visual_brief: null,
    visual_brief_generation: null,
    style_tags: styleTags,
    fallback_palette: palette,
    fallback_seed: hashSeed(`${poem.date}:poem-visual`)
  };
}

export function createDreamVisual(dream: DreamRecord): VisualMetadata {
  const palette = palettes[hashSeed(`${dream.date}:dream-visual`) % palettes.length];
  return {
    date: dream.date,
    type: "dream",
    aspect_ratio: "4:5",
    source_id: dream.source_date,
    title: dream.title,
    generated_at: new Date().toISOString(),
    visual_prompt: "",
    negative_prompt: negativePrompt,
    alt_text: `${dream.title} rüyasından uyanırken kalan hissin airbrush yorumu.`,
    image_path: null,
    provider: "metadata-fallback",
    model: null,
    size: "768x960",
    quality: "low",
    output_format: "webp",
    fallback: true,
    error: null,
    style_tags: [...styleTags, "fragmentary", "subconscious"],
    fallback_palette: palette,
    fallback_seed: hashSeed(`${dream.date}:dream-visual`)
  };
}
