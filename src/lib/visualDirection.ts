import type { VisualConcept, VisualKind } from "./types";

export type VisualForm = {
  id: string;
  label: string;
  noun: string;
  geometry: string;
};
export type VisualComposition = { id: string; instruction: string };
export type VisualDirection = { form: VisualForm; composition: VisualComposition };
export type RecentVisualScene = { scene: string; form_family?: string };

// These are editorial silhouettes, not interpretations of a poem. The complete
// work still supplies feeling, physical action, relationships and pigment color.
export const VISUAL_FORMS: readonly VisualForm[] = [
  { id: "ribbon", label: "Ribbon", noun: "ribbon", geometry: "One long flat band with two visible ends and a readable folded path; keep its thin edges." },
  { id: "elbow_tube", label: "Elbow tube", noun: "tube", geometry: "A bent hollow tube with two distinct openings and a continuous thick wall." },
  { id: "glove", label: "Glove", noun: "glove", geometry: "A soft empty glove with a clear cuff, thumb and finger divisions; no attached arm." },
  { id: "comb", label: "Comb", noun: "comb", geometry: "A long spine carrying a clear row of separated teeth; preserve the repeating gaps." },
  { id: "spoon", label: "Spoon", noun: "spoon", geometry: "A shallow concave bowl joined to a long narrow handle; both parts remain legible." },
  { id: "key", label: "Key", noun: "key", geometry: "A handled key with a long shaft and distinct cut teeth at one end; keep the tooth profile." },
  { id: "hinge", label: "Hinge", noun: "hinge", geometry: "Two flat leaves joined by a visible segmented pivot; show their angle and small screw holes." },
  { id: "ear", label: "Painted ear", noun: "ear", geometry: "A detached artificial ear with a clear outer rim, inner fold and lobe; use invented pigment colors." },
  { id: "ladder", label: "Ladder", noun: "ladder", geometry: "Two long rails joined by several separated rungs; keep the open spaces between them." },
  { id: "funnel", label: "Funnel", noun: "funnel", geometry: "A broad flared mouth narrowing into one long stem; keep the opening and tapered silhouette." },
  { id: "thread_spool", label: "Thread spool", noun: "thread spool", geometry: "Two distinct flanges around a narrow wound waist, with one short loose thread end." },
  { id: "boot", label: "Boot", noun: "boot", geometry: "An empty boot with a clear shaft opening, projecting toe and block heel; no leg." },
  { id: "hook", label: "Hook", noun: "hook", geometry: "One thick J-shaped hook with a visible pointed tip and mounting end; keep its open curve." },
  { id: "bell", label: "Bell", noun: "bell", geometry: "A flared bell with a visible rim, hanging loop and small clapper inside its mouth." },
  { id: "seed_pod", label: "Seed pod", noun: "seed pod", geometry: "A long ridged seed pod with several distinct chambers and a seam; avoid a featureless capsule." },
  { id: "scallop_shell", label: "Scallop shell", noun: "scallop shell", geometry: "A fan-shaped shell with radiating ribs and a scalloped rim; keep its broad fan silhouette." },
  { id: "fork", label: "Fork", noun: "fork", geometry: "A long-handled fork with three or four clearly separated tines; preserve the spaces between them." },
  { id: "cushion", label: "Cushion", noun: "cushion", geometry: "A square cushion with four distinct corners and a visible perimeter seam; retain its square footprint." },
  { id: "thimble", label: "Thimble", noun: "thimble", geometry: "A tapered finger cap with an open lower rim and a few deliberately enlarged surface dimples." },
  { id: "clothespin", label: "Clothespin", noun: "clothespin", geometry: "Two long opposing jaws joined by a clear pivot; preserve the pinching notch and split tail." },
  { id: "coil_spring", label: "Coil spring", noun: "coil spring", geometry: "A single helix of thick painted wire with several open turns and two visible end tips." },
  { id: "zipper", label: "Zipper", noun: "zipper", geometry: "Two short toothed tracks meeting at one large slider; preserve the open split and pull tab." },
  { id: "paintbrush", label: "Paintbrush", noun: "paintbrush", geometry: "A long handle, short ferrule and broad bristle fan with a few readable bristle divisions." },
  { id: "whisk", label: "Whisk", noun: "whisk", geometry: "Several open wire loops joined to one short handle; keep the internal spaces legible." }
];

export const VISUAL_COMPOSITIONS: readonly VisualComposition[] = [
  { id: "asymmetric_crop", instruction: "Crop the main form asymmetrically against one frame edge, preserving its identifying feature; leave unequal breathing room." },
  { id: "small_offcenter", instruction: "Keep the entire form small and off-center, occupying about a quarter of the frame against a broad uninterrupted color field." },
  { id: "bold_diagonal", instruction: "Run the form on a strong diagonal between opposite corners, keeping its two identifying ends visible." },
  { id: "low_horizontal", instruction: "Place the form horizontally in the lower third, in shallow side view, with a large calm painted field above." },
  { id: "overhead", instruction: "Look straight down onto the form, spread its defining parts across a shallow painted plane, and omit any horizon." },
  { id: "edge_vertical", instruction: "Hold the form upright along one side of the frame; preserve a tall uninterrupted strip of negative space on the other side." }
];

const mod = (value: number, modulus: number) => ((value % modulus) + modulus) % modulus;

/** Calendar slots work identically in an empty preview and a full archive. */
export function planVisualDirection(date: string, kind: VisualKind): VisualDirection {
  const timestamp = Date.parse(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
    throw new Error("Visual direction requires a valid ISO calendar date.");
  }
  const slot = Math.floor(timestamp / 86_400_000) * 2 + (kind === "dream" ? 1 : 0);
  const formIndex = mod(slot, VISUAL_FORMS.length);
  const cycle = Math.floor(slot / VISUAL_FORMS.length);
  return {
    form: VISUAL_FORMS[formIndex],
    composition: VISUAL_COMPOSITIONS[mod(formIndex + cycle, VISUAL_COMPOSITIONS.length)]
  };
}

export function storedVisualDirection(concept: Pick<VisualConcept, "form_family" | "composition_family">): VisualDirection | null {
  const form = VISUAL_FORMS.find(item => item.id === concept.form_family);
  const composition = VISUAL_COMPOSITIONS.find(item => item.id === concept.composition_family);
  return form && composition ? { form, composition } : null;
}

export function describeVisualDirection(direction: VisualDirection): string {
  return `Required primary noun: "${direction.form.noun}". Make this the unmistakable main form, never a minor prop beside a generic mass. Keep its identifying geometry: ${direction.form.geometry} Framing: ${direction.composition.instruction}`;
}

/** Only allowlisted labels can be echoed into instructions, never scene prose. */
export function recentVisualFamilyLabels(recent: readonly RecentVisualScene[]): string[] {
  return [...new Set(recent.map(record => VISUAL_FORMS.find(form => form.id === record.form_family)?.label)
    .filter((label): label is string => Boolean(label)))];
}

function fourGrams(text: string): Set<string> {
  const words = text.toLocaleLowerCase("en").match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.slice(0, -3).map((_, index) => words.slice(index, index + 4).join(" ")));
}

/** Catch copied phrasing without returning any model-written text as feedback. */
export function assertDistinctVisualScene(scene: string, recentScenes: readonly string[]): void {
  const candidate = fourGrams(scene);
  if (candidate.size < 4) return;
  for (const recent of recentScenes.slice(0, 4)) {
    const previous = fourGrams(recent);
    if (previous.size < 4) continue;
    const shared = [...candidate].filter(phrase => previous.has(phrase)).length;
    const overlap = shared / Math.min(candidate.size, previous.size);
    if (shared >= 4 && overlap >= 0.55) {
      throw new Error(`Visual reading repeats a recent scene (${Math.round(overlap * 100)}% four-word overlap); invent a different physical action and wording for the assigned main form.`);
    }
  }
}

export function assertVisualForm(scene: string, direction?: VisualDirection): void {
  const generic = /\b(?:oval|ovoid|bubble|blob|orb|sphere|spheroid|ellipsoid)\b/iu.exec(scene);
  // A noun must be an object, not a substring or a descriptor such as
  // "spoon-shaped" attached to the same generic bubble we are replacing.
  const noun = direction ? new RegExp(`(?<![\\p{L}\\p{N}\\p{Pd}\\p{Pc}])${direction.form.noun}(?![\\p{L}\\p{N}\\p{Pd}\\p{Pc}])(?!\\s+(?:shaped|like)\\b(?!\\s+(?:by|with|under)\\b))`, "iu").exec(scene) : null;
  if (generic && (!noun || generic.index < noun.index)) {
    throw new Error("Visual reading chose a generic oval or bubble as the main form; use the assigned recognizable object and its defining parts.");
  }
  if (direction && !noun) {
    throw new Error(`Visual reading omitted the assigned main form "${direction.form.noun}" from the scene; keep that object and its identifying geometry.`);
  }
}
