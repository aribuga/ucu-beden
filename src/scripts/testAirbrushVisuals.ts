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
  const { createPoemVisualFallback, createDreamVisual } = await import("../lib/visualEngine");
  const { generateVisualImage } = await import("../lib/openaiImageProvider");
  const { visualImageIsUsable } = await import("../lib/visualFileStatus");
  const poem: DailyPoem = JSON.parse(await fs.readFile(path.join(repo, "data/generated_poems", date + ".json"), "utf8"));
  const dream: DreamRecord = JSON.parse(await fs.readFile(path.join(repo, "data/dreams", date + ".json"), "utf8"));
  for (const key of Object.keys(process.env)) if (key.startsWith("OPENAI_IMAGE_")) delete process.env[key];
  process.env.OPENAI_API_KEY = testEnv.OPENAI_API_KEY;
  const png = await sharp(sample).png().toBuffer();
  const requests: Record<string, unknown>[] = [];
  let reply = () => Response.json({ data: [{ b64_json: png.toString("base64") }] });
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.openai.com/v1/images/generations");
    requests.push(JSON.parse(String(init?.body)));
    return reply();
  };
  for (const visual of [createPoemVisualFallback(poem), createDreamVisual(dream)]) {
    const count = requests.length;
    const ready = await generateVisualImage(visual);
    assert.equal(ready.error, null);
    assert.equal(requests.length, count + 1);
    const { prompt, ...settings } = requests[count];
    assert.deepEqual(settings, { model: "gpt-image-2.6-flare", n: 1, size: "768x960", quality: "low", output_format: "png" });
    assert.match(String(prompt), /airbrushed pigment/);
    assert.match(String(prompt), visual.type === "poem" ? /emotional tension/ : /outlines are being forgotten/);
    assert.equal(await visualImageIsUsable(ready), true);
    const meta = await sharp(path.join(dir, "public", ready.image_path!)).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 768, 960]);
    assert.equal((await generateVisualImage(ready)).prompt_hash, ready.prompt_hash);
    assert.equal(requests.length, count + 1);
  }
  const missing = { ...createPoemVisualFallback(poem), date: "2026-11-12" };
  const count = requests.length;
  reply = () => Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
  assert.match((await generateVisualImage(missing)).error!, /quota/);
  assert.equal(requests.length, count + 1);
  const blank = await sharp({ create: { width: 200, height: 250, channels: 3, background: "white" } }).png().toBuffer();
  reply = () => Response.json({ data: [{ b64_json: blank.toString("base64") }] });
  const failed = await generateVisualImage(missing);
  assert.equal(failed.image_path, null);
  assert.match(failed.error!, /blank_image/);
  assert.equal(requests.length, count + 2);
  const rateLimited = () => Response.json({ error: { code: "rate_limit_exceeded" } }, { status: 429 });
  reply = rateLimited;
  assert.match((await generateVisualImage(missing)).error!, /rate_limit/);
  assert.equal(requests.length, count + 5);
  let retry = false;
  reply = () => {
    if (retry) return Response.json({ data: [{ b64_json: png.toString("base64") }] });
    retry = true;
    return rateLimited();
  };
  assert.equal((await generateVisualImage(missing)).provider, "openai");
  assert.equal(requests.length, count + 7);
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
