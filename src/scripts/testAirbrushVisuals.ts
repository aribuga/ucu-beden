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
  const readingFor = (feeling: string) => Response.json({
    status: "completed",
    output: [{ content: [{ type: "output_text", text: JSON.stringify({ feeling, anchor: "A small pressure held inside tenderness.", scene: "One translucent bowl folds inward around a small wax shape.", composition: "Close crop, a quiet field, one small bend.", palette: "Muted green with a pale coral accent." }) }] }]
  });
  let read = (input: string) => readingFor(input === poem.poem_text.trim() ? feelings.poem : feelings.dream);
  let reply = () => Response.json({ data: [{ b64_json: png.toString("base64") }] });
  globalThis.fetch = async (url, init) => {
    assert.equal(init?.method, "POST");
    if (String(url) === "https://api.openai.com/v1/responses") {
      assert.equal(new Headers(init?.headers).get("content-type"), "application/json");
      const payload = JSON.parse(String(init?.body));
      readings.push(payload);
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
    assert.match(String(prompt), /translucent bowl folds inward/);
    assert.equal(ready.style_reference?.status, "legacy");
    assert.ok(ready.style_reference?.references[0].sha256);
    assert.ok(ready.input_hash);
    assert.equal(ready.visual_prompt, prompt);
    assert.equal(ready.feeling?.text, feelings[visual.type]);
    assert.doesNotMatch(String(prompt), /attached pigment swatch|data:image\//i);
    assert.match(String(prompt), /vertical 4:5 frame/i);
    assert.match(String(prompt), /Fallback paint-detail board/i);
    assert.match(String(prompt), /fine uneven pigment grain/i);
    assert.match(ready.negative_prompt, /photorealistic skin/i);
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
  const imageCount = requests.length;
  read = () => Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
  const beforeQuota = readings.length;
  assert.match((await generateVisualImage(missing, longSource)).error!, /Visual reading.*quota/);
  assert.equal(readings.length, beforeQuota + 1);
  for (const invalid of ["", longSource, "word ".repeat(61)]) {
    read = () => readingFor(invalid);
    const failed = await generateVisualImage(missing, longSource);
    assert.match(failed.error!, /Visual reading/);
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
  read = () => Response.json({ status: "completed", output_text: JSON.stringify({ feeling: "Only a feeling, with no scene." }) });
  const incomplete = await generateVisualImage({ ...missing, date: "2026-11-15" }, "Eski bir eşyanın ağırlığı değişti.");
  assert.equal(incomplete.provider, "metadata-fallback");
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
  console.log("Poem, dream, archived image, quota, blank output and reviewed dry-run checks passed.");
} finally {
  globalThis.fetch = fetchOriginal;
  process.chdir(repo);
  await fs.rm(dir, { recursive: true, force: true });
}
