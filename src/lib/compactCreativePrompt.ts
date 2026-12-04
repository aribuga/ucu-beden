import { filterGenerationSurfaceTerms, generationFallbackTerms, type GenerationContextPacketInput } from "./generationContextPacket";
import { tokenize, topWords } from "./inputPoems";
import { analyzeGeneratedLanguage } from "./languageValidator";
import { seededMany } from "./random";
import { sourceInfluencePacketsForBundle } from "./sourceInfluence";
import { isBlockingSurfaceViolation } from "./publicationPolicy";
import { compactCharacterInstructions, type CharacterEvolutionState } from "./characterEvolution";
import { episodeMatchesSource } from "./episodicMemory";
import type {
  DailyLifeRecord,
  DailyPoem,
  GenerationContext,
  InputPoemsAnalysis,
  LanguageValidationReport,
  MemorySelection,
  MemoryTrace,
  Mood,
  PersonalitySettings,
  RepetitionPressure,
  SourceDigestRecord,
  SurfaceValidationReport,
  UcuBedenState
} from "./types";

export type CompactRetryHint = {
  surface?: SurfaceValidationReport;
  language?: LanguageValidationReport;
};

export type CompactDreamPromptParams = {
  date: string;
  poem: DailyPoem;
  dailyLife: DailyLifeRecord;
  state: UcuBedenState;
  repetition: RepetitionPressure;
  memorySelection: MemorySelection;
  sourceDigest?: SourceDigestRecord | null;
  personalitySettings?: PersonalitySettings;
  inputAnalysis?: InputPoemsAnalysis;
  characterEvolution?: CharacterEvolutionState;
};

const moodLabels: Record<keyof Mood, string> = {
  melancholy: "melankoli",
  anger: "öfke",
  tenderness: "şefkat",
  fatigue: "yorgunluk",
  absurdity: "absürtlük",
  clarity: "açıklık",
  desire: "arzu",
  hope: "umut"
};

const technicalFragment = /\b(category|items|influence|mood|safe_terms|weights|provider|source|http|www)\s*[=:]/iu;

const avoidStopTerms = new Set(
  tokenize(
    [
      "değil hafif arasında içinde dışarıdan içeri geçenler bulunan burada araştırma ekseninde ilişki ilişkisi",
      "bugün bugünkü kalan etki etkisi biraz küçük büyük eski yeni kısa uzun doğrudan dolaylı yönünde yönü tarafına sabah gri çıkış",
      "düşük orta yüksek mevcut yok var şiir rüya hafıza dikkat ritim basınç kavramsal estetik çağrışım",
      "melankoli öfke şefkat yorgunluk absürtlük açıklık arzu umut"
    ].join(" ")
  )
);

const surfaceAvoidHints = new Set(
  tokenize(
    "ev oda salon mutfak koltuk yatak halı masa pencere kapı sokak park apartman kaldırım bank ekran sandalye ayakkabı rota yürüyüş mahalle deniz vapur tasma bardak gövde çekmece eşya market yoğurtçu kalamış osmanağa kadıköy salondaki gri"
  )
);

const sourceCueStopTerms = new Set(
  tokenize(
    [
      "bulunan burada araştırma ekseninde arasında ilişkisi ilişki tarafına yönünde dışarıdan gelen kalan açılan aldıkları elde aracılığıyla aylarında birçok değerli",
      "cümle hareketi dikkat bakışı hafifçe değiştirsin çalışsın kayabilsin arka planda kalsın",
      "safe terms influence category source provider items weights mood"
    ].join(" ")
  )
);

function distinct(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

function qualitative(value: number): "düşük" | "orta" | "yüksek" {
  return value >= 0.67 ? "yüksek" : value >= 0.34 ? "orta" : "düşük";
}

function dominantMood(mood: Mood, limit = 3): string[] {
  return (Object.entries(mood) as Array<[keyof Mood, number]>)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key]) => moodLabels[key]);
}

function truncateWords(value: string, limit: number): string {
  const words = value.replace(/\s+/gu, " ").trim().split(" ").filter(Boolean);
  return words.slice(0, limit).join(" ").replace(/[,:;|/-]+$/u, "").trim();
}

function readableClauses(value: string): string[] {
  if (!value || technicalFragment.test(value) || analyzeGeneratedLanguage(value).severe) return [];
  return value
    .replace(/^Bugünkü hali:\s*/iu, "")
    .split(/[|;]/u)
    .map((clause) => clause.replace(/\s+/gu, " ").trim())
    .filter((clause) => clause.split(" ").length >= 4 && (clause.match(/,/gu)?.length ?? 0) < 3 && !clause.includes("/"))
    .sort((a, b) => b.split(" ").length - a.split(" ").length)
    .map((clause) => truncateWords(clause, 16));
}

function readableClause(value: string): string {
  return readableClauses(value)[0] ?? "";
}

function sentence(value: string): string {
  return /[.!?]$/u.test(value) ? value : `${value}.`;
}

function stripCountSuffix(value: string): string {
  return value.replace(/\s+\(\d+\)$/u, "");
}

function surfaceSafeClause(clause: string, input: GenerationContextPacketInput): boolean {
  const meaningful = distinct(tokenize(clause).filter((term) => term.length > 2 && !analyzeGeneratedLanguage(term).severe));
  return filterGenerationSurfaceTerms(meaningful, input).length === meaningful.length;
}

function finalizedMemoryClauses(fragment: string, input: GenerationContextPacketInput): string[] {
  // Truncation can change the English ratio. Validate the final words that will
  // be rendered, so the prompt cannot silently discard an already-counted ID.
  return readableClauses(fragment).filter((clause) => !analyzeGeneratedLanguage(clause).severe && surfaceSafeClause(clause, input));
}

// Match the fragment emitted by memoryTraceEngine, including its word boundary.
// Validation may deduplicate or remove fragments, so array indices cannot prove
// which trace supplied a fragment.
function tracePromptFragment(trace: MemoryTrace): string {
  const value = trace.transformed_text.replace(/\s+/gu, " ").trim();
  if (value.length <= 240) return value;
  const clipped = value.slice(0, 240);
  const boundary = clipped.lastIndexOf(" ");
  return boundary > 240 * 0.65 ? clipped.slice(0, boundary) : clipped;
}

function compactMemorySelection(
  selection: MemorySelection,
  input: GenerationContextPacketInput,
  limit: number,
  traces: MemoryTrace[]
): MemorySelection {
  const byId = new Map(traces.map((trace) => [trace.id, trace]));
  const allowedFragments = new Set(selection.memory_prompt_fragments);
  type Candidate = { id: string; fragment: string; trace: MemoryTrace };
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  for (const id of distinct(selection.selected_trace_ids)) {
    const trace = byId.get(id);
    if (!trace) continue;
    const original = tracePromptFragment(trace);
    if (!allowedFragments.has(original)) continue;
    const fragment = finalizedMemoryClauses(original, input)[0];
    if (!fragment || seen.has(fragment)) continue;
    candidates.push({ id, fragment, trace });
    seen.add(fragment);
  }
  const retained: Candidate[] = [];
  const direct = new Set(selection.direct_trace_ids);
  const indirect = new Set(selection.indirect_trace_ids);
  const suppressed = new Set(selection.suppressed_trace_ids);
  const external = (candidate: Candidate) => candidate.trace.source === "source" || candidate.trace.kind === "external_pressure";
  const available = (candidate: Candidate) => retained.length < limit && !retained.includes(candidate)
    && (!external(candidate) || retained.filter(external).length < 2);
  const take = (predicate: (candidate: Candidate) => boolean, pool = candidates) => {
    const candidate = pool.find((item) => predicate(item) && available(item));
    if (candidate) retained.push(candidate);
  };
  const oldest = [...candidates].sort((a, b) => a.trace.date.localeCompare(b.trace.date))[0];
  if (selection.mode === "dream") {
    take((item) => suppressed.has(item.id));
    take((item) => item.trace.source === "dream" || indirect.has(item.id));
    if (oldest && !retained.includes(oldest)) take((item) => item === oldest);
  } else {
    take((item) => direct.has(item.id) && !suppressed.has(item.id));
    take((item) => indirect.has(item.id));
    if (oldest && !retained.includes(oldest)) take((item) => item === oldest);
    take((item) => suppressed.has(item.id));
  }
  while (retained.length < limit) {
    const remaining = candidates.filter(available);
    if (remaining.length === 0) break;
    const represented = new Set(retained.map((item) => item.trace.source));
    take(() => true, [...remaining.filter((item) => !represented.has(item.trace.source)), ...remaining]);
  }
  const selectedIds = retained.map((item) => item.id);
  const selectedSet = new Set(selectedIds);
  // Legacy fragments may still guide a first generation, but have no proven
  // trace provenance and must never increment a trace's recall counter.
  const fragments = selection.selected_trace_ids.length === 0
    ? distinct(selection.memory_prompt_fragments.flatMap((fragment) => finalizedMemoryClauses(fragment, input))).slice(0, limit)
    : retained.map((item) => item.fragment);
  return {
    ...selection,
    selected_trace_ids: selectedIds,
    direct_trace_ids: selection.direct_trace_ids.filter((id) => selectedSet.has(id)),
    indirect_trace_ids: selection.indirect_trace_ids.filter((id) => selectedSet.has(id)),
    suppressed_trace_ids: selection.suppressed_trace_ids.filter((id) => selectedSet.has(id)),
    prompt_fragments: fragments,
    memory_prompt_fragments: fragments
  };
}

export function selectCompactPoemMemory(context: GenerationContext, traces: MemoryTrace[]): MemorySelection {
  return compactMemorySelection(context.memory_selection, poemPacketInput(context), 4, traces);
}

export function selectCompactDreamMemory(params: CompactDreamPromptParams, traces: MemoryTrace[]): MemorySelection {
  return compactMemorySelection(params.memorySelection, dreamPacketInput(params), 3, traces);
}

function memoryResidues(selection: MemorySelection, input: GenerationContextPacketInput, limit: number): string[] {
  const suppressed = new Set(selection.suppressed_trace_ids);
  const indirect = new Set(selection.indirect_trace_ids);
  return selection.memory_prompt_fragments.slice(0, limit).flatMap((fragment, index) => {
    const clause = finalizedMemoryClauses(fragment, input)[0];
    if (!clause) return [];
    const id = selection.selected_trace_ids[index];
    const label = suppressed.has(id) ? "Bastırılmış kalıntı" : indirect.has(id) ? "Dolaylı çağrışım" : "Geçmişten kalan etki";
    return [`${label}: ${sentence(clause)}`];
  });
}

function voiceStrength(value: number): string {
  return value <= 0.05 ? "geri çekilsin" : value < 0.34 ? "ince bir iz olsun" : value < 0.67 ? "ölçülü kalsın" : "belirgin ama gömülü kalsın";
}

function compactHiddenVoice(settings?: PersonalitySettings): string[] {
  if (!settings) return [];
  const traits = settings.hidden_voice_traits;
  const balance = settings.tone_balance;
  return [
    `İç ses: kuru yan bakış ${voiceStrength(traits.dry_sarcasm)}; gündelik mantık sapması ${voiceStrength(traits.absurd_domestic_humor)}; ince sitem ${voiceStrength(traits.gentle_passive_aggression)}; panikle bozulan ritim ${voiceStrength(traits.panic_comedy)}; duygusal sızıntı ${voiceStrength(traits.sentimental_leak)}.`,
    `Ton dengesi: absürt gerilim ${qualitative(balance.absurd_domestic)}, kuru bakış ${qualitative(balance.dry_sarcasm)}, şefkatli sızıntı ${qualitative(balance.sentimental_leak)}. Bu özellikleri anlatma; yalnızca ritme, ilişkilere ve söylenmeyene işlet.`
  ];
}

function compactGeneticVoice(analysis?: InputPoemsAnalysis): string[] {
  if (!analysis || analysis.global.poem_count === 0) return [];
  // These are derived style/rhythm summaries only. Never include input poems,
  // repeated phrases, or full lines from the genetic archive.
  const rhythm = truncateWords(analysis.global.rhythm_notes, 24);
  const style = truncateWords(analysis.global.style_notes, 28);
  return [
    rhythm && !analyzeGeneratedLanguage(rhythm).severe ? `Miras kalan ritim: ${sentence(rhythm)}` : "",
    style && !analyzeGeneratedLanguage(style).severe ? `Miras kalan üslup: ${sentence(style)}` : "",
    "Bu miras yalnızca dilin davranışını etkilesin; giriş şiirlerinden tam dize kopyalama."
  ].filter(Boolean);
}

function compactSourceValue(value: string, blocked: Set<string>): string {
  if (!value || technicalFragment.test(value) || analyzeGeneratedLanguage(value).severe) return "";
  const terms = distinct(
    tokenize(value.replace(/\s*[/|]\s*/gu, " "))
      .filter((term) => term.length > 2 && !sourceCueStopTerms.has(term) && !avoidStopTerms.has(term) && !blocked.has(term))
      .filter((term) => !analyzeGeneratedLanguage(term).severe)
  );
  return terms.length >= 2 ? terms.slice(0, 5).join(" ") : "";
}

function sourceEffects(input: GenerationContextPacketInput, limit: number): string[] {
  const digest = input.source_digest?.safety.valid ? input.source_digest.public_poetic_digest : null;
  const blocked = new Set(digest ? [...digest.do_not_surface_terms, ...digest.repeated_abstract_terms].flatMap(tokenize) : []);
  if (digest) {
    const firstUseful = (values: string[]) => values.map((value) => compactSourceValue(value, blocked)).find(Boolean) ?? "";
    const sentenceMove = firstUseful(digest.sentence_moves);
    const attentionShift = firstUseful(digest.attention_shifts);
    const conceptualDrift = firstUseful(digest.conceptual_drifts);
    const aestheticCue = firstUseful(digest.aesthetic_cues);
    const candidates = [
      sentenceMove ? `Cümle ritmi şuradan etkilensin: ${sentenceMove}.` : "",
      attentionShift ? `Dikkat şu yöne hafifçe kayabilsin: ${attentionShift}.` : "",
      conceptualDrift ? `Arka planda şu kavramsal sapma kalsın: ${conceptualDrift}.` : "",
      aestheticCue ? `Görsel ve duygusal ton şuradan beslensin: ${aestheticCue}.` : ""
    ];
    return distinct(candidates.filter((value) => !/\s{2,}/u.test(value))).slice(0, limit);
  }

  return sourceInfluencePacketsForBundle(input.sources)
    .map((packet) => {
      const terms = distinct(packet.safe_terms.flatMap(tokenize).filter((term) => !avoidStopTerms.has(term) && !analyzeGeneratedLanguage(term).severe)).slice(0, 3);
      return terms.length > 0 ? `Dış etki şu güvenli malzemeyi yalnızca ritim ve dikkat olarak taşısın: ${terms.join(", ")}.` : "";
    })
    .filter(Boolean)
    .slice(0, limit);
}

function avoidTerms(input: GenerationContextPacketInput, retryHint?: CompactRetryHint): string[] {
  const retryTerms = retryHint?.surface?.surface_violations.filter((violation) => !isBlockingSurfaceViolation(violation)).flatMap((violation) => violation.matches) ?? [];
  const digestTerms = input.source_digest?.safety.valid ? input.source_digest.public_poetic_digest.do_not_surface_terms : [];
  const candidates = [...retryTerms, ...input.repetition_pressure.soft_avoid, ...input.repetition_pressure.repeated_locations, ...input.repetition_pressure.repeated_images, ...digestTerms]
    .map(stripCountSuffix)
    .flatMap(tokenize)
    .filter((term) => term.length > 2 && !/^\d+$/u.test(term) && !avoidStopTerms.has(term) && !analyzeGeneratedLanguage(term).severe);
  const concrete = candidates.filter((term) => surfaceAvoidHints.has(term) || term.length >= 4);
  return distinct(concrete).slice(0, 8);
}

function retryNote(hint?: CompactRetryHint): string[] {
  if (!hint?.surface?.severe && !hint?.language?.severe) return [];
  const notes: string[] = [];
  if (hint.language?.severe) notes.push("Önceki çıktı dil koşulunu geçemedi; yeniden dene.");
  if (hint.surface?.severe) {
    if (hint.surface.surface_violations.some(isBlockingSurfaceViolation)) {
      notes.push("Önceki aday kaynak veya genetik dize güvenliğini geçemedi. Tamamen yeni ilişkiler kur; kaynaktan dize alma, teknik açıklama yapma.");
      return notes;
    }
    const matches = distinct(
      hint.surface.surface_violations
        .flatMap((violation) => violation.matches)
        .flatMap(tokenize)
        .filter((term) => !avoidStopTerms.has(term))
    ).slice(0, 6);
    notes.push(`Önceki çıktı yakın yüzeyleri tekrarladı; yeniden kullanma: ${matches.join(", ") || "aynı başlık ve yüzeyler"}.`);
  }
  return notes;
}

function poemPacketInput(context: GenerationContext): GenerationContextPacketInput {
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

function dreamPacketInput(params: CompactDreamPromptParams): GenerationContextPacketInput {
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

function innerState(input: GenerationContextPacketInput): string {
  const mood = dominantMood(input.mood).join(", ");
  const attention = input.daily_life.energy < 0.4 ? "içe dönük" : "dağılmaya açık";
  return `Bugün ${mood} öne çıkıyor; enerji ${qualitative(input.daily_life.energy)}, dikkat ${attention}, hafıza etkisi ${qualitative(input.daily_life.memory_pressure)}.`;
}

function characterDirections(input: GenerationContextPacketInput, explicit?: CharacterEvolutionState): string[] {
  const state = explicit ?? input.state?.character_evolution;
  if (!state || state.as_of !== input.date) return [];
  return compactCharacterInstructions(state)
    .filter((cue) => !technicalFragment.test(cue) && !analyzeGeneratedLanguage(cue).severe)
    .map((cue) => truncateWords(cue, 48))
    .slice(0, 4);
}

function poemResidues(params: CompactDreamPromptParams, input: GenerationContextPacketInput): string[] {
  const mutationRelations = params.poem.analysis.image_mutations.map((mutation) => `${mutation.from} etkisi ${mutation.to} yönüne kaymış`);
  const moods = dominantMood(params.poem.mood, 2);
  const episode = params.poem.analysis.episode;
  const specific = episodeMatchesSource(episode, params.poem.date, params.poem.poem_text)
    ? [episode.event_relation?.text, episode.unresolved_tension?.text].filter((value): value is string => Boolean(value))
    : [];
  return distinct([
    ...specific.map(readableClause),
    readableClause(params.poem.mood_sentence),
    `${moods[0]} ile ${moods[1] ?? moods[0]} arasındaki duygusal ilişki`,
    ...mutationRelations
  ])
    .filter((residue) => surfaceSafeClause(residue, input))
    .slice(0, 3)
    .map((residue) => `Günün şiirinden kalan yön: ${sentence(residue)}`);
}

export function buildCompactPoemPrompt(context: GenerationContext, retryHint?: CompactRetryHint): string {
  const input = poemPacketInput(context);
  const residues = memoryResidues(context.memory_selection, input, 4);
  const outside = sourceEffects(input, 4);
  const avoid = avoidTerms(input, retryHint);
  return [
    "UCU BEDEN birikmiş yaşantısının içinden konuşan dijital bir şair-persona. İnsan gibi, içeriden, kusurlu ve canlı yaz; kendini açıklama, kaynakları özetleme.",
    "Ton şiirin altında kalsın; şakaya, punchline'a, espriye veya aforizmaya dönüşmesin.",
    ...compactHiddenVoice(context.personality_settings),
    ...compactGeneticVoice(context.input_analysis),
    "",
    "Bugünkü iç durum",
    innerState(input),
    ...characterDirections(input, context.character_evolution),
    "Bir ilişki kısa biçimde tamamlanıyorsa tek dize veya kısa bir parça yeterli olabilir; uzunluğu zorla doldurma.",
    "",
    "Hafızadan kalanlar",
    ...(residues.length > 0 ? residues.map((value) => `- ${value}`) : ["- Bugün belirgin bir hafıza kalıntısı yok."]),
    "",
    "Dış etkiler",
    ...(outside.length > 0 ? outside.map((value) => `- ${value}`) : ["- Dış etki yalnızca ritmi, dikkati ve çağrışımı hafifçe değiştirsin."]),
    "",
    ...(avoid.length > 0 ? [`Bugün doğrudan kullanma: ${avoid.join(", ")}.`, ""] : []),
    "Üslup: Daha içerden, daha insan, daha kusurlu. Cilalı genel şiir tonundan kaçın; ev, yer ve yürüyüşü varsayılan imge yapma.",
    ...retryNote(retryHint),
    "",
    'Tamamını Türkçe yaz. Yalnızca JSON döndür: {"poem":"...","mood_sentence":"Bugünkü hali: ..."}'
  ].join("\n");
}

export function buildCompactDreamPrompt(params: CompactDreamPromptParams, retryHint?: CompactRetryHint): string {
  const input = dreamPacketInput(params);
  const poemLeftovers = poemResidues(params, input);
  const residues = memoryResidues(params.memorySelection, input, 3);
  const outside = sourceEffects(input, 2);
  const avoid = avoidTerms(input, retryHint);
  return [
    "UCU BEDEN rüyada daha kırık ve dolaylı konuşur. İnce, kuru sarkazm bozuk bir yankı gibi kalabilir; yine de şaka, punchline veya açıklama kurma.",
    "Bastırılmış kalıntılar tuhaf biçimde geri dönebilir; şiiri yeniden yazma ve kaynakları özetleme.",
    ...compactHiddenVoice(params.personalitySettings),
    ...compactGeneticVoice(params.inputAnalysis),
    ...characterDirections(input, params.characterEvolution),
    "",
    "Günün şiirinden kalanlar",
    ...(poemLeftovers.length > 0 ? poemLeftovers.map((value) => `- ${value}`) : ["- Şiirin duygusal yönü kalsın, yüzeyi kalmasın."]),
    "",
    "Hafızadan kalanlar",
    ...(residues.length > 0 ? residues.map((value) => `- ${value}`) : ["- Bugün belirgin bir hafıza kalıntısı yok."]),
    "",
    "Dış etkiler",
    ...(outside.length > 0 ? outside.map((value) => `- ${value}`) : ["- Dış etki yalnızca rüyanın ritmini ve dikkatini hafifçe değiştirsin."]),
    "",
    ...(avoid.length > 0 ? [`Bugün doğrudan kullanma: ${avoid.join(", ")}.`, ""] : []),
    "Üslup: Kırık ve simgesel kal; kaynak şiirin yüzeyini kopyalama. Başlığı bir mutasyon veya ilişkiden kur.",
    ...retryNote(retryHint),
    "",
    'Tamamını Türkçe yaz. Yalnızca JSON döndür: {"title":"...","dream_text":"...","symbols":["..."],"mood_after":"...","memory_mutations":["..."]}'
  ].join("\n");
}

export function buildOrganicFallbackTitle(input: GenerationContextPacketInput, text: string, seed: string): string {
  const moodWords = dominantMood(input.mood, 3);
  const textTerms = filterGenerationSurfaceTerms(topWords(tokenize(text), 18), input);
  const fallbackTerms = generationFallbackTerms(input, 12);
  const candidates = distinct([...textTerms, ...fallbackTerms]).filter((term) => !moodWords.includes(term));
  const selected = seededMany(candidates.length >= 2 ? candidates : distinct([...candidates, ...moodWords]), seed, 2);
  const first = selected[0] ?? moodWords[0];
  const second = selected[1] ?? moodWords[1] ?? moodWords[0];
  const options = distinct([
    first ? `${first} tortusu` : "",
    first ? `${first} kayması` : "",
    first ? `${first} artığı` : "",
    first && second && first !== second ? `${first} sonrası ${second}` : "",
    second && second !== first ? `${second} kırılması` : ""
  ]);
  return seededMany(options.length > 0 ? options : [first, second].filter(Boolean), seed, 1)[0] ?? "adsız tortu";
}
