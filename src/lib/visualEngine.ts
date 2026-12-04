import { hashSeed } from "./random";
import type { DailyPoem, DreamRecord, VisualConcept, VisualKind, VisualMetadata } from "./types";
import type { VisualReferenceProvenance } from "./visualStyleReferences";

const styleTags = [
  "airbrush",
  "painted soft volume",
  "pigment grain",
  "selective highlights",
  "uncanny everyday objects",
  "tactile airbrush"
];

const palettes: Array<[string, string, string]> = [
  ["#ef6fb1", "#7bd5c7", "#172b5b"],
  ["#f5d45f", "#c56ecf", "#15385f"],
  ["#f19aa8", "#74b7d5", "#483d78"],
  ["#79c8aa", "#f0a3d3", "#152b38"],
  ["#cf7ac8", "#8dd3e7", "#4b315f"]
];

const negativePrompt = "photorealistic skin or pores, glossy product advertising, cinematic film stills, generic fantasy scenery, uniform Gaussian blur, vector cut-paper shapes, low-poly game rendering, typography, logos, watermarks, reference collages";

export const airbrushStyle = [
  "An original painted airbrush illustration in a vertical 4:5 frame. Its world is tactile, slightly awkward and quietly uncanny. Let the physical scene carry the feeling without illustrating every line of the text.",
  "Build simple, rounded volumes with broad sprayed color transitions and fine uneven pigment grain. Most contours gently lose themselves into adjacent color; keep just a few overlaps or tiny highlights crisp. The softness belongs to the paint and the shape, not a blur filter across the whole image. Retain dimensional, touchable forms rather than flat cut-paper silhouettes or a featureless gradient.",
  "Use shallow space, an intimate crop and a small, deliberate palette. A tiny waxy, wet or translucent accent may glint against a quieter matte field. Painted bodies or body fragments are welcome when the scene calls for them: simplified anatomy, no photographic skin detail, no automatic portrait. Preserve the object's oddness and the unoccupied space; do not beautify it into an advertisement.",
  `Avoid ${negativePrompt}.`
].join(" ");

export function buildVisualPrompt(kind: VisualKind, concept: VisualConcept, reference: VisualReferenceProvenance): string {
  const role = kind === "poem"
    ? "One suspended moment, one main physical relationship. Let the rhythm appear in spacing and tension."
    : "One remembered dream fragment. Break one physical rule through scale, material or gravity; keep the rest of the scene quiet and coherent.";
  const referenceNotes = reference.references.map((item, index) => {
    const scope = item.role === "legacy"
      ? "Fallback paint-detail board: borrow pigment and edge behavior only."
      : item.role === "primary"
        ? "Primary paint reference: borrow soft volume, contour behavior and the balance of matte and glint."
        : "Secondary material reference only: borrow a small amount of its surface behavior.";
    return `Image ${index + 1}: ${scope} ${item.note}`;
  });
  return [
    `WORK\n${role}`,
    `FEELING\n${concept.feeling}`,
    `PHYSICAL SCENE\n${concept.scene}`,
    `COMPOSITION\n${concept.composition}`,
    `PALETTE\n${concept.palette}`,
    `PAINT LANGUAGE\n${airbrushStyle}`,
    referenceNotes.length
      ? `REFERENCE ROLES\n${referenceNotes.join("\n")}\nUse the attached images as paint-language references only. Create the scene described above independently. Do not copy their subject, pose, layout, lettering or signature. The palette above leads; a compatible reference color may remain. Deliver one continuous image, never a board of samples.`
      : "REFERENCE ROLES\nNo reference image is attached. Follow the written paint language and the scene above."
  ].join("\n\n");
}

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
