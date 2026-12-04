import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { DailyPoem, DreamRecord, MemoryTrace, MoodKey, UcuBedenState } from "../lib/types";
import type { GenerationJournal } from "../lib/generationLifecycle";

const repo = process.cwd();
const fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ucu-poet-journey-"));
const originalFetch = globalThis.fetch;
const originalLog = console.log;
const savedEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("OPENAI_") || key === "NEWS_API_KEY" || key === "WEATHER_API_KEY"));
const [poemFixture, dreamFixture] = await Promise.all([
  fs.readFile(path.join(repo, "data/generated_poems/2026-12-04.json"), "utf8").then((text) => JSON.parse(text) as DailyPoem),
  fs.readFile(path.join(repo, "data/dreams/2026-12-04.json"), "utf8").then((text) => JSON.parse(text) as DreamRecord)
]);

type Day = { title: string; text: string; image: string; tension?: boolean; repeated?: string; mood: string };
const days: Day[] = [
  { title: "Erken Çözülme", text: "Zarfı henüz açmadım.\nMühür benden uzun süre bekledi.", image: "Zarfı", tension: true, mood: "Tereddüdüm bekledikçe inceliyor." },
  { title: "Uzağın İzni", text: "Dürbün görüşümü benden önce unuttu.\nUzakta küçülen itiraz geri gelmedi.", image: "Dürbün", mood: "Uzaklık artık eskisi kadar kesin değil." },
  { title: "Kapanmayan Söz", text: "Zarfı hâlâ açamıyorum.\nKelimeler mührün çevresinde yavaşça dönüyor.", image: "Zarfı", tension: true, mood: "Kararsızlığım yerinde durmayı öğreniyor." },
  { title: "Soyulan İtiraz", text: "Mandalina kabuğundan sarı bir susma.\nHevesimi soyarken ilk itirazı ayırdım.", image: "Mandalina", mood: "Hevesim küçük bir pürüzle sürüyor." },
  { title: "Ödünç Durak", text: "Düdük sesini başkasına ödünç verdi.\nBenim sessizliğim biraz daha uzadı.", image: "Düdük", mood: "Suskunluğumda başkasına ait bir gecikme var." },
  { title: "Dönen Karar", text: "Pusula dön, dön diye seslendi.\nBildiğim uzaklık benden önce döndü.", image: "Pusula", repeated: "dön", mood: "Yönümü unuttukça biraz hafifliyorum." },
  { title: "Eksik Yarım", text: "Makas sorunun yarısını kesip bıraktı.\nÖteki yarısı kendi kendine uzadı.", image: "Makas", mood: "Eksilen sorum cevabından daha ağır." },
  { title: "Mührün Ardından", text: "Sonunda zarfı açtım.\nMühür sessizce çözülüp başka susuş bıraktı.", image: "zarfı", mood: "Beklediğim açıklık daha sessiz çıktı." },
  { title: "Yanlış Çözüm", text: "İplik düğümünü bana emanet etti.\nÇözdüğüm cevap yeniden başka yönde gerildi.", image: "İplik", mood: "Gevşediğimi sandığım yer yeniden geriliyor." },
  { title: "Daralan Karanlık", text: "Fener gecenin eksik ucunu gösterdi.\nGördüğüm kadarıyla karanlık daha kısa.", image: "Fener", mood: "Belirsizliğim bu kez daha dar." },
  { title: "Hedefsiz Cesaret", text: "Bilye hiçbir hedefe ait değildi.\nYuvarlanırken küçük cesaretim yanında kaldı.", image: "Bilye", mood: "Cesaretim varacağı yeri henüz bilmiyor." },
  { title: "Ağır Cevap", text: "Çakıl suyun kararını ağırdan aldı.\nYavaşlayan sesim bir süre daha kaldı.", image: "Çakıl", mood: "Cevabım acele etmeden ağırlaşıyor." },
  { title: "Pürüzün Adı", text: "Rende pürüzün adını sessizce değiştirdi.\nDüzelen itiraz artık bana benzemiyor.", image: "Rende", mood: "Değişen itirazımı biraz uzaktan duyuyorum." }
];

type Request = { date: string; name: string; input: string; rejected: boolean };
const requests: Request[] = [];
const unknownRequests: string[] = [];
const lifecycleLogs: unknown[][] = [];
const originalRecords = new Map<string, string>();
const expectedRecalls = new Map<string, number>();
let currentDate = "";
let currentDay = days[0];
let rejectPoemAttempt = false;
let weatherCalls = 0;
let imageCalls = 0;
let firstIntentionId: string | undefined;
let afterThirteen: UcuBedenState | undefined;

process.chdir(fixtureRoot);
console.log = (...args: unknown[]) => { lifecycleLogs.push(args); };
globalThis.fetch = async (url) => {
  unknownRequests.push(String(url));
  throw new Error("Unexpected fetch before the offline journey fixtures were ready: " + String(url));
};
for (const key of Object.keys(process.env)) if (key.startsWith("OPENAI_") || key === "NEWS_API_KEY" || key === "WEATHER_API_KEY") delete process.env[key];
process.env.OPENAI_API_KEY = "offline-journey-fixture";

try {
  // Storage captures cwd at import: importing after chdir isolates every real
  // generator, journal, archive, and state write from the repository.
  const storage = await import("../lib/fileStorage");
  const { runDailyPoem } = await import("./generateDailyPoem");
  const { runNightDream } = await import("./generateDream");
  const { episodeMatchesSource } = await import("../lib/episodicMemory");
  const { deriveCharacterEvolution } = await import("../lib/characterEvolution");
  const { calculateMood } = await import("../lib/moodEngine");
  const { createPoemVisual, createDreamVisual } = await import("../lib/visualEngine");
  const { addCalendarDays } = await import("../lib/scheduler");
  const { visualImageIsUsable } = await import("../lib/visualFileStatus");

  await storage.ensureDataDirs();
  await storage.writeJsonFile("data/settings/rss_sources.json", []);
  await storage.writeTextFile("poems_input/seed.txt", "Sırça düşünceyi vakitsiz bir gülüş tutar.\nSözdizimim hafifçe tökezler, kendine açıklama yapmaz.");

  // Existing local covers keep the real visual-repair path active without
  // making a visual-reading or image-generation request.
  const pixels = Buffer.alloc(128 * 160 * 3);
  for (let y = 0; y < 160; y += 1) for (let x = 0; x < 128; x += 1) {
    const offset = (y * 128 + x) * 3;
    pixels[offset] = (x * 11 + y * 3) % 256;
    pixels[offset + 1] = (y * 7) % 256;
    pixels[offset + 2] = (x * 5) % 256;
  }
  const cover = await sharp(pixels, { raw: { width: 128, height: 160, channels: 3 } }).png().toBuffer();
  await fs.mkdir("public/generated/visuals", { recursive: true });
  const dates = days.map((_, index) => addCalendarDays("2027-01-01", index));
  for (const date of dates) {
    for (const type of ["poem", "dream"] as const) {
      const imagePath = "/generated/visuals/" + date + "-" + type + ".png";
      await fs.writeFile("public" + imagePath, cover);
      const fresh = type === "poem"
        ? createPoemVisual({ ...poemFixture, date })
        : createDreamVisual({ ...dreamFixture, date, source_date: date });
      const visual = { ...fresh, image_path: imagePath, provider: "openai" as const, fallback: false, error: null, output_format: "png" as const };
      assert.equal(await visualImageIsUsable(visual), true);
      await storage.writeJsonFile("data/visuals/" + date + "-" + type + ".json", visual);
    }
  }

  const response = (payload: unknown) => Response.json({ status: "completed", output_text: JSON.stringify(payload) });
  globalThis.fetch = async (url, init) => {
    const address = String(url);
    if (address.startsWith("https://api.open-meteo.com/")) {
      weatherCalls += 1;
      return Response.json({ error: "offline weather fixture" }, { status: 503 });
    }
    if (address.includes("/images/")) imageCalls += 1;
    if (address !== "https://api.openai.com/v1/responses") {
      unknownRequests.push(address);
      throw new Error("Unexpected fetch in offline journey: " + address);
    }
    const body = JSON.parse(String(init?.body)) as { input?: string; text?: { format?: { name?: string } } };
    const name = body.text?.format?.name ?? "";
    const rejected = name === "ucu_beden_daily_poem" && rejectPoemAttempt;
    requests.push({ date: currentDate, name, input: body.input ?? "", rejected });
    if (name === "ucu_beden_source_public_digest") {
      return Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
    }
    if (rejected) return Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
    if (name === "ucu_beden_daily_poem") return response({ poem: currentDay.text, mood_sentence: "Bugünkü hali: " + currentDay.mood });
    if (name === "ucu_beden_poem_title") return response({ title: currentDay.title });
    if (name === "poem_episode") {
      assert.equal(body.input, currentDay.text);
      const firstLine = currentDay.text.split("\n")[0];
      return response({
        event_relation: { text: currentDay.image + " çevresinde bir ilişki hatırlanıyor.", evidence_quotes: [firstLine] },
        images: [{ text: currentDay.image, evidence_quotes: [currentDay.image] }],
        unresolved_tension: currentDay.tension
          ? { text: "Zarf çevresinde bekleme sürüyor.", evidence_quotes: [firstLine] } : null,
        language_experiment: currentDay.repeated
          ? { text: "Dön sözü cümlede yineleniyor.", evidence_quotes: ["dön, dön"] } : null
      });
    }
    if (name === "ucu_beden_dream") return response({
      title: "Gecikmiş Yankı",
      dream_text: "Unuttuğum ses kendi izinden geri döndü.\nBir cevap beni uyandırmadan vazgeçti.",
      symbols: ["unutulan ses"],
      mood_after: "Sakin ve hafiflemiş kaldım.",
      memory_mutations: ["Cevap verilmeden yön değiştirdi."]
    });
    unknownRequests.push(address + " schema=" + name);
    throw new Error("Unexpected Responses schema in offline journey: " + name);
  };

  const journalFor = (date: string, kind: "poem" | "dream") =>
    storage.readJsonFile<GenerationJournal | null>("data/generation_runs/" + date + "-" + kind + ".json", null);
  const archiveFile = (date: string, kind: "poem" | "dream") =>
    (kind === "poem" ? "data/generated_poems/" : "data/dreams/") + date + ".json";

  const checkActualRecall = async (record: DailyPoem | DreamRecord, kind: "poem" | "dream") => {
    const schema = kind === "poem" ? "ucu_beden_daily_poem" : "ucu_beden_dream";
    const sent = requests.filter((request) => request.date === record.date && request.name === schema && !request.rejected).at(-1);
    assert.ok(sent, "the accepted record must have an actual creative request");
    const memoryBlock = sent.input.split("\nHafızadan kalanlar\n")[1]?.split("\n\nDış etkiler")[0] ?? "";
    const selection = record.memory_selection!;
    const traces = new Map((await storage.listMemoryTraces()).map((trace) => [trace.id, trace]));
    if (selection.selected_trace_ids.length) {
      assert.equal(selection.selected_trace_ids.length, selection.memory_prompt_fragments.length);
      assert.equal((memoryBlock.match(/^- (?:Geçmişten kalan etki|Dolaylı çağrışım|Bastırılmış kalıntı):/gm) ?? []).length, selection.selected_trace_ids.length);
    }
    for (const [index, id] of selection.selected_trace_ids.entries()) {
      const trace = traces.get(id);
      const fragment = selection.memory_prompt_fragments[index];
      assert.ok(trace && trace.date < record.date, "each counted recall has an earlier source trace");
      assert.ok(memoryBlock.includes(fragment), "a counted recall must appear in the actual submitted memory block");
      assert.ok(trace.transformed_text.replace(/\s+/gu, " ").includes(fragment), "the sent fragment belongs to the recorded ID");
      expectedRecalls.set(id, (expectedRecalls.get(id) ?? 0) + 1);
    }
  };

  for (const [index, day] of days.entries()) {
    currentDate = dates[index];
    currentDay = day;
    if (index === 4) {
      const before = await storage.readState();
      const beforeTraces = await storage.listMemoryTraces();
      const episodeCalls = requests.filter((request) => request.name === "poem_episode").length;
      rejectPoemAttempt = true;
      const held = await runDailyPoem({ date: currentDate });
      rejectPoemAttempt = false;
      assert.equal(held.status, "provisional");
      assert.deepEqual(await storage.readState(), before, "a failed attempt cannot change lived state");
      assert.deepEqual(await storage.listMemoryTraces(), beforeTraces);
      assert.equal(await storage.pathExists(archiveFile(currentDate, "poem")), false);
      assert.equal(requests.filter((request) => request.name === "poem_episode").length, episodeCalls);
      assert.equal((await journalFor(currentDate, "poem"))?.stage, "provisional");
    }

    const result = await runDailyPoem({ date: currentDate });
    assert.equal(result.status, "generated", currentDate + ": " + JSON.stringify(result.record.generation));
    const poem = result.record as DailyPoem;
    assert.equal(poem.poem_text, day.text);
    assert.equal(poem.age_months, index + 1);
    assert.equal(poem.generation.publication?.publishable, true);
    assert.ok(poem.analysis.episode?.provider === "openai" || poem.analysis.episode?.provider === "deterministic", "a conservatively rejected extraction must retain a safe, source-linked fallback");
    assert.ok(episodeMatchesSource(poem.analysis.episode, currentDate, poem.poem_text));
    assert.equal((await journalFor(currentDate, "poem"))?.stage, "complete");
    await checkActualRecall(poem, "poem");
    originalRecords.set(archiveFile(currentDate, "poem"), await fs.readFile(archiveFile(currentDate, "poem"), "utf8"));

    const state = await storage.readState();
    assert.equal(state.generated_days, index + 1);
    assert.equal(state.age_months, index + 1);
    assert.ok(state.memory_density >= 0 && state.memory_density < 100);
    const intentions = state.character_evolution!.intentions;
    if (index === 0) {
      firstIntentionId = state.character_evolution!.open_intentions[0]?.id;
      assert.ok(firstIntentionId, "an evidenced unfinished action opens an intention");
    }
    if (index >= 1 && index < 7) assert.ok(state.character_evolution!.open_intentions.some((intent) => intent.id === firstIntentionId), "the unresolved thread persists");
    if (index === 2) assert.equal(intentions.find((intent) => intent.id === firstIntentionId)?.status, "revisited");
    if (index >= 7) {
      const intention = intentions.find((intent) => intent.id === firstIntentionId);
      assert.equal(intention?.status, "resolved");
      assert.equal(intention?.resolution?.source_date, dates[7]);
      assert.ok(!state.character_evolution!.open_intentions.some((intent) => intent.id === firstIntentionId));
    }
    if (index === 11) {
      const review = state.character_evolution!.reviews[0];
      assert.equal(review.age_to, 12);
      assert.equal(review.metrics.poem_count, 12);
      assert.ok(review.changes.length >= 1 && review.changes.length <= 2, "a complete period makes at most two evidenced style changes");
    }
    if (index === 12) {
      const prompt = requests.filter((request) => request.date === currentDate && request.name === "ucu_beden_daily_poem").at(-1)!.input;
      assert.match(prompt, /Geçmiş yazılardan küçük üslup denemesi:/);
      assert.equal((await storage.readDailyLife(currentDate))?.character_context?.style_review_id, "character-year-1");
    }

    const dreamResult = await runNightDream({ date: currentDate });
    assert.equal(dreamResult.status, "generated", currentDate + " dream: " + JSON.stringify(dreamResult.record.generation));
    const dream = dreamResult.record as DreamRecord;
    assert.equal(dream.generation.publication?.publishable, true);
    assert.equal((await journalFor(currentDate, "dream"))?.stage, "complete");
    await checkActualRecall(dream, "dream");
    originalRecords.set(archiveFile(currentDate, "dream"), await fs.readFile(archiveFile(currentDate, "dream"), "utf8"));
    assert.equal((await storage.readState()).age_months, index + 1, "dreams never increment age");
  }

  const poems = await storage.listGeneratedPoems();
  const dreams = await storage.listDreams();
  assert.equal(poems.length, 13);
  assert.equal(dreams.length, 13);
  assert.ok(poems.filter((poem) => poem.analysis.episode?.provider === "openai").length >= 12, "the journey exercises successful provider extraction as well as its conservative fallback");
  assert.ok(expectedRecalls.size > 0, "the journey must actually exercise recall");
  const traces: MemoryTrace[] = await storage.listMemoryTraces();
  for (const trace of traces) assert.equal(trace.times_recalled, expectedRecalls.get(trace.id) ?? 0, "persisted recall counts match actual sent IDs: " + trace.id);
  assert.equal(poems[5].analysis.episode?.language_experiment?.interpretation, true);
  assert.equal((await journalFor(dates[4], "poem"))?.attempt, 2);

  // The same accepted data drives a counterfactual mood calculation. This
  // verifies that the prior dream reaches the numeric mood, not just metadata.
  const second = poems[1];
  const secondJournal = (await journalFor(second.date, "poem"))!;
  const evolution = deriveCharacterEvolution({ date: second.date, poems, dreams });
  const moodInput = { date: second.date, state: secondJournal.candidate.snapshot.previous_state, sources: second.sources,
    inputAnalysis: secondJournal.candidate.snapshot.input_analysis, characterEvolution: evolution };
  const replayedMood = calculateMood(moodInput);
  const withoutDream = calculateMood({ ...moodInput, characterEvolution: { ...evolution, dream_aftereffect: null } });
  assert.deepEqual(replayedMood.mood, second.mood);
  const influence = second.mood_metadata!.character_influence!;
  assert.equal(influence.dream_source_ref, "data/dreams/" + dates[0] + ".json");
  assert.ok(Object.values(influence.dream_delta).some((value) => value !== 0));
  for (const [key, delta] of Object.entries(influence.dream_delta)) {
    assert.ok(Math.abs(delta) <= 3);
    assert.equal(second.mood[key as MoodKey] - withoutDream.mood[key as MoodKey], delta);
  }

  afterThirteen = await storage.readState();
  assert.equal(afterThirteen.generated_days, 13);
  assert.equal(afterThirteen.age_months, 13);
  const requestsBeforeRepeats = requests.length;
  for (const date of dates) {
    currentDate = date;
    assert.equal((await runDailyPoem({ date })).status, "existing");
    assert.equal((await runNightDream({ date })).status, "existing");
  }
  assert.equal(requests.length, requestsBeforeRepeats, "repeating accepted days never regenerates text, episodes, or images");
  assert.deepEqual(await storage.readState(), afterThirteen);
  assert.deepEqual(await storage.listMemoryTraces(), traces);
  for (const [file, text] of originalRecords) assert.equal(await fs.readFile(file, "utf8"), text, "accepted originals are immutable: " + file);
  assert.equal(imageCalls, 0);
  assert.equal(weatherCalls, 14);
  assert.deepEqual(unknownRequests, []);
  console.log = originalLog;
  console.log(JSON.stringify({
    status: "passed", completed_days: poems.length, dreams: dreams.length, years_reviewed: afterThirteen.character_evolution!.reviews.length,
    recalled_trace_count: expectedRecalls.size, response_requests_mocked: requests.length, image_requests: imageCalls,
    checks: ["real_generators_and_publication", "provisional_attempt_does_not_age", "grounded_episodes",
      "actual_prompt_recall_accounting", "persistent_then_resolved_intention", "dream_changes_next_mood",
      "twelve_day_review_reaches_next_prompt", "repeat_preserves_originals_and_state"],
    network: "fully_intercepted", repository_archive_mutations: 0
  }));
} finally {
  console.log = originalLog;
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(process.env)) if (key.startsWith("OPENAI_") || key === "NEWS_API_KEY" || key === "WEATHER_API_KEY") delete process.env[key];
  for (const [key, value] of Object.entries(savedEnv)) if (value !== undefined) process.env[key] = value;
  process.chdir(repo);
  await fs.rm(fixtureRoot, { recursive: true, force: true });
}
