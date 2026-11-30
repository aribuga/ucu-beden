import { hashSeed } from "./random";
import { buildCompactPoemVisualPrompt, visualSourceText } from "./compactCreativePrompt";
import type { DailyPoem, DreamRecord, VisualMetadata } from "./types";

const styleTags = [
  "airbrush",
  "soft blur",
  "low-resolution",
  "dreamy haze",
  "grainy texture",
  "color bleeding",
  "soft silhouette",
  "old digital wallpaper"
];

const palettes: Array<[string, string, string]> = [
  ["#ef6fb1", "#7bd5c7", "#172b5b"],
  ["#f5d45f", "#c56ecf", "#15385f"],
  ["#f19aa8", "#74b7d5", "#483d78"],
  ["#79c8aa", "#f0a3d3", "#152b38"],
  ["#cf7ac8", "#8dd3e7", "#4b315f"]
];

const negativePrompt = "stock photography, photorealistic lighting, commercial illustration, glossy 3D, hard outlines, typography, signage, logos, watermarks";

export function createPoemVisual(poem: DailyPoem): VisualMetadata {
  const palette = palettes[hashSeed(`${poem.date}:poem-visual`) % palettes.length];
  return {
    date: poem.date,
    type: "poem",
    aspect_ratio: "4:5",
    source_id: poem.date,
    title: poem.title,
    generated_at: new Date().toISOString(),
    visual_prompt: buildCompactPoemVisualPrompt(poem),
    negative_prompt: negativePrompt,
    alt_text: `${poem.title} şiirinin duygusal iklimini ve hafıza basıncını taşıyan soyut lo-fi görsel.`,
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
    visual_prompt: [
      "Rüyanın anlatısını oku. Gerçekleşen en belirgin dönüşümü, karşılaşmayı veya duyusal olayı görüntünün merkezine al. Neyin neye dönüştüğünü, kaydığını, göründüğünü veya kaybolduğunu bu rüyadan seç. Rüyanın kendi mekânı ve mantığı kompozisyonu belirlesin.",
      `Uyanırken kalan his: ${dream.mood_after}`,
      "Aşağıdaki yayımlanmış rüya görsel yorumun kaynağıdır. Görüntüde yazı kullanma.",
      visualSourceText(dream.dream_text)
    ].join("\n\n"),
    negative_prompt: negativePrompt,
    alt_text: `${dream.title} rüyasındaki bir anın airbrush yorumu.`,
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
