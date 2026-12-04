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
const sample = await fs.readFile(path.join(repo, "public/generated/visuals/2026-11-28-poem.webp"));
const fetchOriginal = globalThis.fetch;
const testEnv = { ...process.env, OPENAI_API_KEY: "offline-fixture" };
process.chdir(dir);
try {
  const { writeJsonFile } = await import("../lib/fileStorage");
  const { createPoemVisual, createDreamVisual, airbrushStyle } = await import("../lib/visualEngine");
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
    output: [{ content: [{ type: "output_text", text: JSON.stringify({ feeling }) }] }]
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
    assert.equal(String(url), "https://api.openai.com/v1/images/edits");
    const form = init?.body;
    assert.ok(form instanceof FormData);
    const images = form.getAll("image");
    assert.equal(images.length, 1);
    const image = images[0];
    assert.ok(image instanceof Blob);
    assert.equal(image.type, "image/webp");
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), reference);
    const fields = Object.fromEntries(form.entries());
    delete fields.image;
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
    assert.match(String(prompt), /dreamlike digital airbrush illustration/i);
    assert.equal(prompt, `FEELING\n${feelings[visual.type]}\n\nSTYLE\n${airbrushStyle}`);
    assert.equal(ready.visual_prompt, prompt);
    assert.equal(ready.feeling?.text, feelings[visual.type]);
    assert.doesNotMatch(String(prompt), /attached pigment swatch|data:image\//i);
    assert.match(String(prompt), /vertical 4:5 frame/i);
    assert.match(String(prompt), /board contains twelve isolated details/i);
    assert.match(String(prompt), /spray soft, uneven pigment/i);
    assert.match(ready.negative_prompt, /photographic portraits/i);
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
  assert.match((await generateVisualImage(missing, longSource)).error!, /Feeling extraction.*quota/);
  assert.equal(readings.length, beforeQuota + 1);
  for (const invalid of ["", longSource, "word ".repeat(61)]) {
    read = () => readingFor(invalid);
    const failed = await generateVisualImage(missing, longSource);
    assert.match(failed.error!, /Feeling extraction/);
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
  assert.equal(requests[count].prompt, `FEELING\n${revisedFeeling}\n\nSTYLE\n${airbrushStyle}`);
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
  assert.equal(requests.at(-1)?.prompt, `FEELING\n${feelings.poem}\n\nSTYLE\n${airbrushStyle}`);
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
