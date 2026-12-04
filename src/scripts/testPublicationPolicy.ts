import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DailyLifeRecord, DailyPoem, DreamRecord, GenerationContext, InputPoemsAnalysis, PersonalitySettings, UcuBedenState, World } from "../lib/types";

const repo = process.cwd();
const fixture = async <T>(file: string): Promise<T> => JSON.parse(await fs.readFile(path.join(repo, file), "utf8")) as T;
const [originalPoem, originalDream, state, world, personality, inputAnalysis, dailyLife] = await Promise.all([
  fixture<DailyPoem>("data/generated_poems/2026-12-04.json"),
  fixture<DreamRecord>("data/dreams/2026-12-03.json"),
  fixture<UcuBedenState>("data/state/ucu_beden_state.json"),
  fixture<World>("data/world/ucu_beden_world.json"),
  fixture<PersonalitySettings>("data/settings/personality_settings.json"),
  fixture<InputPoemsAnalysis>("data/analysis/input_poems_analysis.json"),
  fixture<DailyLifeRecord>("data/daily_life/2026-12-04.json")
]);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ucu-publication-"));
const originalFetch = globalThis.fetch;
const originalKey = process.env.OPENAI_API_KEY;
process.chdir(dir);
try {
  const { evaluatePublication, withPublicationDecision, isVisualEligible } = await import("../lib/publicationPolicy");
  const { matchesSurfaceNoun } = await import("../lib/turkishSurface");
  const { filterGenerationSurfaceTerms } = await import("../lib/generationContextPacket");
  const { analyzeGeneratedPoemSurface } = await import("../lib/surfaceValidator");
  const { geneticCopyMatches } = await import("../lib/geneticSafety");
  const { requestCreativeJson } = await import("../lib/textProvider");
  const { selectDreamCatchupDates } = await import("../lib/dreamCatchup");
  const { writeTextFile } = await import("../lib/fileStorage");
  const { generatePoemWithLLM } = await import("../lib/poemGenerator");
  const { generateDream } = await import("../lib/dreamEngine");

  const clean: DailyPoem = {
    ...originalPoem,
    poem_text: "Kenarından eksilen bir cevap bıraktım.",
    generation: {
      provider: "openai", model: "offline-fixture", fallback_reason: null,
      language_validation_passed: true, language_violations: [],
      surface_validation_passed: true, surface_violations: [], surface_validation_status: "accepted"
    }
  };
  assert.equal(evaluatePublication(clean).publishable, true, "one deliberate line can be a complete work");
  assert.equal(evaluatePublication({ ...clean, poem_text: " " }).publishable, false);
  assert.equal(evaluatePublication({ ...clean, generation: { ...clean.generation, provider: "mock" } }).publishable, false);
  assert.equal(evaluatePublication({ ...clean, generation: { provider: "openai", model: null, fallback_reason: null } }).publishable, false);
  assert.equal(evaluatePublication({ ...clean, generation: { ...clean.generation, language_validation_passed: false } }).publishable, false);

  const repeated: DailyPoem = {
    ...clean, generation: { ...clean.generation, surface_validation_passed: false, surface_validation_status: "accepted_with_warning",
      surface_violations: [{ kind: "repeated_surface", severity: "severe", matches: ["aynı nesne"] }] }
  };
  assert.equal(evaluatePublication(repeated).status, "accepted_with_warning");
  assert.equal(isVisualEligible(repeated), false, "legacy aesthetic warnings still require explicit review");
  assert.equal(isVisualEligible(repeated, { reviewed: true }), true);
  const acceptedWarning = withPublicationDecision(repeated);
  assert.equal(isVisualEligible(acceptedWarning), true, "new publication and image repair share a decision");
  for (const kind of ["raw_source_unsafe", "genetic_copy", "self_explanation"] as const) {
    const unsafe: DailyPoem = { ...acceptedWarning, generation: { ...acceptedWarning.generation,
      surface_violations: [{ kind, severity: "warning", matches: ["private match"] }] } };
    assert.equal(evaluatePublication(unsafe).status, "provisional");
    assert.equal(isVisualEligible(unsafe, { reviewed: true }), false, "review cannot override a hard safety guard");
  }

  for (const term of ["evde", "evden", "evimizden", "evlerindeki"]) assert.equal(matchesSurfaceNoun(term, "ev"), true, term);
  for (const term of ["evren", "evet", "evlilik", "evrim"]) assert.equal(matchesSurfaceNoun(term, "ev"), false, term);
  assert.equal(matchesSurfaceNoun("masal", "masa"), false);
  assert.equal(matchesSurfaceNoun("odak", "oda"), false);
  assert.equal(matchesSurfaceNoun("rotasyon", "rota"), false);
  assert.equal(matchesSurfaceNoun("sokağında", "sokak"), true);
  const memorySelection = { mode: "poem" as const, selected_trace_ids: [], direct_trace_ids: [], indirect_trace_ids: [], suppressed_trace_ids: [], prompt_fragments: [], memory_prompt_fragments: [] };
  const repetition = { ...originalPoem.repetition_pressure!, repeated_images: [], repeated_locations: [], repeated_words: [], repeated_pairs: [], soft_avoid: [] };
  const packetInput = { mode: "poem" as const, date: "2026-12-05", mood: originalPoem.mood, sources: originalPoem.sources,
    daily_life: dailyLife, walk_state: originalPoem.walk_state, memory_selection: memorySelection, repetition_pressure: repetition };
  assert.deepEqual(filterGenerationSurfaceTerms(["evren", "evet", "evlilik", "evimizden", "masal", "odak"], packetInput),
    ["evren", "evet", "evlilik", "masal", "odak"]);

  const geneticLine = "Bakır düğmeler cebimde sessizce çoğalıyor";
  assert.ok(geneticCopyMatches("Bakır düğmeler cebimde\nsessizce çoğalıyor", [geneticLine]).length);
  assert.equal(geneticCopyMatches("Bakır bir bekleyiş yönünü değiştiriyor", [geneticLine]).length, 0);
  const guardContext = { date: "2026-12-05", world, recentPoems: [], traces: [], sources: [], geneticLines: [geneticLine] };
  const copied = await analyzeGeneratedPoemSurface({ title: "Yarım Yanıt", poem_text: geneticLine }, guardContext);
  assert.ok(copied.surface_violations.some((violation) => violation.kind === "genetic_copy"));
  const unsafeMood = await analyzeGeneratedPoemSurface({ title: "Yarım Yanıt", poem_text: clean.poem_text,
    auxiliary_text: ["https://example.com/private-source"] }, guardContext);
  assert.ok(unsafeMood.surface_violations.some((violation) => violation.kind === "raw_source_unsafe"), "public mood/symbol fields need the same source guard");

  const sourceFixture = structuredClone(originalPoem.sources);
  sourceFixture.date = "2026-12-05";
  sourceFixture.rss!.items = [
    { ...sourceFixture.rss!.items[0], title: "Açıklamaya göre Macron kayıp sesleri sıraya dizdi", keywords: [] },
    { ...sourceFixture.rss!.items[0], title: "Sessizlik bugün şehrin kıyısına taşındı", keywords: [] },
    { ...sourceFixture.rss!.items[0], title: "Müzisyenlerin sessizlik üzerine düşünceleri", keywords: [] }
  ];
  sourceFixture.rss!.sources = [];
  sourceFixture.rss!.dailyMoodSummary.externalKnowledgeFragments = [];
  const sourceGuard = { ...guardContext, sources: [sourceFixture], geneticLines: [] };
  for (const unsafeText of ["Macron ince bir düğümün içinden geçti.", "Kayıp sesleri sıraya dizdi."]) {
    for (const field of ["body", "auxiliary"] as const) {
      const report = await analyzeGeneratedPoemSurface({ title: "Yarım Yanıt",
        poem_text: field === "body" ? unsafeText : clean.poem_text,
        auxiliary_text: field === "auxiliary" ? [unsafeText] : [] }, sourceGuard);
      const violation = report.surface_violations.find((entry) => entry.kind === "raw_source_unsafe");
      assert.ok(violation, `raw source names and clauses need the same guard in ${field}`);
      assert.ok(!violation.matches.join(" ").includes("Macron") && !violation.matches.join(" ").includes("kayıp"),
        "source names and raw clauses must not be echoed into retry constraints");
    }
  }
  const ambiguousCommonWord = await analyzeGeneratedPoemSurface({ title: "Yarım Yanıt", poem_text: "Sessizlik ince bir düğümde kaldı." }, sourceGuard);
  assert.ok(!ambiguousCommonWord.surface_violations.some((entry) => entry.kind === "raw_source_unsafe"),
    "headline capitalization does not turn a common poetic word into a banned entity");

  // Actual headline shapes that previously turned ordinary Turkish words into
  // permanent source-name bans across the historical archive.
  const ambiguousHeadlines = [
    "Herkes İçin Sanat: Anadolu Sergileri",
    "Nobel ödüllerinde cinsiyet ayrımı var mı: 'İstatistiklere göre cevap: Evet'",
    "Gelecek Partisi kapanıyor: 'Derin hayal kırıklığı Davutoğlu'nu fesih kararına götürdü'",
    "Hiroşima'ya atom bombası atılmasının 81. yılı: 'Sanki güneş gözlerimin önünde yere düşmüştü'",
    "Yıllara göre asgari ücret: Geçmiş yıllarda asgari ücret ne kadardı?",
    "Uras Kızıl ile “Şeylerin Fısıltısı” sergisi üzerine",
    "İBB Kültür A.Ş. yöneticisi Erhan Karaal'ın kaçırılması hakkında neler biliniyor?",
    "2026 Dünya Kupası: 48 kadronun tamamı ve takım profilleri",
    "Barış Boyun’un ağabeyi Zafer Boyun cezaevinde öldü",
    "Pera Film: Şimdi Uzaklardasın",
    "CNN ve Politico, Trump'ın Beyaz Saray yasağına karşı dava açacak",
    "İsviçreli turist, kutsal Sessizlik Gününü bozduğu için Bali'de hapse atıldı",
    "Süleymancılar: ‘Kapalı kutu’ olarak tanımlanan cemaat hakkında neler biliniyor?",
    "“Yönetmen Söyleşili Açık Hava Sineması” Hall EV.ankara’da Başlıyor",
    "ALTINDA ZAYIF SEYİR SÜRÜYOR | 31 Temmuz 2026 Cuma Güncel Altın Fiyatları",
    "Perili Köşk’ü Hayaletler “ele geçirirse”",
    "Sendrom, Avignon Tiyatro Festivali’nde",
    "Menderes Belediye Başkanı İlkay Çiçek dahil 13 kişi gözaltına alındı",
    "Ekrem İmamoğlu: 'Birilerinin fon soygununun faillerini koruduğu bir Türkiye'deyiz'",
    "Queer göç deneyimleri: Kimlik, mekân ve direnişin görsel politikaları",
    "Hisar Kısa Film Seçkisi 2026 Belli Oldu",
    "Bilinen En Eski Hamam Terlikleri Hadrianus Duvarı’nda Bulundu",
    "Avrupa'da gençler sokakta: Onları birleştiren ne?",
    "Afrika’dan Çıkan İlk İnsanlardan Birinin Sadece Tek Dişi Vardı",
    "İstanbul dahil 10 şehirde 'Sansüre Hayır, Habere Özgürlük' yürüyüşleri",
    "Marmara Denizi'ndeki gemi çarpışması: 9 kişi gözaltına alındı",
    "Sosyal medya hesabı 4'üncü kez erişime engellenen soL Haber'den yurttaşlara çağrı",
    "Bir Hitit Kabında Sevgi Çiçeği’nin En Eski Tohumları Bulundu",
    "Koca Bir +18 Ekranıyla Açılmıştı Film…",
    "Kuzey İberya’da Demir Çağı Yerleşimleri MÖ 400’de Terk Edilmiş",
    "Tanıklık: 'Dalgınlık gittikçe büyüyor'"
  ];
  const corpusSources = structuredClone(sourceFixture);
  corpusSources.rss!.items.push(...ambiguousHeadlines.map((title) => ({ ...sourceFixture.rss!.items[0], title, keywords: ["sanat", "güncel"] })));
  const ordinaryWords = "sanat dünya derin sanki artık geçmiş canlı fısıltısı kültür evet yolculuk boyun şimdi beyaz sessizlik kapalı iyi ev güncel sergileri sürüyor hayaletler eşiğinde tiyatro çiçek birilerinin kimlik oldu duvarı onları vardı hayır denizi haber çiçeği anlaşması belli".split(" ");
  const corpusGuard = { ...sourceGuard, sources: [corpusSources] };
  const ordinaryReport = await analyzeGeneratedPoemSurface({ title: "Yarım Yanıt", poem_text: "Dalgınlık ince bir düğümde kaldı.",
    auxiliary_text: [...ordinaryWords.map((word) => `${word} ince bir eğime dönüştü.`), "Terk edilmiş bir kıvrım kaldı.", "Koca bir ses büküldü."] }, corpusGuard);
  assert.ok(!ordinaryReport.surface_violations.some((entry) => entry.kind === "raw_source_unsafe"),
    "ordinary Turkish meanings, title-case fragments and quoted sentence starts are not source-name leakage");
  for (const text of ["Macron ince bir düğümde kaldı.", "Zafer Boyun ince bir düğümde kaldı.", "Kayıp sesleri sıraya dizdi.", "https://example.com/source"]) {
    const report = await analyzeGeneratedPoemSurface({ title: "Yarım Yanıt", poem_text: text }, corpusGuard);
    assert.ok(report.surface_violations.some((entry) => entry.kind === "raw_source_unsafe"),
      "ambiguous word handling cannot disable genuine names, full names, raw clauses or URL guards");
  }

  const acceptedFor = (date: string) => withPublicationDecision({ ...clean, date });
  const planned = selectDreamCatchupDates({
    poems: [{ ...clean, date: "2026-12-01" }, acceptedFor("2026-12-02"), acceptedFor("2026-12-03"), acceptedFor("2026-12-04"), acceptedFor("2026-12-05")],
    dreams: [{ ...originalDream, date: "2026-12-02" }], today: "2026-12-04", localMinutes: 8 * 60 + 7
  });
  assert.deepEqual(planned, ["2026-12-03"], "catch-up excludes legacy gaps, completed dreams, future work and today's early slot");
  assert.deepEqual(selectDreamCatchupDates({ poems: [acceptedFor("2026-12-04")], dreams: [], today: "2026-12-04", localMinutes: 10 * 60 + 7 }), ["2026-12-04"]);
  assert.deepEqual(selectDreamCatchupDates({ poems: [acceptedFor("2026-12-01"), acceptedFor("2026-12-02"), acceptedFor("2026-12-03"), acceptedFor("2026-12-04")], dreams: [], today: "2026-12-04", localMinutes: 10 * 60 + 7 }), ["2026-12-02", "2026-12-03", "2026-12-04"], "catch-up covers exactly three calendar dates including today");

  process.env.OPENAI_API_KEY = "offline-fixture";
  const request = { name: "offline", schema: { type: "object" }, input: "fixture", model: "offline", temperature: 0, maxOutputTokens: 100 };
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
  };
  assert.equal((await requestCreativeJson(request)).payload, null);
  assert.equal(calls, 1, "billing failures are not retried");
  calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return new Response(new ReadableStream({ start(controller) { controller.error(new Error("body disconnected")); } }));
    return Response.json({ status: "completed", output_text: JSON.stringify({ ok: true }) });
  };
  assert.deepEqual((await requestCreativeJson(request)).payload, { ok: true });
  assert.equal(calls, 2, "a body failure after HTTP 200 retries safely");
  globalThis.fetch = async () => Response.json({ status: "incomplete", output_text: '{"poem":"truncated"}' });
  assert.equal((await requestCreativeJson(request)).payload, null);

  const context: GenerationContext = { ...packetInput, date: "2026-12-05", age_months: 184, age_display: "15 yaş 4 ay",
    state, world, input_analysis: inputAnalysis, mood_sentence: originalPoem.mood_sentence,
    personality_settings: personality, memory_fragments: [], memory_selection: memorySelection, repetition_pressure: repetition };
  calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ output_text: '{"poem":"broken' });
  };
  const malformed = await generatePoemWithLLM(context);
  assert.equal(malformed.generation.provider, "mock");
  assert.equal(malformed.generation.publication?.status, "provisional");
  assert.equal(calls, 1, "malformed text does not trigger a title or episodic-memory call");
  assert.equal(malformed.analysis.episode, undefined);

  await writeTextFile("poems_input/fixture.txt", geneticLine + "\n");
  let poemCalls = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.text.format.name === "ucu_beden_daily_poem") {
      poemCalls += 1;
      return Response.json({ output_text: JSON.stringify({ poem: geneticLine, mood_sentence: "Bugünkü hali: Biraz kararsız." }) });
    }
    assert.equal(body.text.format.name, "ucu_beden_poem_title", "unsafe work must not reach episode extraction");
    return Response.json({ output_text: JSON.stringify({ title: "Ertelenmiş Yanıt" }) });
  };
  const rejected = await generatePoemWithLLM(context);
  assert.equal(poemCalls, 3, "copying is retried, never accepted after retry exhaustion");
  assert.equal(rejected.generation.publication?.status, "provisional");
  assert.ok(rejected.generation.publication?.reasons.includes("genetic_copy"));
  assert.equal(rejected.analysis.episode, undefined);

  for (const leakedText of ["Macron ince bir düğümün içinden geçti.", "Kayıp sesleri sıraya dizdi."]) {
    let attempts = 0;
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.text.format.name === "ucu_beden_daily_poem") {
        attempts += 1;
        if (attempts > 1) assert.ok(!body.input.includes(leakedText), "retry instructions must not repeat the unsafe candidate");
        return Response.json({ output_text: JSON.stringify({ poem: leakedText, mood_sentence: "Bugünkü hali: Biraz kararsız." }) });
      }
      assert.equal(body.text.format.name, "ucu_beden_poem_title", "source leakage must not reach episode extraction");
      return Response.json({ output_text: JSON.stringify({ title: "Ertelenmiş Yanıt" }) });
    };
    const leaked = await generatePoemWithLLM({ ...context, sources: sourceFixture });
    assert.equal(attempts, 3);
    assert.equal(leaked.generation.publication?.status, "provisional");
    assert.ok(leaked.generation.publication?.reasons.includes("raw_source_unsafe"));
    assert.equal(leaked.analysis.episode, undefined);
  }

  const dreamParams = { date: context.date, poem: clean, dailyLife, state, repetition,
    memorySelection: { ...memorySelection, mode: "dream" as const }, personalitySettings: personality, inputAnalysis };
  for (const englishField of ["symbols", "memory_mutations"] as const) {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      return Response.json({ output_text: JSON.stringify({ title: "Çeper", dream_text: "İnce bir uğultu düğümün çevresinde küçüldü.",
        symbols: englishField === "symbols" ? ["broken memory", "silent shadow"] : ["ince düğüm"],
        mood_after: "İçimde küçük bir kıvrım kaldı.",
        memory_mutations: englishField === "memory_mutations" ? ["the voice changed"] : ["Kıvrım dar bir uğultuya dönüştü."] }) });
    };
    const englishAuxiliaryDream = await generateDream(dreamParams);
    assert.equal(attempts, 3, `${englishField} receives the same bounded Turkish retry as the dream body`);
    assert.equal(englishAuxiliaryDream.generation.provider, "mock");
    assert.equal(englishAuxiliaryDream.generation.language_retry_count, 2);
    assert.equal(englishAuxiliaryDream.generation.publication?.status, "provisional");
  }

  globalThis.fetch = async () => Response.json({ output_text: JSON.stringify({ title: "Eksik", dream_text: " ", symbols: [], mood_after: "", memory_mutations: [] }) });
  const malformedDream = await generateDream(dreamParams);
  assert.equal(malformedDream.generation.publication?.status, "provisional");
  assert.equal(malformedDream.generation.provider, "mock");
  console.log("Publication, genetic/source guards, Turkish boundaries, text transport and dream catch-up checks passed.");
} finally {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey;
  process.chdir(repo);
  await fs.rm(dir, { recursive: true, force: true });
}
