import {
  buildGenerationContextPacket,
  filterGenerationSurfaceTerms,
  formatLivedContextPacket,
  formatSurfacePolicyPacket,
  formatTitlePolicyPacket,
  generationFallbackTerms,
  type GenerationContextPacketInput
} from "./generationContextPacket";
import { buildCompactDreamPrompt, buildOrganicFallbackTitle, selectCompactDreamMemory, type CompactDreamPromptParams } from "./compactCreativePrompt";
import { listMemoryTraces, listSources, readInputAnalysis, readPersonalitySettings } from "./fileStorage";
import { tokenize } from "./inputPoems";
import { analyzeGeneratedDreamLanguage, formatLanguagePolicy, formatLanguageRetryConstraints, languageMetadata } from "./languageValidator";
import { seededMany } from "./random";
import { requestCreativeJson } from "./textProvider";
import { withPublicationDecision } from "./publicationPolicy";
import { readGeneticLines } from "./geneticSafety";
import {
  analyzeGeneratedDreamSurface,
  formatStrictSurfaceRetryConstraints,
  surfaceMetadata
} from "./surfaceValidator";
import type { DreamRecord, LanguageValidationReport, SurfaceValidationReport } from "./types";
import { buildUcuBedenVoicePrompt } from "./ucuBedenVoicePrompt";

type DreamParams = CompactDreamPromptParams;

type DreamPayload = { title?: unknown; dream_text?: unknown; symbols?: unknown; mood_after?: unknown; memory_mutations?: unknown };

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

function packetInput(params: DreamParams): GenerationContextPacketInput {
  return {
    mode: "dream",
    date: params.date,
    mood: params.poem.mood,
    sources: params.poem.sources,
    source_digest: params.sourceDigest,
    daily_life: params.dailyLife,
    walk_state: params.poem.walk_state,
    memory_selection: params.memorySelection,
    repetition_pressure: params.repetition,
    state: params.state,
    poem: params.poem
  };
}

export function buildDreamPromptSections(params: DreamParams, retryReport?: SurfaceValidationReport, languageRetryReport?: LanguageValidationReport) {
  const voice = buildUcuBedenVoicePrompt({ mode: "dream" });
  const packet = buildGenerationContextPacket(packetInput(params));
  return {
    language_policy: formatLanguagePolicy(),
    voice_persona: voice.prompt,
    strict_surface_policy: [
      formatSurfacePolicyPacket(packet),
      "Kaynak şiir yalnızca kalıntı olarak temsil edilir. Onu yeniden kurma veya yüzey terimlerini doğrudan kullanma."
    ].join("\n"),
    digested_generation_context: formatLivedContextPacket(packet),
    allowed_memory_traces: packet.memory_trace_packet.fragments.length > 0
      ? packet.memory_trace_packet.fragments.map((fragment) => `- ${fragment}`).join("\n")
      : "- seçilmiş hafıza izi yok",
    source_influence_packet: packet.source_influence_packet.map((fragment) => `- ${fragment}`).join("\n"),
    title_policy_packet: formatTitlePolicyPacket(packet),
    strict_surface_retry: retryReport ? formatStrictSurfaceRetryConstraints(retryReport, "dream") : null,
    language_retry: languageRetryReport?.severe ? formatLanguageRetryConstraints(languageRetryReport) : null,
    openai_compact_prompt: buildCompactDreamPrompt(params, { surface: retryReport, language: languageRetryReport }),
    prompt_comparison_note: "Yukarıdaki teknik bölümler debug içindir; OpenAI rüya çağrısına yalnızca openai_compact_prompt gönderilir.",
    output_format: [
      formatLanguagePolicy(),
      "Şiirle duygusal bağı olan ama şiirin ikinci sürümü olmayan kırık ve simgesel bir Türkçe rüya üret.",
      "Bastırılmış izler kopyalanmış yüzeylerle değil, değişmiş çağrışımlarla geri dönsün.",
      "3-7 simge ve 1-4 hafıza mutasyonu oluştur.",
      "Yalnızca JSON döndür:",
      '{"title":"...","dream_text":"...","symbols":["..."],"mood_after":"...","memory_mutations":["..."]}'
    ].join("\n")
  };
}

export function buildDreamPrompt(params: DreamParams, retryReport?: SurfaceValidationReport, languageRetryReport?: LanguageValidationReport): string {
  return buildCompactDreamPrompt(params, { surface: retryReport, language: languageRetryReport });
}

async function tryOpenAIDream(params: DreamParams, retryReport?: SurfaceValidationReport, languageRetryReport?: LanguageValidationReport) {
  const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";
  const result = await requestCreativeJson({
    model,
    input: buildCompactDreamPrompt(params, { surface: retryReport, language: languageRetryReport }),
    temperature: 0.9,
    maxOutputTokens: 600,
    name: "ucu_beden_dream",
    schema: {
      type: "object",
      properties: {
        title: { type: "string" }, dream_text: { type: "string" },
        symbols: { type: "array", items: { type: "string" } }, mood_after: { type: "string" },
        memory_mutations: { type: "array", items: { type: "string" } }
      },
      required: ["title", "dream_text", "symbols", "mood_after", "memory_mutations"],
      additionalProperties: false
    }
  });
  const value = result.payload;
  const valid = value && typeof value.title === "string" && typeof value.dream_text === "string" &&
    value.dream_text.trim() && typeof value.mood_after === "string" &&
    Array.isArray(value.symbols) && value.symbols.every((item) => typeof item === "string") &&
    Array.isArray(value.memory_mutations) && value.memory_mutations.every((item) => typeof item === "string");
  return { payload: valid ? value as DreamPayload : null, model, error: valid ? null : result.error ?? "OpenAI dream payload failed its schema" };
}

function mockDream(params: DreamParams): DreamPayload {
  const input = packetInput(params);
  const packet = buildGenerationContextPacket(input);
  const moodTerms = Object.entries(params.poem.mood).sort((a, b) => b[1] - a[1]).map(([key]) => turkishMoodLabels[key] ?? key);
  const pool = generationFallbackTerms(input, 12);
  const symbols = seededMany(pool.length > 0 ? pool : moodTerms, `${params.poem.date}:mock-dream`, 5);
  return {
    title: symbols.slice(0, 3).join(" ") || moodTerms.slice(0, 2).join(" "),
    dream_text: [
      `${symbols[0] ?? moodTerms[0]} ilişki alanını değiştirdi`,
      `${symbols[1] ?? moodTerms[1]} dolaylı geri döndü`,
      `${packet.persona_safe_lived_context.body_attention_effect}`,
      `${symbols[2] ?? moodTerms[2]} uyanıştan önce bağının bir bölümünü kaybetti`
    ].join("\n"),
    symbols,
    mood_after: packet.persona_safe_lived_context.lived_context_effect,
    memory_mutations: symbols.slice(0, 3).map((symbol) => `${symbol}: rüyada çağrılırken ilişkisi değişti`)
  };
}

function safeDreamTitle(payload: DreamPayload, params: DreamParams, strict = false): string {
  const candidate = typeof payload.title === "string" ? payload.title.trim() : "";
  const candidateTerms = tokenize(candidate);
  if (!strict && candidate && filterGenerationSurfaceTerms(candidateTerms, packetInput(params)).length === candidateTerms.length) return candidate;
  const text = typeof payload.dream_text === "string" ? payload.dream_text : "";
  return buildOrganicFallbackTitle(packetInput(params), text, `${params.date}:dream-title:${strict ? "strict" : "default"}`);
}

export async function generateDream(params: DreamParams): Promise<DreamRecord> {
  const [traces, personalitySettings, inputAnalysis] = await Promise.all([
    listMemoryTraces(),
    params.personalitySettings ? Promise.resolve(params.personalitySettings) : readPersonalitySettings(),
    params.inputAnalysis ? Promise.resolve(params.inputAnalysis) : readInputAnalysis()
  ]);
  params = { ...params, personalitySettings, inputAnalysis, memorySelection: selectCompactDreamMemory(params, traces) };
  const geneticLines = await readGeneticLines();
  const validationSources = [...(await listSources()).filter((source) => source.date < params.date), params.poem.sources];
  const surfaceContext = { mode: "dream" as const, date: params.date, repetition: params.repetition, sourcePoem: params.poem, geneticLines, sources: validationSources };
  let llm = await tryOpenAIDream(params);
  let candidatePayload = llm.payload && typeof llm.payload.dream_text === "string" ? llm.payload : null;
  let retryCount = 0;
  let languageRetryCount = 0;
  let candidateReport: SurfaceValidationReport | null = null;
  let candidateLanguageReport: LanguageValidationReport | null = null;
  while (candidatePayload) {
    const candidateTitle = typeof candidatePayload.title === "string" ? candidatePayload.title : safeDreamTitle(candidatePayload, params);
    candidateReport = await analyzeGeneratedDreamSurface(
      {
        title: candidateTitle,
        dream_text: candidatePayload.dream_text as string,
        auxiliary_text: [candidatePayload.mood_after, ...((candidatePayload.symbols as string[]) ?? []), ...((candidatePayload.memory_mutations as string[]) ?? [])].filter((text): text is string => typeof text === "string")
      },
      surfaceContext
    );
    candidateLanguageReport = analyzeGeneratedDreamLanguage({
      title: candidateTitle,
      dream_text: candidatePayload.dream_text as string,
      mood_after: typeof candidatePayload.mood_after === "string" ? candidatePayload.mood_after : "",
      symbols: candidatePayload.symbols as string[],
      memory_mutations: candidatePayload.memory_mutations as string[]
    });
    if ((!candidateReport.severe && !candidateLanguageReport.severe) || retryCount >= 2) break;
    retryCount += 1;
    if (candidateLanguageReport.severe) languageRetryCount += 1;
    llm = await tryOpenAIDream(
      params,
      candidateReport.severe ? candidateReport : undefined,
      candidateLanguageReport.severe ? candidateLanguageReport : undefined
    );
    candidatePayload = llm.payload && typeof llm.payload.dream_text === "string" ? llm.payload : null;
  }
  if (candidatePayload && candidateLanguageReport?.severe) {
    llm = { ...llm, payload: null, error: "OpenAI output was rejected because it was not Turkish" };
    candidatePayload = null;
  }
  const payload = candidatePayload ?? mockDream(params);
  const fromLlm = payload === llm.payload;
  const symbols = Array.isArray(payload.symbols) ? payload.symbols.filter((value): value is string => typeof value === "string").slice(0, 8) : [];
  const mutations = Array.isArray(payload.memory_mutations) ? payload.memory_mutations.filter((value): value is string => typeof value === "string").slice(0, 6) : [];
  const title = safeDreamTitle(payload, params, candidateReport?.title_violation ?? false);
  const dreamText = typeof payload.dream_text === "string" ? payload.dream_text.trim() : "";
  const surfaceReport = await analyzeGeneratedDreamSurface(
    { title, dream_text: dreamText, auxiliary_text: [typeof payload.mood_after === "string" ? payload.mood_after : "", ...symbols, ...mutations] },
    surfaceContext
  );
  const moodAfter = typeof payload.mood_after === "string" ? payload.mood_after.trim() : "";
  const languageReport = analyzeGeneratedDreamLanguage({ title, dream_text: dreamText, mood_after: moodAfter, symbols, memory_mutations: mutations });
  return withPublicationDecision({
    date: params.date,
    source_date: params.poem.date,
    generated_at: new Date().toISOString(),
    title,
    dream_text: dreamText,
    symbols,
    mood_after: moodAfter,
    visual_prompt: "",
    image_path: null,
    memory_mutations: mutations,
    memory_selection: params.memorySelection,
    generation: {
      provider: fromLlm ? "openai" : "mock",
      model: llm.model,
      fallback_reason: fromLlm ? null : llm.error,
      ...surfaceMetadata(surfaceReport, retryCount),
      ...languageMetadata(languageReport, languageRetryCount)
    }
  });
}
