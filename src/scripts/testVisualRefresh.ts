import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { DailyPoem, DreamRecord, VisualKind, VisualMetadata } from "../lib/types";
import type { VisualRefreshItem, VisualRefreshRequest, VisualRefreshResult } from "../lib/visualRefresh";

const repo = process.cwd();
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "ucu-visual-refresh-"));
const originalFetch = globalThis.fetch;
const originalLog = console.log;
const originalEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("OPENAI_")));
const [poemFixture, dreamFixture, stateFixture] = await Promise.all([
  fs.readFile(path.join(repo, "data/generated_poems/2026-12-04.json"), "utf8").then((text) => JSON.parse(text) as DailyPoem),
  fs.readFile(path.join(repo, "data/dreams/2026-12-04.json"), "utf8").then((text) => JSON.parse(text) as DreamRecord),
  fs.readFile(path.join(repo, "data/state/ucu_beden_state.json"), "utf8")
]);
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const styleVersion = "offline-reviewed-airbrush-v1";
const poemText = "Zarfı henüz açmadım.\nMühür benden uzun süre bekledi.";
const dreamText = "Unuttuğum ses kendi izinden döndü.\nCevap beni uyandırmadan vazgeçti.";
const sourceFor = (kind: VisualKind) => kind === "poem" ? poemText : dreamText;
const sourceHash = (kind: VisualKind, source = sourceFor(kind)) => sha(kind + "\n" + source.trim());
const keyFor = (item: Pick<VisualRefreshItem, "date" | "kind">) => item.date + "-" + item.kind;
const immutableFiles = new Map<string, string>();
const oldCovers = new Map<string, string>();
const logs: unknown[][] = [];
const unexpectedFetches: string[] = [];
let providerHookCalls = 0;
let realImageRequests = 0;
let realConceptRequests = 0;
let referenceRequests = 0;

process.chdir(temporary);
console.log = (...values: unknown[]) => { logs.push(values); };
globalThis.fetch = async (url) => {
  unexpectedFetches.push(String(url));
  throw new Error("No network is allowed in visual refresh tests: " + String(url));
};
for (const key of Object.keys(process.env)) if (key.startsWith("OPENAI_")) delete process.env[key];
process.env.OPENAI_API_KEY = "offline-visual-refresh";
process.env.OPENAI_IMAGE_FORMAT = "png";

try {
  // All production modules are loaded after changing cwd; every archive,
  // metadata, reference cache and generated image stays in this temporary tree.
  const storage = await import("../lib/fileStorage");
  const { runVisualRefresh } = await import("../lib/visualRefresh");
  const { generateVisualImage } = await import("../lib/openaiImageProvider");
  const { createPoemVisual, createDreamVisual } = await import("../lib/visualEngine");
  const { loadVisualReferences } = await import("../lib/visualStyleReferences");
  const { inspectVisualImagePath } = await import("../lib/visualFileStatus");
  const { addCalendarDays } = await import("../lib/scheduler");

  await storage.ensureDataDirs();
  await storage.writeTextFile("data/state/ucu_beden_state.json", stateFixture);
  immutableFiles.set("data/state/ucu_beden_state.json", stateFixture);
  await storage.writeJsonFile("data/memory/index.json", { version: 1, trace_count: 0, fixture: "manual illustration must never rebuild memory" });
  immutableFiles.set("data/memory/index.json", await fs.readFile("data/memory/index.json", "utf8"));

  const pixels = (variant: number) => {
    const buffer = Buffer.alloc(128 * 160 * 3);
    for (let y = 0; y < 160; y += 1) for (let x = 0; x < 128; x += 1) {
      const at = (y * 128 + x) * 3;
      buffer[at] = (x * 11 + y * 3 + variant * 31) % 256;
      buffer[at + 1] = (y * 7 + variant * 53) % 256;
      buffer[at + 2] = (x * 5 + variant * 17) % 256;
    }
    return sharp(buffer, { raw: { width: 128, height: 160, channels: 3 } }).png().toBuffer();
  };
  const [oldImage, replacementImage, changedImage] = await Promise.all([pixels(0), pixels(1), pixels(2)]);
  await fs.mkdir("public/generated/visuals", { recursive: true });
  const settings = {
    version: styleVersion, channel_slug: "offline-airbrush-style", cooldown_days: 0,
    references: [
      { block_id: 101, family: "soft_airbrush", role: "primary", kinds: ["poem", "dream"], note: "Soft painted volumes and restrained local highlights.", enabled: true },
      { block_id: 102, family: "chrome_gel", role: "material", kinds: ["dream"], note: "Cloudy translucent material with a small tactile reflection.", enabled: true }
    ]
  };
  await storage.writeJsonFile("data/settings/visual_style.json", settings);

  const makeArchive = async (date: string, kind: VisualKind) => {
    // Legacy mock status is deliberate: a reviewed illustration may be added,
    // but the original text and publication history may never be upgraded.
    const generation = { ...(kind === "poem" ? poemFixture.generation : dreamFixture.generation), provider: "mock" as const, publication: undefined };
    const record = kind === "poem"
      ? { ...poemFixture, date, title: "Bekleyen Söz", poem_text: poemText, generation }
      : { ...dreamFixture, date, source_date: date, title: "Unutulan Ses", dream_text: dreamText, generation };
    const archivePath = (kind === "poem" ? "data/generated_poems/" : "data/dreams/") + date + ".json";
    await storage.writeJsonFile(archivePath, record);
    immutableFiles.set(archivePath, await fs.readFile(archivePath, "utf8"));
    const fresh = kind === "poem" ? createPoemVisual(record as DailyPoem) : createDreamVisual(record as DreamRecord);
    const imagePath = "/generated/visuals/" + date + "-" + kind + ".png";
    await fs.writeFile("public" + imagePath, oldImage);
    oldCovers.set("public" + imagePath, sha(oldImage));
    const visual: VisualMetadata = { ...fresh, image_path: imagePath, provider: "openai", model: "original-archive-model",
      output_format: "png", fallback: false, error: null, visual_prompt: "The original archived prompt.", prompt_hash: sha("original") };
    await storage.writeJsonFile("data/visuals/" + date + "-" + kind + ".json", visual);
    return { visual, item: { date, kind, source_hash: sourceHash(kind), source_review: "reviewed_archive" as const } };
  };

  const items: VisualRefreshItem[] = [];
  for (let day = 0; day < 42; day += 1) {
    const date = addCalendarDays("2026-01-01", day);
    for (const kind of ["poem", "dream"] as const) items.push((await makeArchive(date, kind)).item);
  }
  const requestFor = (id: string, approvedItems: VisualRefreshItem[], max = 2): VisualRefreshRequest => ({
    version: 1, id, from: approvedItems.map((item) => item.date).sort()[0], to: approvedItems.map((item) => item.date).sort().at(-1)!,
    style_version: styleVersion, max_items_per_run: max, items: approvedItems
  });
  const saveRequest = (request: VisualRefreshRequest) => storage.writeJsonFile("data/visual_refresh/requests/" + request.id + ".json", request);
  const readResult = (id: string) => storage.readJsonFile<VisualRefreshResult | null>("data/visual_refresh/results/" + id + ".json", null);
  const metadataPath = (item: VisualRefreshItem) => "data/visuals/" + keyFor(item) + ".json";
  const treeSnapshot = async (): Promise<Record<string, string>> => {
    const snapshot: Record<string, string> = {};
    const walk = async (directory: string) => {
      for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) { snapshot[file + "/"] = "directory"; await walk(file); }
        else if (entry.isFile()) snapshot[file] = sha(await fs.readFile(file));
      }
    };
    await walk(".");
    return snapshot;
  };

  // Exercise the real image provider as well as the batch hook. These Are.na,
  // CDN and OpenAI responses are deterministic fixtures, never live traffic.
  globalThis.fetch = async (url, init) => {
    const address = String(url);
    if (address.startsWith("https://api.are.na/")) {
      referenceRequests += 1;
      return Response.json({ data: [101, 102].map((id) => ({ id, type: "Image", image: { src: "https://images.are.na/" + id + ".png" } })), meta: { has_more_pages: false } });
    }
    if (address.startsWith("https://images.are.na/")) {
      referenceRequests += 1;
      return new Response(new Uint8Array(replacementImage), { status: 200, headers: { "Content-Type": "image/png" } });
    }
    if (address === "https://api.openai.com/v1/responses") {
      realConceptRequests += 1;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.text.format.name, "visual_concept");
      const requiredNoun = /Required primary noun: "([^"]+)"/u.exec(String(body.instructions))?.[1];
      assert.ok(requiredNoun, "the real reader request must specify its planned main form");
      return Response.json({ status: "completed", output_text: JSON.stringify({
        feeling: "Hesitation continues pressing inward before it can settle.",
        anchor: "A withheld answer has acquired a small physical weight.",
        scene: `A satin-painted ${requiredNoun} leans into one small opaque bead.`,
        composition: "Close crop, soft silhouette and wide quiet space.",
        palette: "Muted yellow, pale coral and deep teal."
      }) });
    }
    if (address === "https://api.openai.com/v1/images/edits") {
      realImageRequests += 1;
      assert.ok(init?.body instanceof FormData);
      const attached = init.body.getAll("image[]");
      assert.equal(attached.length, 1);
      assert.ok(attached[0] instanceof Blob);
      assert.deepEqual(Buffer.from(await attached[0].arrayBuffer()), replacementImage);
      return Response.json({ data: [{ b64_json: replacementImage.toString("base64") }] });
    }
    unexpectedFetches.push(address);
    throw new Error("Unexpected network operation in visual refresh test: " + address);
  };

  const actualFixture = await makeArchive("2026-03-01", "poem");
  const realReady = await generateVisualImage(actualFixture.visual, poemText, {
    force: true, outputNamespace: "refresh-provider-fixture", requireStyleReferences: true
  });
  assert.equal(realReady.last_attempt_error, null);
  assert.equal(realReady.error, null);
  assert.equal(realReady.image_path, "/generated/visuals/refresh-provider-fixture/2026-03-01-poem.png");
  assert.equal(realReady.style_reference?.status, "arena");
  assert.equal(realReady.visual_concept?.source_hash, sourceHash("poem"));
  assert.equal((await inspectVisualImagePath(realReady.image_path!)).usable, true);
  assert.equal(sha(await fs.readFile("public" + actualFixture.visual.image_path!)), sha(oldImage));
  assert.equal(realImageRequests, 1);
  assert.equal(realConceptRequests, 1);
  const references = await loadVisualReferences({ date: "2026-03-02", kind: "dream", sourceHash: sourceHash("dream") });
  assert.equal(references.references.length, 2);
  const styleReferences = references.provenance;

  await storage.writeJsonFile("data/settings/visual_style.json", { ...settings, references: [] });
  const imageRequestsBeforeFailure = realImageRequests;
  const refused = await generateVisualImage({ ...actualFixture.visual, visual_concept: realReady.visual_concept }, poemText, {
    force: true, outputNamespace: "refresh-no-references", requireStyleReferences: true
  });
  assert.match(refused.last_attempt_error ?? "", /verified Are.na style reference/);
  assert.equal(refused.image_path, actualFixture.visual.image_path, "a required-reference failure preserves the usable old image");
  assert.equal(realImageRequests, imageRequestsBeforeFailure);
  assert.equal(await storage.pathExists("public/generated/visuals/refresh-no-references"), false);
  await assert.rejects(generateVisualImage(actualFixture.visual, poemText, { force: true, outputNamespace: "../escape", requireStyleReferences: true }), /namespace/);
  await storage.writeJsonFile("data/settings/visual_style.json", settings);

  // No refresh hook is allowed to hide accidental real provider traffic.
  globalThis.fetch = async (url) => {
    unexpectedFetches.push(String(url));
    throw new Error("Unexpected fetch after the offline provider fixture: " + String(url));
  };
  const makeReplacement: typeof generateVisualImage = async (visual, text, options) => {
    providerHookCalls += 1;
    assert.equal(options?.force, true);
    assert.equal(options?.requireStyleReferences, true);
    assert.match(options?.outputNamespace ?? "", /^refresh-/);
    assert.equal(text, sourceFor(visual.type));
    const hash = sourceHash(visual.type, text);
    const imagePath = "/generated/visuals/" + options!.outputNamespace + "/" + visual.date + "-" + visual.type + ".png";
    await fs.mkdir(path.dirname("public" + imagePath), { recursive: true });
    await fs.writeFile("public" + imagePath, replacementImage);
    return {
      ...visual, generated_at: "2026-12-04T12:00:00.000Z", image_path: imagePath, provider: "openai", model: "offline-replacement",
      output_format: "png", fallback: false, error: null, last_attempt_error: null,
      visual_concept: { ...realReady.visual_concept!, source_hash: hash },
      style_reference: { ...styleReferences, status: "cache", selection_key: sha(JSON.stringify([visual.date, visual.type, hash, styleVersion])),
        references: styleReferences.references.filter((reference) => visual.type === "dream" || reference.role === "primary") },
      prompt_hash: sha("replacement:" + visual.date + ":" + visual.type), input_hash: sha(hash + ":" + styleVersion)
    };
  };
  const run = (requestId: string, hooks: Parameters<typeof runVisualRefresh>[1] = { generate: makeReplacement }) =>
    runVisualRefresh({ requestId, checkpointGit: false }, hooks);

  const main: VisualRefreshRequest = { ...requestFor("full-eighty-four", items), preview_only: true };
  await saveRequest(main);
  const beforeDryRun = await treeSnapshot();
  const dry = await runVisualRefresh({ requestId: main.id, dryRun: true, checkpointGit: false }, { generate: makeReplacement });
  assert.equal(dry.status, "dry_run");
  assert.equal(dry.total, 84);
  assert.equal(dry.attempted, 0);
  assert.equal(providerHookCalls, 0);
  assert.deepEqual(await treeSnapshot(), beforeDryRun, "dry-run must not write metadata, results, caches, images or directories");

  const wrongSource = requestFor("changed-source", [...items.slice(0, -1), { ...items.at(-1)!, source_hash: "f".repeat(64) }]);
  await saveRequest(wrongSource);
  await assert.rejects(run(wrongSource.id), /source changed|missing/);
  assert.equal(providerHookCalls, 0, "the entire 84-item scope is checked before the first provider call");
  const wrongStyle = { ...requestFor("changed-style", items), style_version: "unreviewed-style-version" };
  await saveRequest(wrongStyle);
  await assert.rejects(run(wrongStyle.id), /style changed/);
  assert.equal(providerHookCalls, 0);
  for (const invalid of ["true", null, 1]) {
    await storage.writeJsonFile("data/visual_refresh/requests/invalid-preview.json", { ...main, id: "invalid-preview", preview_only: invalid });
    await assert.rejects(run("invalid-preview"), /Invalid or unbounded/);
  }
  assert.equal(providerHookCalls, 0, "a present preview flag must be a strict boolean");

  const beforePreviewMetadata = new Map(await Promise.all(items.map(async (item) => [metadataPath(item), await fs.readFile(metadataPath(item), "utf8")] as const)));
  const canary = await run(main.id);
  assert.deepEqual({ status: canary.status, total: canary.total, completed: canary.completed, previewed: canary.previewed, attempted: canary.attempted, failed: canary.failed },
    { status: "preview", total: 84, completed: 0, previewed: 2, attempted: 2, failed: 0 });
  const canaryResult = (await readResult(main.id))!;
  assert.equal(Object.values(canaryResult.items).filter((entry) => entry.status === "generated").length, 2);
  assert.equal(Object.values(canaryResult.items).filter((entry) => entry.status === "complete").length, 0);
  assert.equal(canaryResult.items[keyFor(items[0])].previous_image_path, "/generated/visuals/" + keyFor(items[0]) + ".png");
  assert.equal(canaryResult.items[keyFor(items[1])].previous_image_path, "/generated/visuals/" + keyFor(items[1]) + ".png");
  for (const [file, text] of beforePreviewMetadata) assert.equal(await fs.readFile(file, "utf8"), text, "preview cannot publish over a canonical cover");
  for (const item of items.slice(0, 2)) assert.equal((await inspectVisualImagePath(canaryResult.items[keyFor(item)].visual!.image_path!)).usable, true);
  const previewSnapshot = await treeSnapshot();
  const previewAgain = await run(main.id, { generate: async () => { throw new Error("repeating the preview must not call the provider"); } });
  assert.equal(previewAgain.status, "preview");
  assert.equal(previewAgain.previewed, 2);
  assert.equal(previewAgain.completed, 0);
  assert.equal(previewAgain.attempted, 0);
  const previewDryRun = await runVisualRefresh({ requestId: main.id, dryRun: true, checkpointGit: false });
  assert.deepEqual(previewDryRun.next_items, [], "the preview cap is cumulative across invocations");
  assert.deepEqual(await treeSnapshot(), previewSnapshot, "repeating a preview must not write or publish anything");
  assert.equal(providerHookCalls, 2);

  // Approving the preview and growing its batch size preserves the same scope.
  // The first two staged images publish without being regenerated.
  await saveRequest({ ...main, preview_only: false, max_items_per_run: 10 });
  let batches = 1;
  for (;;) {
    const next = await run(main.id);
    batches += 1;
    assert.ok(next.attempted <= 10);
    assert.equal(next.failed, 0);
    if (batches === 2) {
      assert.equal(next.completed, 12, "the two preview images publish in addition to ten newly generated images");
      assert.equal(next.attempted, 10);
      assert.equal(providerHookCalls, 12);
    }
    if (next.status === "complete") break;
    assert.equal(next.status, "partial");
    assert.ok(batches < 12, "the bounded campaign must make progress");
  }
  assert.equal(providerHookCalls, 84);
  const finished = (await readResult(main.id))!;
  assert.equal(finished.scope_hash, canaryResult.scope_hash);
  assert.equal(Object.values(finished.items).filter((entry) => entry.status === "complete").length, 84);
  const completedSnapshot = await treeSnapshot();
  const doneAgain = await run(main.id, { generate: async () => { throw new Error("completed items must not call the provider"); } });
  assert.equal(doneAgain.status, "complete");
  assert.equal(doneAgain.attempted, 0);
  assert.deepEqual(await treeSnapshot(), completedSnapshot);
  for (const item of items) {
    const visual = await storage.readVisual(item.date, item.kind);
    assert.equal(visual?.image_path, "/generated/visuals/refresh-" + main.id + "/" + keyFor(item) + ".png");
    assert.equal(finished.items[keyFor(item)].image_sha256, sha(replacementImage));
  }

  const failedFixture = await makeArchive("2026-02-20", "poem");
  const waitingFixture = await makeArchive("2026-02-20", "dream");
  const failedRequest = requestFor("false-success", [failedFixture.item, waitingFixture.item]);
  await saveRequest(failedRequest);
  const originalMetadata = await fs.readFile(metadataPath(failedFixture.item), "utf8");
  const waitingMetadata = await fs.readFile(metadataPath(waitingFixture.item), "utf8");
  const callsBeforeFailure = providerHookCalls;
  const falseSuccess = await run(failedRequest.id, { generate: async (visual) => {
    providerHookCalls += 1;
    return { ...visual, provider: "openai", fallback: false, error: null, last_attempt_error: "quota: original cover retained" };
  } });
  assert.equal(falseSuccess.status, "failed");
  assert.equal(falseSuccess.completed, 0);
  assert.equal(falseSuccess.failed, 1);
  assert.equal(falseSuccess.attempted, 1);
  assert.equal(providerHookCalls, callsBeforeFailure + 1, "provider failure stops the batch before its next approved item");
  assert.equal((await readResult(failedRequest.id))?.items[keyFor(failedFixture.item)].status, "failed");
  assert.equal((await readResult(failedRequest.id))?.items[keyFor(waitingFixture.item)], undefined);
  assert.equal(await fs.readFile(metadataPath(failedFixture.item), "utf8"), originalMetadata, "an old ready image plus last_attempt_error is not a new success");
  assert.equal(await fs.readFile(metadataPath(waitingFixture.item), "utf8"), waitingMetadata);
  const recoveredFailure = await run(failedRequest.id);
  assert.equal(recoveredFailure.status, "complete");
  assert.equal((await readResult(failedRequest.id))?.items[keyFor(failedFixture.item)].attempts, 2);

  const crashFixture = await makeArchive("2026-02-21", "dream");
  const crashRequest = requestFor("crash-recovery", [crashFixture.item]);
  await saveRequest(crashRequest);
  const beforeCrashMetadata = await fs.readFile(metadataPath(crashFixture.item), "utf8");
  await assert.rejects(run(crashRequest.id, { generate: makeReplacement, afterGenerated: async () => { throw new Error("injected after generated journal"); } }), /injected after generated journal/);
  const generatedJournal = (await readResult(crashRequest.id))!;
  assert.equal(generatedJournal.items[keyFor(crashFixture.item)].status, "generated");
  assert.equal(generatedJournal.items[keyFor(crashFixture.item)].image_sha256, sha(replacementImage));
  assert.equal(await fs.readFile(metadataPath(crashFixture.item), "utf8"), beforeCrashMetadata, "the old canonical cover remains until publication");
  const callsBeforeRecovery = providerHookCalls;
  const recoveredCrash = await run(crashRequest.id, { generate: async () => { throw new Error("a generated checkpoint must resume without another provider call"); } });
  assert.equal(recoveredCrash.status, "complete");
  assert.equal(recoveredCrash.attempted, 0);
  assert.equal(providerHookCalls, callsBeforeRecovery);

  // A different but valid image cannot silently satisfy an existing journal:
  // its recorded content hash must still match on resume.
  const crashEntry = (await readResult(crashRequest.id))!.items[keyFor(crashFixture.item)];
  const replacementDiskPath = "public" + crashEntry.visual!.image_path!;
  await fs.writeFile(replacementDiskPath, changedImage);
  const publishedMetadata = await fs.readFile(metadataPath(crashFixture.item), "utf8");
  await assert.rejects(run(crashRequest.id), /failed verification/);
  assert.equal(providerHookCalls, callsBeforeRecovery);
  assert.equal(await fs.readFile(metadataPath(crashFixture.item), "utf8"), publishedMetadata);
  await fs.writeFile(replacementDiskPath, replacementImage);

  const unsafeFixture = await makeArchive("2026-02-22", "poem");
  const unsafeFile = "data/generated_poems/" + unsafeFixture.item.date + ".json";
  const unsafeSource = "Zarfın yanında https://example.com adresi yazıyordu.\nMühür benden uzun süre bekledi.";
  const unsafeRecord = { ...JSON.parse(await fs.readFile(unsafeFile, "utf8")), poem_text: unsafeSource };
  await storage.writeJsonFile(unsafeFile, unsafeRecord);
  immutableFiles.set(unsafeFile, await fs.readFile(unsafeFile, "utf8"));
  const unsafeRequest = requestFor("fresh-safety-check", [{ ...unsafeFixture.item, source_hash: sourceHash("poem", unsafeSource) }]);
  await saveRequest(unsafeRequest);
  await assert.rejects(run(unsafeRequest.id), /current safety validation|Turkish validation/);
  assert.equal(providerHookCalls, callsBeforeRecovery);

  for (const [file, original] of immutableFiles) assert.equal(await fs.readFile(file, "utf8"), original, "refresh must not rewrite text, publication, state or memory: " + file);
  for (const [file, hash] of oldCovers) assert.equal(sha(await fs.readFile(file)), hash, "old image URLs retain their original bytes: " + file);
  assert.deepEqual(unexpectedFetches, []);
  console.log = originalLog;
  console.log(JSON.stringify({
    status: "passed", reviewed_items: 84, canary_items: 2, batches, real_image_requests_mocked: realImageRequests,
    reference_requests_mocked: referenceRequests, provider_hook_calls: providerHookCalls,
    checks: ["dry_run_has_no_writes", "source_and_style_preflight", "reviewed_mock_archive_is_immutable",
      "preview_preserves_canonical_metadata", "repeated_preview_respects_cumulative_cap", "approved_preview_publishes_without_regeneration",
      "canary_then_bounded_resume", "completed_skip_without_provider", "false_success_preserves_old_metadata",
      "crash_after_generation_resumes_without_provider", "tampered_result_image_rejected",
      "fresh_source_guards", "provider_requires_verified_references", "provider_uses_new_version_url"],
    network: "fully_intercepted", repository_archive_mutations: 0
  }));
} finally {
  console.log = originalLog;
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(process.env)) if (key.startsWith("OPENAI_")) delete process.env[key];
  for (const [key, value] of Object.entries(originalEnvironment)) if (value !== undefined) process.env[key] = value;
  process.chdir(repo);
  await fs.rm(temporary, { recursive: true, force: true });
}
