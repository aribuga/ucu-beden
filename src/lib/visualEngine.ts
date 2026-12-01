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
  "nonfigurative",
  "old digital wallpaper"
];

const palettes: Array<[string, string, string]> = [
  ["#ef6fb1", "#7bd5c7", "#172b5b"],
  ["#f5d45f", "#c56ecf", "#15385f"],
  ["#f19aa8", "#74b7d5", "#483d78"],
  ["#79c8aa", "#f0a3d3", "#152b38"],
  ["#cf7ac8", "#8dd3e7", "#4b315f"]
];

const negativePrompt = "faces, human figures, portraits, silhouettes of people, recognizable objects, architecture, landscapes, staged scenes, photographic lighting, glossy 3D, typography, logos, watermarks";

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
      "Rüyayı içinden oku. Rüya sürerken hissedilen şeyle uyanınca geriye kalan his arasındaki farkı bul. Bu ikisinin ilişkisini renk katmanlarının geçirgenliği, birbirine değmesi veya aralarındaki mesafeyle kur. Yüzeyin neresinin belirgin kalacağına bu rüyadan karar ver.",
      `Uyanırken kalan his: ${dream.mood_after}`,
      "Anlatıyı yalnızca duygusunu anlamak için oku. Rüyadaki kişileri, olayları ve mekânı resmetme.",
      visualSourceText(dream.dream_text)
    ].join("\n\n"),
    negative_prompt: negativePrompt,
    alt_text: `${dream.title} rüyasından uyanırken kalan hissin soyut airbrush yorumu.`,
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
