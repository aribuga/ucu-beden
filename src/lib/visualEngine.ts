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

const negativePrompt = "photographic portraits, pensive seated figures, photographic skin and hair detail, lens blur, cinematic lighting, literal retellings, typography, logos, watermarks, grid layouts";

export const airbrushStyle = [
  "Make a dreamlike digital airbrush illustration in a vertical 4:5 frame. Start with the change in feeling. Give it a physical consequence: something may lose its weight, change scale or meet another form in an impossible way. Invent that relationship anew for this work.",
  "Draw the outer shapes as if cut by hand from a mask. Leave broad areas of flat color; spray soft, uneven pigment into just part of a shape and let the rest stay bare. Put a small, crisp overlap beside a feathered edge. Let the pigment show where the spray runs out. Keep the depth shallow. Select a dominant field color and a contrasting accent for this feeling before consulting the board. Imagine the swatches in grayscale when studying their edges so that their colors do not determine this work’s palette.",
  "The attached board contains twelve isolated details of paint handling. Study the edge of the paint in all twelve. Invent the subject and framing independently. If a human detail is essential, draw it as a cropped graphic fragment. Fill one continuous frame.",
  `Avoid ${negativePrompt}.`
].join(" ");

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
