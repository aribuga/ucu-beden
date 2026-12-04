import { buildCompactPoemPrompt, buildOrganicFallbackTitle, selectCompactPoemMemory } from "./compactCreativePrompt";
import {
  buildGenerationContextPacket,
  filterGenerationSurfaceTerms,
  formatLivedContextPacket,
  formatSurfacePolicyPacket,
  formatTitlePolicyPacket,
  generationFallbackTerms,
  type GenerationContextPacketInput
} from "./generationContextPacket";
import { listGeneratedPoems, listMemoryTraces, listSources } from "./fileStorage";
import { tokenize, topWords } from "./inputPoems";
import { buildImageMutations, extractImages } from "./memoryEngine";
import { formatMoodSentence } from "./moodSentence";
import { analyzeGeneratedPoemLanguage, formatLanguagePolicy, formatLanguageRetryConstraints, languageMetadata } from "./languageValidator";
import { seededMany } from "./random";
import { requestCreativeJson } from "./textProvider";
import { withPublicationDecision } from "./publicationPolicy";
import { readGeneticLines } from "./geneticSafety";
import { extractEpisodicMemory } from "./episodicMemory";
import {
  analyzeGeneratedPoemSurface,
  formatStrictSurfaceRetryConstraints,
  stripGeneratedSignature,
  surfaceMetadata
} from "./surfaceValidator";
import type { DailyPoem, GenerationContext, LanguageValidationReport, MemorySelection, Mood, PersonalitySettings, PoemAnalysis, RepetitionPressure, SurfaceValidationReport, TitleGenerationSource } from "./types";
import { buildUcuBedenVoicePrompt } from "./ucuBedenVoicePrompt";

type OpenAIPoemResult = { poem: string | null; moodSentence: string | null; model: string | null; error: string | null };
type OpenAITitleResult = { title: string | null; model: string | null; error: string | null };

export type GenerateTitleForPoemWithLLMInput = {
  poemText: string;
  moodSentence: string;
  date: string;
  mood: Mood;
  recentTitles: string[];
  repetition_pressure: RepetitionPressure;
  memory_selection: MemorySelection;
};

const turkishMoodLabels: Record<string, string> = {
  melancholy: "melankoli",
  anger: "öfke",
  tenderness: "şefkat",
  fatigue: "yorgunluk",
  absurdity: "absürtlük",
  clarity: "açıklık",
  desire: "arzu",
  hope: "umut"
};

function packetInput(context: GenerationContext): GenerationContextPacketInput {
  return {
    mode: "poem",
    date: context.date,
    mood: context.mood,
    sources: context.sources,
    source_digest: context.source_digest,
    daily_life: context.daily_life,
    walk_state: context.walk_state,
    memory_selection: context.memory_selection,
    repetition_pressure: context.repetition_pressure,
    state: context.state,
    genetic_style_note: context.input_analysis.global.style_notes
  };
}

function buildHiddenVoicePrompt(settings: PersonalitySettings): string {
  const traits = settings.hidden_voice_traits;
  const balance = settings.tone_balance;
  return [
    "Gizli ses dengesi:",
    `kuru sarkazm: ${traits.dry_sarcasm}`,
    `absürtlük: ${traits.absurd_domestic_humor}`,
    `ince pasif agresyon: ${traits.gentle_passive_aggression}`,
    `duygusal sızıntı: ${traits.sentimental_leak}`,
    `ton dengesi: absürt ${balance.absurd_domestic}, kuru ${balance.dry_sarcasm}, şefkatli ${balance.sentimental_leak}`,
    "Kuru dikkati varsayılan nesne imgeleriyle değil, ritim ve ilişkilerle çalıştır.",
    "Bu ayarları açıklama."
  ].join("\n");
}

export function buildPoemPromptSections(context: GenerationContext, retryReport?: SurfaceValidationReport, languageRetryReport?: LanguageValidationReport) {
  const voice = buildUcuBedenVoicePrompt({ mode: "poem" });
  const packet = buildGenerationContextPacket(packetInput(context));
  return {
    language_policy: formatLanguagePolicy(),
    voice_persona: `${voice.prompt}\n\n${buildHiddenVoicePrompt(context.personality_settings)}`,
    strict_surface_policy: formatSurfacePolicyPacket(packet),
    digested_generation_context: formatLivedContextPacket(packet),
    allowed_memory_traces: packet.memory_trace_packet.fragments.length > 0
      ? packet.memory_trace_packet.fragments.map((fragment) => `- ${fragment}`).join("\n")
      : "- seçilmiş hafıza izi yok",
    source_influence_packet: packet.source_influence_packet.map((fragment) => `- ${fragment}`).join("\n"),
    title_policy_packet: formatTitlePolicyPacket(packet),
    strict_surface_retry: retryReport ? formatStrictSurfaceRetryConstraints(retryReport, "poem") : null,
    language_retry: languageRetryReport?.severe ? formatLanguageRetryConstraints(languageRetryReport) : null,
    openai_compact_prompt: buildCompactPoemPrompt(context, { surface: retryReport, language: languageRetryReport }),
    prompt_comparison_note: "Yukarıdaki teknik bölümler debug içindir; OpenAI şiir çağrısına yalnızca openai_compact_prompt gönderilir.",
    output_format: [
      formatLanguagePolicy(),
      "Bir Türkçe şiir ve kısa bir günlük ruh hali cümlesi yaz.",
      "Dış etki ritmi, dikkati, kelime öğrenmeyi, kavramsal kaymayı veya çağrışım alanını değiştirebilir; onu raporlama veya özetleme.",
      "İzin verilen hafıza izlerinden en az birini dolaylı çağır; hafıza verilerini listeleme.",
      'Ruh hali cümlesi "Bugünkü hali:" ile başlamalı.',
      "Yalnızca JSON döndür:",
      '{"poem":"...","mood_sentence":"..."}'
    ].join("\n")
  };
}

export function buildPoemPrompt(context: GenerationContext, retryReport?: SurfaceValidationReport, languageRetryReport?: LanguageValidationReport): string {
  return buildCompactPoemPrompt(context, { surface: retryReport, language: languageRetryReport });
}

function cleanSingleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/^["'“”]+|["'“”]+$/g, "");
}

function normalizedForComparison(value: string): string {
  return cleanSingleLine(value).toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const forbiddenTitlePatterns = [/(ile|ve).+arasında/iu, /arasında/iu];

function forbiddenTitlePattern(value: string): boolean {
  return forbiddenTitlePatterns.some((pattern) => pattern.test(value));
}

function validLlmTitle(value: string | null, poemText: string, context: GenerationContext): string | null {
  if (!value) return null;
  const title = cleanSingleLine(value);
  const firstLine = poemText.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
  const titleTerms = tokenize(title);
  const surfaceSafe = filterGenerationSurfaceTerms(titleTerms, packetInput(context)).length === titleTerms.length;
  return title.length < 2 ||
    title.length > 100 ||
    forbiddenTitlePattern(title) ||
    normalizedForComparison(title) === normalizedForComparison(firstLine) ||
    !surfaceSafe
    ? null
    : title;
}

function validMoodSentence(value: string | null): string | null {
  if (!value) return null;
  const sentence = cleanSingleLine(value);
  return sentence.length >= 4 && sentence.length <= 280 ? formatMoodSentence(sentence) : null;
}

function buildFallbackMoodSentence(context: GenerationContext): string {
  const packet = buildGenerationContextPacket(packetInput(context));
  return formatMoodSentence(`${packet.persona_safe_lived_context.lived_context_effect}; ${packet.persona_safe_lived_context.body_attention_effect}.`);
}

function uniqueMoodSentence(context: GenerationContext, candidate: string | null): string {
  const previous = new Set(context.state.mood_history.map((entry) => normalizedForComparison(entry.sentence)));
  if (candidate && !previous.has(normalizedForComparison(candidate))) return candidate;
  return buildFallbackMoodSentence(context);
}

function dominantMoodWords(mood: Mood, limit = 3): string[] {
  return (Object.entries(mood) as Array<[keyof Mood, number]>)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key]) => turkishMoodLabels[key] ?? key);
}

function firstPoemLine(poemText: string): string {
  return poemText.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
}

function shortMemoryTitleTraces(selection: MemorySelection): string[] {
  return selection.memory_prompt_fragments
    .map(cleanSingleLine)
    .filter((fragment) => fragment.length > 0)
    .map((fragment) => fragment.split(/\s+/).slice(0, 9).join(" "))
    .slice(0, 4);
}

function titleRejectedByPattern(title: string, poemText: string): string | null {
  if (title.length < 2 || title.length > 100) return "başlık uzunluğu uygun değil";
  if (forbiddenTitlePattern(title)) return "başlık yasaklı 'arasında' kalıbını kullanıyor";
  if (normalizedForComparison(title) === normalizedForComparison(firstPoemLine(poemText))) {
    return "başlık şiirin ilk dizesini tekrar ediyor";
  }
  return null;
}

function buildTitlePrompt(params: GenerateTitleForPoemWithLLMInput, rejectedTitles: string[]): string {
  const recentTitles = params.recentTitles.slice(-20).map((title) => `- ${title}`);
  const memoryTraces = shortMemoryTitleTraces(params.memory_selection).map((trace) => `- ${trace}`);
  const repeatedShapes = params.repetition_pressure.repeated_title_shapes.slice(0, 6).map((shape) => `- ${shape}`);
  return [
    "Aşağıdaki şiire, şiiri açıklamayan kısa bir Türkçe başlık ver.",
    "Başlık şiirin içinden sonradan bulunmuş gibi dursun.",
    "İnsan gibi adlandır; özetleme, sloganlaştırma, fazla şiirselleştirme.",
    "",
    "Yasaklar",
    '- "X ile Y arasında" kullanma.',
    '- "arasında" kelimesini kullanma.',
    "- Son 20 başlığın sözdizimini tekrar etme.",
    "- Şiirin ilk dizesini başlık yapma.",
    "- Başlık nesne listesi gibi durmasın.",
    "- Aşırı düzgün edebi başlık kurma.",
    "",
    `Tarih: ${params.date}`,
    `Ruh hali: ${dominantMoodWords(params.mood).join(", ")}`,
    `Ruh hali cümlesi: ${params.moodSentence}`,
    "",
    "Son 20 başlık",
    ...(recentTitles.length > 0 ? recentTitles : ["- yok"]),
    "",
    "Tekrar eden başlık biçimleri",
    ...(repeatedShapes.length > 0 ? repeatedShapes : ["- belirgin tekrar yok"]),
    "",
    "Kısa güvenli hafıza izleri",
    ...(memoryTraces.length > 0 ? memoryTraces : ["- belirgin iz yok"]),
    "",
    ...(rejectedTitles.length > 0
      ? ["Önceki başlık adayları reddedildi; aynı biçimi tekrar etme.", ...rejectedTitles.map((title) => `- ${title}`), ""]
      : []),
    "Şiir",
    params.poemText,
    "",
    'Yalnızca JSON döndür: {"title":"..."}'
  ].join("\n");
}

async function tryOpenAIPoem(context: GenerationContext, retryReport?: SurfaceValidationReport, languageRetryReport?: LanguageValidationReport): Promise<OpenAIPoemResult> {
  const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";
  const result = await requestCreativeJson({
    model,
    input: buildCompactPoemPrompt(context, { surface: retryReport, language: languageRetryReport }),
    temperature: 0.85,
    maxOutputTokens: 700,
    name: "ucu_beden_daily_poem",
    schema: {
      type: "object",
      properties: { poem: { type: "string" }, mood_sentence: { type: "string" } },
      required: ["poem", "mood_sentence"],
      additionalProperties: false
    }
  });
  const valid = typeof result.payload?.poem === "string" && result.payload.poem.trim() &&
    typeof result.payload.mood_sentence === "string";
  return {
    poem: valid ? (result.payload!.poem as string).trim() : null,
    moodSentence: valid ? result.payload!.mood_sentence as string : null,
    model,
    error: valid ? null : result.error ?? "OpenAI poem payload failed its schema"
  };
}

export async function generateTitleForPoemWithLLM(params: GenerateTitleForPoemWithLLMInput): Promise<OpenAITitleResult> {
  const model = process.env.OPENAI_TITLE_MODEL || process.env.OPENAI_MODEL || "gpt-4.1-mini";
  let lastError = "OpenAI title request failed";
  const rejectedTitles: string[] = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await requestCreativeJson({
      model,
      input: buildTitlePrompt(params, rejectedTitles),
      temperature: 0.9,
      maxOutputTokens: 80,
      name: "ucu_beden_poem_title",
      schema: {
        type: "object", properties: { title: { type: "string" } },
        required: ["title"], additionalProperties: false
      }
    });
    if (!result.payload) return { title: null, model, error: result.error };
    const title = typeof result.payload.title === "string" ? cleanSingleLine(result.payload.title) : null;
    const rejectionReason = title ? titleRejectedByPattern(title, params.poemText) : "invalid title payload";
    if (!title || rejectionReason) {
      if (title) rejectedTitles.push(title + " (" + rejectionReason + ")");
      lastError = rejectionReason ?? "invalid title payload";
      continue;
    }
    return { title, model, error: null };
  }
  return { title: null, model, error: lastError };
}

function mockPoem(context: GenerationContext): string {
  const input = packetInput(context);
  const packet = buildGenerationContextPacket(input);
  const moods = Object.entries(context.mood).sort((a, b) => b[1] - a[1]).map(([key]) => turkishMoodLabels[key] ?? key);
  const pool = generationFallbackTerms(input, 12);
  const selected = seededMany(pool.length > 0 ? pool : moods, `${context.date}:poem-fallback`, 5);
  return [
    `${selected[0] ?? moods[0]} bugünün ritmini değiştirdi`,
    `${selected[1] ?? moods[1]} dikkat alanında kısa süre kaldı`,
    `${packet.persona_safe_lived_context.walk_pressure_effect}`,
    `${selected[2] ?? moods[2]} doğrudan görünmeden basıncı değiştirdi`,
    `hafıza ${selected[3] ?? moods[0]} ile eksik bir bağ kurdu`,
    `${packet.persona_safe_lived_context.outside_openness}`
  ].join("\n");
}

export function analyzeGeneratedPoem(text: string, context: GenerationContext): PoemAnalysis {
  const words = tokenize(text);
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  const recurringWords = Array.from(counts.entries()).filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([word]) => word);
  const images = Array.from(new Set(extractImages(text))).slice(0, 12);
  return {
    word_count: words.length,
    dominant_words: topWords(words, 14),
    recurring_words: recurringWords,
    new_images: images,
    image_mutations: buildImageMutations(images, context.date),
    mood_sentence: context.mood_sentence
  };
}

function fallbackTitleFor(text: string, context: GenerationContext, strict = false): string {
  return buildOrganicFallbackTitle(packetInput(context), text, `${context.date}:poem-title:${strict ? "strict" : "default"}`);
}

export async function generatePoemWithLLM(context: GenerationContext): Promise<DailyPoem> {
  const memorySelection = selectCompactPoemMemory(context, await listMemoryTraces());
  context = { ...context, memory_selection: memorySelection, memory_fragments: memorySelection.memory_prompt_fragments };
  const geneticLines = await readGeneticLines();
  const validationSources = [...(await listSources()).filter((source) => source.date < context.date), context.sources];
  const surfaceContext = { mode: "poem" as const, date: context.date, world: context.world, repetition: context.repetition_pressure, geneticLines, sources: validationSources };
  let llmResult = await tryOpenAIPoem(context);
  let openAIText = llmResult.poem?.trim();
  let retryCount = 0;
  let languageRetryCount = 0;
  let candidateReport: SurfaceValidationReport | null = null;
  let candidateLanguageReport: LanguageValidationReport | null = null;
  while (openAIText) {
    const candidatePoemText = stripGeneratedSignature(openAIText);
    candidateReport = await analyzeGeneratedPoemSurface(
      { title: "", poem_text: candidatePoemText, auxiliary_text: [llmResult.moodSentence ?? ""] },
      surfaceContext
    );
    candidateLanguageReport = analyzeGeneratedPoemLanguage({
      title: "",
      poem_text: candidatePoemText,
      mood_sentence: llmResult.moodSentence ?? ""
    });
    if ((!candidateReport.severe && !candidateLanguageReport.severe) || retryCount >= 2) break;
    retryCount += 1;
    if (candidateLanguageReport.severe) languageRetryCount += 1;
    llmResult = await tryOpenAIPoem(
      context,
      candidateReport.severe ? candidateReport : undefined,
      candidateLanguageReport.severe ? candidateLanguageReport : undefined
    );
    openAIText = llmResult.poem?.trim();
  }
  if (openAIText && candidateLanguageReport?.severe) {
    llmResult = { ...llmResult, poem: null, error: "OpenAI output was rejected because it was not Turkish" };
    openAIText = undefined;
  }
  const poemText = stripGeneratedSignature(openAIText || mockPoem(context));
  const moodSentence = uniqueMoodSentence(context, openAIText ? validMoodSentence(llmResult.moodSentence) : null);
  const recentTitles = (await listGeneratedPoems())
    .filter((poem) => poem.date < context.date)
    .slice(-20)
    .map((poem) => poem.title);
  const titleResult = openAIText ? await generateTitleForPoemWithLLM({
    poemText,
    moodSentence,
    date: context.date,
    mood: context.mood,
    recentTitles,
    repetition_pressure: context.repetition_pressure,
    memory_selection: context.memory_selection
  }) : { title: null, model: llmResult.model, error: llmResult.error };
  const llmTitle = validLlmTitle(titleResult.title, poemText, context);
  const titleGeneration: TitleGenerationSource = llmTitle ? "llm_after_poem" : "fallback_dominant_words";
  const title = llmTitle ?? fallbackTitleFor(poemText, context);
  const packet = buildGenerationContextPacket(packetInput(context));
  const surfaceReport = await analyzeGeneratedPoemSurface(
    { title, poem_text: poemText, auxiliary_text: [moodSentence] },
    surfaceContext
  );
  const languageReport = analyzeGeneratedPoemLanguage({ title, poem_text: poemText, mood_sentence: moodSentence });
  const poem: DailyPoem = withPublicationDecision({
    date: context.date,
    title,
    title_generation: titleGeneration,
    generated_at: new Date().toISOString(),
    age_months: context.age_months,
    age_display: context.age_display,
    poem_text: poemText,
    mood: context.mood,
    mood_sentence: moodSentence,
    mood_metadata: context.mood_metadata,
    daily_life: context.daily_life,
    walk_state: context.walk_state,
    sources: context.sources,
    memory_fragments: context.memory_fragments,
    memory_selection: context.memory_selection,
    influences: [
      ...packet.source_influence_packet,
      packet.persona_safe_lived_context.lived_context_effect
    ],
    generation: {
      provider: openAIText ? "openai" : "mock",
      model: llmResult.model,
      fallback_reason: openAIText ? null : llmResult.error,
      ...surfaceMetadata(surfaceReport, retryCount),
      ...languageMetadata(languageReport, languageRetryCount)
    },
    analysis: { ...analyzeGeneratedPoem(poemText, context), mood_sentence: moodSentence },
    repetition_pressure: context.repetition_pressure
  });
  if (poem.generation.publication?.publishable) {
    const episode = await extractEpisodicMemory({ date: poem.date, poemText: poem.poem_text, sources: [context.sources], geneticLines });
    const images = episode.images.map((image) => image.text);
    poem.analysis = {
      ...poem.analysis,
      episode,
      new_images: images,
      image_mutations: buildImageMutations(images, context.date)
    };
  }
  return poem;
}
