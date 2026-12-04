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

const negativePrompt = "photographic skin, pores, nails or beauty retouching, product photographs, polished 3D renders, ray-traced glass, caustics, cinematic lighting, camera depth of field, generic romantic symbols, uniform blur, vector cut-paper shapes, typography, logos, watermarks, reference collages";

export const airbrushStyle = [
  "An original painted airbrush illustration in a vertical 4:5 frame. Every visible surface, including the empty background, is sprayed pigment on a continuous painted support. The result must read immediately as an invented painting, with tactile, slightly awkward shapes.",
  "Construct volume from three or four broad painted value zones joined by soft sprayed transitions. Keep visible uneven pigment mottling inside the forms, soft overspray at some contours and a few deliberate firm edges. Highlights are small painted patches. Background and objects share the same grain and painted color; there is no lens focus or physically simulated illumination.",
  "Simplify and distort anatomy and objects into plump, asymmetrical silhouettes. If a body fragment appears, give it invented pigment colors and the material of a painted prop. Use compressed shallow space and one clear physical tension. Preserve a little naivety in the modelling. Do not polish the picture into a realistic photograph or a commercial render.",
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
        ? "Primary paint reference: closely follow its visible pigment, broad painted modelling, contour softness and simplified shape language."
        : "Secondary material reference only: borrow a small amount of its surface behavior.";
    return `Image ${index + 1}: ${scope} ${item.note}`;
  });
  return [
    `MEDIUM — THIS GOVERNS THE ENTIRE IMAGE\n${airbrushStyle}`,
    referenceNotes.length
      ? `PAINT REFERENCE\n${referenceNotes.join("\n")}\nRepaint the new subject below in this painted language. Borrow the medium, not the reference's objects, anatomy, pose, layout, lettering or signature. Any realistic material named in the scene must be translated into opaque or softly waxy painted color. Deliver one continuous painting.`
      : "PAINT REFERENCE\nNo reference image is attached. Follow the painted medium above throughout.",
    `WORK\n${role}`,
    `PHYSICAL SCENE\n${concept.scene}`,
    `COMPOSITION\n${concept.composition}`,
    `PALETTE\n${concept.palette}`,
    `INNER TENSION\n${concept.feeling}\nExpress this through the relation of painted shapes, never by adding a human facial expression or a familiar emotional symbol.`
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
