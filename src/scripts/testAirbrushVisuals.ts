import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { DailyPoem, DreamRecord } from "../lib/types";

const repo = process.cwd();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ucu-visuals-"));
const date = "2026-11-28";
// Deterministic high-contrast fixture: tests do not need a production cover or an API key.
const pixels = Buffer.alloc(128 * 160 * 3);
for (let y = 0; y < 160; y++) for (let x = 0; x < 128; x++) {
  const i = (y * 128 + x) * 3;
  pixels[i] = (x * 11 + y * 3) % 256;
  pixels[i + 1] = (y * 7) % 256;
  pixels[i + 2] = (x * 5) % 256;
}
const sample = await sharp(pixels, { raw: { width: 128, height: 160, channels: 3 } }).png().toBuffer();
const fetchOriginal = globalThis.fetch;
const testEnv = { ...process.env, OPENAI_API_KEY: "offline-fixture" };
process.chdir(dir);
try {
  const { writeJsonFile } = await import("../lib/fileStorage");
  const { createPoemVisual, createDreamVisual, buildVisualPrompt } = await import("../lib/visualEngine");
  const { parseVisualConcept } = await import("../lib/visualFeeling");
  const { planVisualDirection, VISUAL_FORMS, VISUAL_COMPOSITIONS, assertDistinctVisualScene } = await import("../lib/visualDirection");
  const { generateVisualImage } = await import("../lib/openaiImageProvider");
  const { visualImageIsUsable } = await import("../lib/visualFileStatus");
  const poem: DailyPoem = JSON.parse(await fs.readFile(path.join(repo, "data/generated_poems", date + ".json"), "utf8"));
  const dream: DreamRecord = JSON.parse(await fs.readFile(path.join(repo, "data/dreams", date + ".json"), "utf8"));
  for (const key of Object.keys(process.env)) if (key.startsWith("OPENAI_IMAGE_")) delete process.env[key];
  process.env.OPENAI_API_KEY = testEnv.OPENAI_API_KEY;
  const settingsDir = path.join(dir, "data/settings");
  await fs.mkdir(settingsDir, { recursive: true });
  const reference = await fs.readFile(path.join(repo, "data/settings/airbrush-reference.webp"));
  await fs.writeFile(path.join(settingsDir, "airbrush-reference.webp"), reference);
  const png = await sharp(sample).png().toBuffer();
  const requests: Record<string, unknown>[] = [];
  const readings: { input: string; instructions: string }[] = [];
  const feelings = {
    poem: "Impatience gives way to an uneasy tenderness.",
    dream: "Brief relief slips away before it can settle."
  };
  assert.equal(new Set(VISUAL_FORMS.map(form => form.id)).size, 24);
  assert.equal(new Set(VISUAL_FORMS.map(form => form.noun)).size, 24);
  assert.equal(new Set(VISUAL_COMPOSITIONS.map(frame => frame.id)).size, 6);
  const planned = [];
  for (let day = 0; day < 84; day += 1) {
    const calendarDate = new Date(Date.UTC(2026, 9, 23 + day)).toISOString().slice(0, 10);
    for (const kind of ["poem", "dream"] as const) {
      const direction = planVisualDirection(calendarDate, kind);
      planned.push(direction);
      assert.deepEqual(planVisualDirection(calendarDate, kind), direction, "planning is deterministic without archive state");
      const nextCycleDate = new Date(Date.UTC(2026, 9, 35 + day)).toISOString().slice(0, 10);
      const nextCycle = planVisualDirection(nextCycleDate, kind);
      assert.equal(nextCycle.form.id, direction.form.id);
      assert.notEqual(nextCycle.composition.id, direction.composition.id, "the next form cycle changes framing");
    }
  }
  assert.equal(new Set(planned.map(direction => direction.form.id)).size, 24);
  assert.equal(new Set(planned.map(direction => direction.composition.id)).size, 6);
  for (let index = 1; index < planned.length; index += 1) assert.notEqual(planned[index].form.id, planned[index - 1].form.id);
  const archivePlans = (await fs.readdir(path.join(repo, "data/generated_poems")))
    .filter(file => /^2026-\d{2}-\d{2}\.json$/u.test(file) && file >= "2026-10-23.json" && file <= "2026-12-04.json")
    .sort().flatMap(file => (["poem", "dream"] as const).map(kind => planVisualDirection(file.slice(0, 10), kind)));
  assert.equal(archivePlans.length, 84, "the requested archive range has 84 poem/dream covers");
  assert.ok(new Set(archivePlans.map(direction => direction.form.id)).size >= 18);
  for (let index = 1; index < archivePlans.length; index += 1) assert.notEqual(archivePlans[index].form.id, archivePlans[index - 1].form.id);
  const previewPlans = [planVisualDirection("2026-10-24", "dream"), planVisualDirection("2026-10-25", "poem"),
    planVisualDirection("2026-10-25", "dream"), planVisualDirection("2026-10-26", "poem")];
  assert.equal(new Set(previewPlans.map(direction => direction.form.id)).size, 4);
  assert.equal(new Set(previewPlans.map(direction => direction.composition.id)).size, 4);
  assert.throws(() => planVisualDirection("2026-02-30", "poem"), /valid ISO/);
  let currentPrimaryNoun = "bowl";
  const conceptFor = (feeling: string) => ({
    feeling,
    anchor: "A small pressure held inside tenderness.",
    scene: `One opaque mauve ${currentPrimaryNoun} folds inward around a small wax shape.`,
    composition: "Close crop, a quiet painted field, one small bend.",
    palette: "Muted green with a pale coral accent."
  });
  const conceptPayload = (concept: ReturnType<typeof conceptFor>) => ({
    status: "completed",
    output_text: JSON.stringify(concept)
  });
  const readingFor = (feeling: string) => Response.json({
    status: "completed",
    output: [{ content: [{ type: "output_text", text: JSON.stringify(conceptFor(feeling)) }] }]
  });
  // These are the exact failed scenes from the first production canary. Keep
  // the other fields within current limits so rejection proves the scene guard,
  // rather than an unrelated length failure in the old dream composition.
  const rejectedCanaryScenes = [
    {
      kind: "poem" as const,
      scene: "A close-up of a tired mouth, lips barely curved in a fragile, uncertain smile; beside it, a small, gentle hand rests quietly like a silent visitor, poised on the edge of the frame."
    },
    {
      kind: "dream" as const,
      scene: "A translucent, cracked glass heart resting on a bed of softly folded, whisper-thin paper sheets, the edges curling irregularly as if holding unfinished sentences; subtle light refracts through the cracks casting delicate shadows shaped like fractured words onto a dark wooden table."
    }
  ];
  for (const canary of rejectedCanaryScenes) {
    assert.throws(() => parseVisualConcept(conceptPayload({ ...conceptFor(feelings[canary.kind]), scene: canary.scene }), poem.poem_text),
      /photographic or literal-emblem scene/, `${canary.kind} canary must fail the painted-scene guard`);
  }
  // Exact scene/composition pairs from the v3 preview drifted into paper craft.
  // Their lengths fit the limits, so this regression must exercise the subject
  // guard rather than accidentally pass on an overlong-field rejection.
  const rejectedPaperCanaries = [
    {
      kind: "poem" as const,
      scene: "a large fragile waxed paper sheet rests folded with irregular creases against a weighted hand-shaped form pressing gently on its corner, causing subtle bulges and stretched folds",
      composition: "tightly cropped, flattened perspective focusing on the crease intersection and hand's press, with a deep open gap revealing textured paper beneath a matte color field"
    },
    {
      kind: "dream" as const,
      scene: "A singular large, matte paper sheet with irregular torn edges, gently swollen in the center by a faint trapped breath, a narrow torn gap displaced along one edge revealing a soft underlayer.",
      composition: "Bold cropped silhouette of swollen paper center, spacious with a meaningful torn gap off-center, a smooth uninterrupted muted warm ochre background field."
    }
  ];
  for (const canary of rejectedPaperCanaries) {
    assert.throws(() => parseVisualConcept(conceptPayload({
      ...conceptFor(feelings[canary.kind]), scene: canary.scene, composition: canary.composition
    }), poem.poem_text), /photographic or literal-emblem scene/, `${canary.kind} v3 paper canary must be rejected`);
    assert.throws(() => parseVisualConcept(conceptPayload({
      ...conceptFor(feelings[canary.kind]), composition: canary.composition
    }), poem.poem_text), /photographic or literal-emblem scene/, "paper staging in composition must not bypass the scene guard");
  }
  assert.doesNotThrow(() => parseVisualConcept(conceptPayload({
    ...conceptFor(feelings.poem), scene: "A detached waxy thumb, painted cobalt, folds around a small matte ring."
  }), poem.poem_text), "an invented painted body fragment remains allowed");
  const untrustedTags = { ...conceptFor(feelings.poem), form_family: "untrusted", composition_family: "untrusted" };
  assert.deepEqual(Object.keys(parseVisualConcept(conceptPayload(untrustedTags), poem.poem_text)),
    ["feeling", "anchor", "scene", "composition", "palette"], "the parser only returns the five literary fields");
  let read = (input: string) => readingFor(input === poem.poem_text.trim() ? feelings.poem : feelings.dream);
  let reply = () => Response.json({ data: [{ b64_json: png.toString("base64") }] });
  globalThis.fetch = async (url, init) => {
    assert.equal(init?.method, "POST");
    if (String(url) === "https://api.openai.com/v1/responses") {
      assert.equal(new Headers(init?.headers).get("content-type"), "application/json");
      const payload = JSON.parse(String(init?.body));
      readings.push(payload);
      assert.deepEqual(Object.keys(payload.text.format.schema.properties), ["feeling", "anchor", "scene", "composition", "palette"]);
      const assignedNoun = payload.instructions.match(/Required primary noun: "([a-z ]+)"/u)?.[1];
      assert.ok(assignedNoun, "the reader receives a controlled primary form");
      currentPrimaryNoun = assignedNoun;
      return read(payload.input);
    }
    if (String(url) === "https://api.openai.com/v1/images/generations") {
      const fields = JSON.parse(String(init?.body));
      assert.equal(new Headers(init?.headers).get("content-type"), "application/json");
      assert.doesNotMatch(fields.prompt, /Image 1:/);
      assert.match(fields.prompt, /No reference image is attached/);
      requests.push(fields);
      return reply();
    }
    assert.equal(String(url), "https://api.openai.com/v1/images/edits");
    const form = init?.body;
    assert.ok(form instanceof FormData);
    const images = form.getAll("image[]");
    assert.equal(images.length, 1);
    const image = images[0];
    assert.ok(image instanceof Blob);
    assert.equal(image.type, "image/webp");
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), reference);
    const fields = Object.fromEntries(form.entries());
    delete fields["image[]"];
    requests.push(fields);
    return reply();
  };
  for (const visual of [createPoemVisual(poem), createDreamVisual(dream)]) {
    const count = requests.length;
    const source = visual.type === "poem" ? poem.poem_text : dream.dream_text;
    const before = readings.length;
    const ready = await generateVisualImage(visual, source);
    assert.equal(readings.length, before + 1);
    assert.equal(readings[before].input, source.trim());
    assert.match(readings[before].instructions, visual.type === "poem" ? /last line/ : /on waking/);
    assert.equal(ready.error, null);
    assert.equal(requests.length, count + 1);
    const { prompt, ...settings } = requests[count];
    assert.deepEqual(settings, { model: "gpt-image-2.6-flare", n: "1", size: "768x960", quality: "low", output_format: "png" });
    assert.match(String(prompt), /painted airbrush illustration/i);
    assert.equal(prompt, buildVisualPrompt(visual.type, ready.visual_concept!, ready.style_reference!));
    assert.ok(String(prompt).includes(feelings[visual.type]));
    assert.ok(String(prompt).includes(conceptFor(feelings[visual.type]).scene));
    assert.equal(ready.style_reference?.status, "legacy");
    assert.ok(ready.style_reference?.references[0].sha256);
    assert.ok(ready.input_hash);
    const direction = planVisualDirection(visual.date, visual.type);
    assert.equal(ready.visual_concept?.version, "airbrush-concept-v5");
    assert.equal(ready.visual_concept?.form_family, direction.form.id);
    assert.equal(ready.visual_concept?.composition_family, direction.composition.id);
    assert.ok(String(prompt).includes(direction.form.geometry));
    assert.ok(String(prompt).includes(direction.composition.instruction));
    assert.equal(ready.visual_prompt, prompt);
    assert.equal(ready.feeling?.text, feelings[visual.type]);
    assert.doesNotMatch(String(prompt), /attached pigment swatch|data:image\//i);
    assert.match(String(prompt), /vertical 4:5 frame/i);
    assert.match(String(prompt), /Fallback paint-detail board/i);
    const promptText = String(prompt);
    const mediumAt = promptText.indexOf("MEDIUM");
    const referenceAt = promptText.indexOf("PAINT REFERENCE");
    const sceneAt = promptText.indexOf("PHYSICAL SCENE");
    assert.equal(mediumAt, 0, "paint handling governs the prompt before a subject is introduced");
    assert.ok(referenceAt > mediumAt && referenceAt < sceneAt, "reference medium precedes scene description");
    assert.match(promptText.slice(0, referenceAt), /background[^.]*sprayed pigment/i, "the background is painted too");
    assert.match(promptText.slice(0, referenceAt), /continuous sprayed tonal transitions|smooth rounded volume/i);
    assert.match(promptText.slice(0, referenceAt), /fine pigment grain/i);
    for (const forbiddenLook of [/photographic skin/i, /3D renders/i, /ray-traced glass/i, /camera depth of field/i]) {
      assert.match(ready.negative_prompt, forbiddenLook);
    }
    assert.ok(String(prompt).includes(`Avoid ${ready.negative_prompt}.`));
    assert.ok(!String(prompt).includes(source.trim()));
    assert.doesNotMatch(String(prompt), /Günlük görsel brief|misplaced domestic object|\breadable silhouette\b|duyusal olayı görüntünün merkezine al/i);
    assert.equal(await visualImageIsUsable(ready), true);
    const meta = await sharp(path.join(dir, "public", ready.image_path!)).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 768, 960]);
    assert.equal((await generateVisualImage(ready, source)).prompt_hash, ready.prompt_hash);
    assert.equal(requests.length, count + 1);
    assert.equal(readings.length, before + 1);
  }
  const missing = { ...createPoemVisual(poem), date: "2026-11-12", visual_prompt: "Archived prompt from a previous generation" };
  const longSource = "Kırmızı şemsiyemi ayakkabılığa bıraktım. ".repeat(370) + "Sabaha bir nefes kaldı.";

  // Poem and dream covers share a private validation history. Copying an
  // eligible recent scene fails, but raw scene prose never enters instructions.
  // Current/future/older-than-four records cannot reject an otherwise valid scene.
  const historyDate = "2026-11-20";
  const historyNoun = planVisualDirection(historyDate, "poem").form.noun;
  const history = [
    { date: "2026-11-21", kind: "dream" as const, scene: `A ${historyNoun} suspends a thin green thread while its upper edge bends sharply toward the light.`, include: false },
    { date: historyDate, kind: "poem" as const, scene: `The ${historyNoun} presses down through a wide lilac ridge until its lower tip folds against a flat plane.`, include: false },
    { date: historyDate, kind: "dream" as const, scene: `One ${historyNoun} twists under a copper bead while its far end points across a broad turquoise field.`, include: true },
    { date: "2026-11-19", kind: "dream" as const, scene: `A ${historyNoun} balances two short cobalt rods as its center stretches sideways into an uneasy lean.`, include: true },
    { date: "2026-11-19", kind: "poem" as const, scene: `The ${historyNoun} lifts an orange notch above a thick violet stripe while its edges compress beneath their own weight.`, include: true },
    { date: "2026-11-18", kind: "dream" as const, scene: `One ${historyNoun} turns away from a small red wedge, keeping its pale rim close to a green line.`, include: true },
    { date: "2026-11-17", kind: "dream" as const, scene: `A ${historyNoun} rests inside a deep yellow groove where a tiny blue hinge catches its descending side.`, include: false }
  ];
  for (const record of history) {
    await writeJsonFile(`data/visuals/${record.date}-${record.kind}.json`, {
      ...(record.kind === "poem" ? createPoemVisual(poem) : createDreamVisual(dream)),
      date: record.date,
      visual_concept: {
        ...conceptFor(feelings[record.kind]), scene: record.scene, version: "airbrush-concept-v5", source_hash: "history-fixture",
        form_family: planVisualDirection(record.date, record.kind).form.id
      }
    });
  }
  for (const record of history) {
    const beforeHistoryReading = readings.length;
    const beforeHistoryImage = requests.length;
    read = () => Response.json(conceptPayload({ ...conceptFor(feelings.poem), scene: record.scene }));
    const historyAware = await generateVisualImage({ ...createPoemVisual(poem), date: historyDate }, poem.poem_text);
    assert.equal(historyAware.provider, record.include ? "metadata-fallback" : "openai",
      `${record.date} ${record.kind} belongs ${record.include ? "inside" : "outside"} the four-scene validation history`);
    assert.equal(readings.length, beforeHistoryReading + (record.include ? 2 : 1));
    assert.equal(requests.length, beforeHistoryImage + (record.include ? 0 : 1));
    if (record.include) assert.match(historyAware.error!, /repeats a recent scene/);
    for (const reading of readings.slice(beforeHistoryReading)) {
      for (const previous of history) assert.ok(!reading.instructions.includes(previous.scene), "history prose stays outside instructions and retry feedback");
      assert.match(reading.instructions, /Recent editorial form families:/);
    }
  }
  for (const record of history) await fs.unlink(path.join(dir, `data/visuals/${record.date}-${record.kind}.json`));

  // Exact production repetitions from October 28 dream / October 30 poem.
  // Punctuation and tiny connector changes must not disguise near-verbatim reuse.
  const repeatedBefore = "a large smooth waxy oval leans gently backward, its surface unevenly swollen, a narrow crescent gap gently compresses inward, as if memories fold softly beneath a thinning skin";
  const repeatedAfter = "A large smooth waxy oval leans gently backward, surface unevenly swollen, a narrow crescent gap gently compresses inward, as if memories fold softly beneath thinning skin.";
  assert.throws(() => assertDistinctVisualScene(repeatedAfter, [repeatedBefore]), /repeats a recent scene/);
  assert.doesNotThrow(() => assertDistinctVisualScene("A comb bends under a red bead.", [repeatedBefore]));
  await writeJsonFile("data/visuals/2026-11-05-dream.json", {
    ...createDreamVisual(dream), date: "2026-11-05",
    visual_concept: { ...conceptFor(feelings.dream), scene: repeatedBefore, version: "airbrush-concept-v4", source_hash: "repeated-fixture" }
  });
  read = () => Response.json(conceptPayload({ ...conceptFor(feelings.poem), scene: repeatedAfter }));
  const beforeRepeatedReading = readings.length;
  const beforeRepeatedImage = requests.length;
  const repeated = await generateVisualImage({ ...missing, date: "2026-11-06" }, poem.poem_text);
  assert.equal(repeated.provider, "metadata-fallback");
  assert.match(repeated.error!, /repeats a recent scene/);
  assert.equal(readings.length, beforeRepeatedReading + 2);
  assert.equal(requests.length, beforeRepeatedImage);
  assert.match(readings.at(-1)!.instructions, /Validation feedback: Visual reading repeats a recent scene/);
  assert.ok(!readings.at(-1)!.instructions.includes(repeatedBefore));
  assert.ok(!readings.at(-1)!.instructions.includes(repeatedAfter));
  await fs.unlink(path.join(dir, "data/visuals/2026-11-05-dream.json"));

  const missingFormDate = "2026-11-07";
  const missingForm = planVisualDirection(missingFormDate, "poem");
  const otherNoun = VISUAL_FORMS.find(form => form.id !== missingForm.form.id)!.noun;
  const beforeWrongFormReading = readings.length;
  const beforeWrongFormImage = requests.length;
  read = () => Response.json(conceptPayload({ ...conceptFor(feelings.poem), scene: `A ${otherNoun} bends around one small wax bead.` }));
  const wrongForm = await generateVisualImage({ ...missing, date: missingFormDate }, poem.poem_text);
  assert.match(wrongForm.error!, /omitted the assigned main form/);
  assert.equal(readings.length, beforeWrongFormReading + 2);
  assert.equal(requests.length, beforeWrongFormImage);
  assert.throws(() => parseVisualConcept(conceptPayload({
    ...conceptFor(feelings.poem), scene: `A swollen waxy oval leans around a small ${missingForm.form.noun}.`
  }), poem.poem_text, { direction: missingForm }), /generic oval or bubble/,
  "putting the assigned object in a counterform does not legitimize a generic main blob");
  for (const separator of ["-", " ", "\u2011", "\u2013", "_"]) {
    assert.throws(() => parseVisualConcept(conceptPayload({
      ...conceptFor(feelings.poem), scene: `A ${missingForm.form.noun}${separator}shaped bubble leans against a small bead.`
    }), poem.poem_text, { direction: missingForm }), /generic oval or bubble/,
    "an object-shaped descriptor does not turn a bubble into the planned main object");
  }
  assert.doesNotThrow(() => parseVisualConcept(conceptPayload({
    ...conceptFor(feelings.poem), scene: `A ${missingForm.form.noun} shaped by pressure leans against a small bead.`
  }), poem.poem_text, { direction: missingForm }), "shaped as a verb must keep a legitimate main object eligible");

  // An invalid concept gets one corrective reading. A valid second reading
  // reaches the image provider exactly once, with the replacement scene only.
  const beforeConceptRetry = readings.length;
  const beforeRetryImage = requests.length;
  let conceptAttempts = 0;
  read = () => {
    conceptAttempts += 1;
    return conceptAttempts === 1
      ? Response.json(conceptPayload({ ...conceptFor(feelings.poem), scene: rejectedCanaryScenes[0].scene }))
      : readingFor(feelings.poem);
  };
  const corrected = await generateVisualImage({ ...missing, date: "2026-11-08" }, "Katlanan bir ses kendi ağırlığında bekledi.");
  assert.equal(corrected.provider, "openai");
  assert.equal(conceptAttempts, 2);
  assert.equal(readings.length, beforeConceptRetry + 2);
  assert.match(readings[beforeConceptRetry + 1].instructions, /previous proposal.*painted-form constraints/i);
  assert.equal(requests.length, beforeRetryImage + 1);
  assert.equal(corrected.visual_concept?.scene, conceptFor(feelings.poem).scene);
  assert.ok(!corrected.visual_prompt.includes(rejectedCanaryScenes[0].scene));

  // Both real canary failures remain invalid on a second reading. A rejected
  // literary interpretation must never consume an Image API request.
  for (const [index, canary] of rejectedCanaryScenes.entries()) {
    const beforeReading = readings.length;
    const beforeImage = requests.length;
    conceptAttempts = 0;
    read = () => {
      conceptAttempts += 1;
      return Response.json(conceptPayload({ ...conceptFor(feelings[canary.kind]), scene: canary.scene }));
    };
    const visual = canary.kind === "poem" ? createPoemVisual(poem) : createDreamVisual(dream);
    const rejected = await generateVisualImage({ ...visual, date: `2026-11-${String(9 + index).padStart(2, "0")}` },
      canary.kind === "poem" ? poem.poem_text : dream.dream_text);
    assert.equal(rejected.provider, "metadata-fallback");
    assert.match(rejected.error!, /photographic or literal-emblem scene/);
    assert.equal(conceptAttempts, 2, "invalid concepts get exactly one corrective reading");
    assert.equal(readings.length, beforeReading + 2);
    assert.equal(requests.length, beforeImage, "invalid concepts never reach either image endpoint");
    assert.equal(rejected.image_path, null);
    assert.equal(rejected.visual_concept, undefined);
  }

  // The live batch failure was a 28-word composition limit, not an invalid
  // subject. Keep the guard intact and send the exact safe reason to the one
  // corrective reading, without echoing the rejected model-written content.
  const overlongComposition = "Close crop of the rounded form resting slightly left of center with an uninterrupted cool field surrounding it and one narrow warm gap holding the remaining visual tension quietly.";
  assert.equal(overlongComposition.split(/\s+/u).length, 29);
  const overlongCompositionPayload = conceptPayload({ ...conceptFor(feelings.dream), composition: overlongComposition });
  let compositionFeedback = "";
  assert.throws(() => parseVisualConcept(overlongCompositionPayload, dream.dream_text), (error: unknown) => {
    assert.ok(error instanceof Error);
    compositionFeedback = error.message;
    assert.match(compositionFeedback, /overlong composition/i);
    assert.match(compositionFeedback, /29 words; limit 28/);
    assert.ok(!compositionFeedback.includes(overlongComposition));
    return true;
  });
  const beforeCompositionRetry = readings.length;
  const beforeCompositionImage = requests.length;
  let compositionAttempts = 0;
  read = () => {
    compositionAttempts += 1;
    return compositionAttempts === 1 ? Response.json(overlongCompositionPayload) : readingFor(feelings.dream);
  };
  const concise = await generateVisualImage({ ...createDreamVisual(dream), date: "2026-11-17" }, dream.dream_text);
  assert.equal(concise.provider, "openai");
  assert.equal(compositionAttempts, 2);
  assert.equal(readings.length, beforeCompositionRetry + 2);
  assert.equal(requests.length, beforeCompositionImage + 1);
  const correctiveInstructions = readings[beforeCompositionRetry + 1].instructions;
  assert.ok(correctiveInstructions.includes(compositionFeedback), "retry feedback identifies the failed composition and unchanged 28-word limit");
  assert.ok(!correctiveInstructions.includes(overlongComposition), "safe validation feedback never echoes model-written content");
  assert.equal(concise.visual_concept?.composition, conceptFor(feelings.dream).composition);

  const beforeRepeatedComposition = readings.length;
  const beforeRepeatedCompositionImage = requests.length;
  compositionAttempts = 0;
  read = () => { compositionAttempts += 1; return Response.json(overlongCompositionPayload); };
  const stillOverlong = await generateVisualImage({ ...createDreamVisual(dream), date: "2026-11-18" }, dream.dream_text);
  assert.equal(stillOverlong.provider, "metadata-fallback");
  assert.equal(compositionAttempts, 2);
  assert.equal(readings.length, beforeRepeatedComposition + 2);
  assert.equal(requests.length, beforeRepeatedCompositionImage, "two overlong compositions never consume an Image API request");
  assert.ok(stillOverlong.error?.includes(compositionFeedback));
  assert.equal(stillOverlong.image_path, null);
  assert.equal(stillOverlong.visual_concept, undefined);

  const imageCount = requests.length;
  read = () => Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
  const beforeQuota = readings.length;
  assert.match((await generateVisualImage(missing, longSource)).error!, /Visual reading.*quota/);
  assert.equal(readings.length, beforeQuota + 1);
  for (const invalid of ["", longSource, "word ".repeat(61)]) {
    read = () => readingFor(invalid);
    const beforeInvalidReading = readings.length;
    const failed = await generateVisualImage(missing, longSource);
    assert.match(failed.error!, /Visual reading/);
    assert.equal(readings.length, beforeInvalidReading + 2, "malformed concepts share the two-reading budget");
    assert.equal(failed.feeling, undefined);
    assert.equal(failed.visual_prompt, "");
  }
  assert.equal(requests.length, imageCount);
  const revisedFeeling = "An old certainty loosens into a reluctant sense of relief.";
  read = () => readingFor(revisedFeeling);
  const count = requests.length;
  reply = () => Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
  const saved = await generateVisualImage(missing, longSource);
  assert.match(saved.error!, /quota/);
  assert.equal(readings.at(-1)?.input, longSource);
  assert.ok(String(requests[count].prompt).includes(revisedFeeling));
  assert.equal(saved.visual_concept?.feeling, revisedFeeling);
  const cachedCount = readings.length;
  assert.equal(requests.length, count + 1);
  const blank = await sharp({ create: { width: 200, height: 250, channels: 3, background: "white" } }).png().toBuffer();
  reply = () => Response.json({ data: [{ b64_json: blank.toString("base64") }] });
  const failed = await generateVisualImage(saved, longSource);
  assert.equal(failed.image_path, null);
  assert.match(failed.error!, /blank_image/);
  assert.equal(requests.length, count + 2);
  const rateLimited = () => Response.json({ error: { code: "rate_limit_exceeded" } }, { status: 429 });
  reply = rateLimited;
  assert.match((await generateVisualImage(saved, longSource)).error!, /rate_limit/);
  assert.equal(requests.length, count + 5);
  let retry = false;
  reply = () => {
    if (retry) return Response.json({ data: [{ b64_json: png.toString("base64") }] });
    retry = true;
    return rateLimited();
  };
  assert.equal((await generateVisualImage(saved, longSource)).provider, "openai");
  assert.equal(requests.length, count + 7);
  assert.equal(readings.length, cachedCount, "Image retries reuse the feeling for the same text");
  const revisedSource = "Son dize bu kez başka bir yerde bitiyor.";
  read = () => readingFor(feelings.poem);
  const revised = await generateVisualImage(saved, revisedSource);
  assert.equal(revised.error, null);
  assert.equal(readings.length, cachedCount + 1);
  assert.equal(readings.at(-1)?.input, revisedSource);
  assert.ok(String(requests.at(-1)?.prompt).includes(feelings.poem));
  assert.notEqual(revised.visual_concept?.source_hash, saved.visual_concept?.source_hash);
  assert.notEqual(revised.input_hash, saved.input_hash);
  for (const field of ["form_family", "composition_family"] as const) {
    const beforeInvalidCache = readings.length;
    const changedPlan = { ...revised, visual_concept: { ...revised.visual_concept!, [field]: "wrong-direction" } };
    const reread = await generateVisualImage(changedPlan, revisedSource, { force: true });
    assert.equal(reread.provider, "openai");
    assert.equal(readings.length, beforeInvalidCache + 1, `a stale ${field} invalidates the cached concept`);
    assert.equal(reread.visual_concept?.[field], revised.visual_concept?.[field]);
  }
  // A failed forced replacement leaves the old usable cover and its provenance intact.
  reply = () => Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
  const preserved = await generateVisualImage(revised, revisedSource, { force: true });
  assert.equal(preserved.image_path, revised.image_path);
  assert.equal(preserved.input_hash, revised.input_hash);
  assert.equal(preserved.provider, "openai");
  assert.match(preserved.last_attempt_error!, /quota/);
  assert.equal(await visualImageIsUsable(preserved), true);

  // Transport errors and HTML gateway errors must retry, while billing failures above do not.
  let transportAttempts = 0;
  read = () => {
    transportAttempts++;
    if (transportAttempts === 1) throw new TypeError("temporary connection reset");
    return readingFor(feelings.poem);
  };
  let gatewayAttempts = 0;
  reply = () => {
    gatewayAttempts++;
    return gatewayAttempts === 1 ? new Response("Bad gateway", { status: 502 })
      : Response.json({ data: [{ b64_json: png.toString("base64") }] });
  };
  const recovered = await generateVisualImage({ ...missing, date: "2026-11-13" }, "Bir ip gevşedi ama düğüm yerinde kaldı.");
  assert.equal(recovered.provider, "openai");
  assert.equal(transportAttempts, 2);
  assert.equal(gatewayAttempts, 2);

  let bodyAttempts = 0;
  reply = () => {
    bodyAttempts++;
    if (bodyAttempts === 1) return new Response(new ReadableStream({
      start(controller) { controller.error(new TypeError("body connection reset after headers")); }
    }), { status: 200 });
    return Response.json({ data: [{ b64_json: png.toString("base64") }] });
  };
  const bodyRecovered = await generateVisualImage({ ...missing, date: "2026-11-16" }, "Bir ses yarıda kalınca eşya yer değiştirdi.");
  assert.equal(bodyRecovered.provider, "openai");
  assert.equal(bodyAttempts, 2);

  // With neither Are.na nor a local board, the written style can still generate an image.
  await fs.unlink(path.join(settingsDir, "airbrush-reference.webp"));
  read = () => readingFor(feelings.poem);
  const unreferenced = await generateVisualImage({ ...missing, date: "2026-11-14" }, "Boşluğa doğru küçülen bir ses kaldı.");
  assert.equal(unreferenced.provider, "openai");
  assert.equal(unreferenced.style_reference?.status, "none");
  assert.equal(unreferenced.style_reference.references.length, 0);
  assert.match(unreferenced.visual_prompt, /No reference image is attached/);

  // Invalid structured concepts never become an image request.
  const countBeforeInvalid = requests.length;
  const readingsBeforeIncomplete = readings.length;
  read = () => Response.json({ status: "completed", output_text: JSON.stringify({ feeling: "Only a feeling, with no scene." }) });
  const incomplete = await generateVisualImage({ ...missing, date: "2026-11-15" }, "Eski bir eşyanın ağırlığı değişti.");
  assert.equal(incomplete.provider, "metadata-fallback");
  assert.equal(readings.length, readingsBeforeIncomplete + 2);
  assert.equal(requests.length, countBeforeInvalid);
  await writeJsonFile("data/dreams/" + date + ".json", dream);
  const plan = (...args: string[]) => spawnSync(process.execPath, ["--import", path.join(repo, "node_modules/tsx/dist/loader.mjs"),
    path.join(repo, "src/scripts/backfillVisuals.ts"), "--dry-run", ...args], { cwd: dir, encoding: "utf8", env: testEnv });
  const flags = ["--kind=dream", "--from=" + date, "--to=" + date];
  const normal = plan(...flags);
  assert.equal(normal.status, 0, normal.stderr);
  assert.doesNotMatch(normal.stdout, /would_generate/);
  const existing = plan("--reviewed", ...flags);
  assert.equal(existing.status, 0, existing.stderr);
  assert.doesNotMatch(existing.stdout, /would_generate/);
  await fs.unlink(path.join(dir, "public/generated/visuals/" + date + "-dream.webp"));
  const reviewed = plan("--reviewed", ...flags);
  assert.equal(reviewed.status, 0, reviewed.stderr);
  assert.match(reviewed.stdout, /would_generate/);
  dream.generation.provider = "mock";
  await writeJsonFile("data/dreams/" + date + ".json", dream);
  assert.notEqual(plan("--reviewed", ...flags).status, 0);
  assert.notEqual(plan("--reviewed").status, 0);
  console.log("Painted medium priority, 24-form direction planning, private cross-kind history, rejected production repetitions/canaries, bounded concept retries, cache direction, cover preservation and provider safety checks passed.");
} finally {
  globalThis.fetch = fetchOriginal;
  process.chdir(repo);
  await fs.rm(dir, { recursive: true, force: true });
}
