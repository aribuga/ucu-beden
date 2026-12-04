import { createHash } from "node:crypto";
import { evaluatePublication } from "./publicationPolicy";
import { turkishMemoryStem } from "./episodicMemory";
import type { DailyPoem, DreamRecord, Mood, MoodKey } from "./types";

/** Derived interpretations never replace the poem, dream, or its original evidence. */
export type CharacterEvidence = {
  source_kind: "poem" | "dream";
  source_date: string;
  source_ref: string;
  source_hash: string;
  field: "poem_text" | "mood" | "mood_after";
  start?: number;
  end?: number;
  quote?: string;
};

export type CharacterStylePreferences = {
  brevity: number;
  rhythmic_variation: number;
  emotional_indirection: number;
  image_variation: number;
};

export type CharacterStyleMetrics = {
  poem_count: number;
  line_count: number;
  mean_words_per_line: number;
  line_length_variation: number;
  direct_emotion_rate: number;
  image_repetition_rate: number;
  imagery_coverage: number;
};

export type CharacterStyleChange = {
  preference: keyof CharacterStylePreferences;
  before: number;
  after: number;
  reason: string;
  evidence_refs: string[];
};

export type CharacterReview = {
  id: string;
  year: number;
  age_from: number;
  age_to: number;
  completed_at: string;
  metrics: CharacterStyleMetrics;
  previous_metrics: CharacterStyleMetrics | null;
  changes: CharacterStyleChange[];
  evidence: CharacterEvidence[];
  note: string;
};

export type CharacterIntention = {
  id: string;
  interpretation: true;
  summary: string;
  anchors: string[];
  opened_on: string;
  last_seen_on: string;
  status: "open" | "revisited" | "resolved";
  evidence: CharacterEvidence[];
  resolution: CharacterEvidence | null;
};

export type DreamAftereffect = {
  interpretation: true;
  source_ref: string;
  source_date: string;
  age_days: number;
  decay: number;
  label: string;
  delta: Partial<Mood>;
  evidence: CharacterEvidence[];
};

export type CharacterEvolutionState = {
  version: 1;
  as_of: string;
  phase: "before" | "after";
  /** Historical age labels remain stable; rejected evidence does not renumber them. */
  completed_days: number;
  evidence_poem_count: number;
  previous_mood: Mood | null;
  emotional_background: Mood;
  background_evidence: CharacterEvidence[];
  dream_aftereffect: DreamAftereffect | null;
  slow_preferences: CharacterStylePreferences;
  intentions: CharacterIntention[];
  open_intentions: CharacterIntention[];
  reviews: CharacterReview[];
  signature: string;
};

export type CharacterDayContext = {
  version: 1;
  as_of: string;
  phase: "before" | "after";
  background_mood: Mood;
  dream_source_ref: string | null;
  dream_decay: number;
  focus_intention_id: string | null;
  intention_ids: string[];
  style_review_id: string | null;
  evidence_refs: string[];
};

export type CharacterMoodInfluence = {
  background: Mood;
  background_delta: Partial<Mood>;
  dream_delta: Partial<Mood>;
  dream_source_ref: string | null;
  evidence_refs: string[];
};

export const CHARACTER_BASE_MOOD: Mood = {
  melancholy: 42, anger: 18, tenderness: 46, fatigue: 52,
  absurdity: 44, clarity: 32, desire: 30, hope: 34
};
const MOOD_KEYS = Object.keys(CHARACTER_BASE_MOOD) as MoodKey[];
const DEFAULT_PREFERENCES: CharacterStylePreferences = {
  brevity: 0.5, rhythmic_variation: 0.5, emotional_indirection: 0.5, image_variation: 0.5
};
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const rounded = (value: number) => Math.round(value * 1000) / 1000;
const bounded = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const normalized = (value: string) => value.toLocaleLowerCase("tr").replace(/\s+/gu, " ").trim();
const words = (value: string) => Array.from(value.matchAll(/[\p{L}\p{N}]+/gu), (match) => match[0]);
const daysBetween = (earlier: string, later: string) => (Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000;
const validMood = (mood: Mood) => MOOD_KEYS.every((key) => Number.isFinite(mood?.[key]) && mood[key] >= 0 && mood[key] <= 100);
function validDate(date: string): boolean {
  const time = Date.parse(`${date}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/u.test(date) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

function poemEvidence(poem: DailyPoem, field: CharacterEvidence["field"] = "poem_text"): CharacterEvidence {
  return { source_kind: "poem", source_date: poem.date, source_ref: `data/generated_poems/${poem.date}.json`, source_hash: hash(poem.poem_text), field };
}

/** Only publication-eligible originals can become causal evidence. Legacy ages are not rewritten. */
export function acceptedCharacterPoems(poems: DailyPoem[], date: string, includeDate = false): DailyPoem[] {
  const result = new Map<string, DailyPoem>();
  for (const poem of [...poems].sort((a, b) => a.date.localeCompare(b.date) || hash(a.poem_text).localeCompare(hash(b.poem_text)))) {
    if (!validDate(poem.date) || (includeDate ? poem.date > date : poem.date >= date) || !evaluatePublication(poem).publishable ||
        poem.generation.publication?.status === "provisional" || !validMood(poem.mood)) continue;
    if (!result.has(poem.date)) result.set(poem.date, poem);
  }
  return [...result.values()];
}

export function selectCharacterPeriod(poems: DailyPoem[], ageTo: number, throughDate: string): DailyPoem[] {
  return acceptedCharacterPoems(poems, throughDate, true)
    .filter((poem) => Number.isInteger(poem.age_months) && poem.age_months > ageTo - 12 && poem.age_months <= ageTo);
}

function validEpisode(poem: DailyPoem) {
  const episode = poem.analysis.episode;
  if (!episode?.validation.valid || episode.source_date !== poem.date || episode.source_hash !== hash(poem.poem_text) ||
      episode.source_ref.split("#")[0] !== `data/generated_poems/${poem.date}.json`) return null;
  return episode;
}

function evidenceForInsight(poem: DailyPoem, insight: { evidence: Array<{ start: number; end: number; quote: string }> }): CharacterEvidence[] {
  return insight.evidence.filter((span) => Number.isInteger(span.start) && Number.isInteger(span.end) && span.start >= 0 &&
    span.end > span.start && span.end <= poem.poem_text.length && poem.poem_text.slice(span.start, span.end) === span.quote)
    .map((span) => ({ ...poemEvidence(poem), start: span.start, end: span.end, quote: span.quote }));
}

function imagePhrases(poem: DailyPoem): string[] {
  const episode = validEpisode(poem);
  if (episode) return [...new Set(episode.images.filter((image) => evidenceForInsight(poem, image).length > 0).map((image) => normalized(image.text)))];
  const source = normalized(poem.poem_text);
  return [...new Set((poem.analysis.new_images ?? []).map(normalized).filter((image) => image.length > 2 && source.includes(image)))];
}

/** These are measured textual proxies, not claims that a poem has become better. */
export function measureCharacterStyle(poems: DailyPoem[]): CharacterStyleMetrics {
  const lines = poems.flatMap((poem) => poem.poem_text.split(/\r?\n/u).map((line) => line.trim()).filter((line) => words(line).length > 0));
  const lengths = lines.map((line) => words(line).length);
  const mean = lengths.length ? lengths.reduce((sum, value) => sum + value, 0) / lengths.length : 0;
  const variance = lengths.length ? lengths.reduce((sum, value) => sum + (value - mean) ** 2, 0) / lengths.length : 0;
  const emotion = /(?:^|[^\p{L}])(?:üzgün\p{L}*|mutlu\p{L}*|öfke\p{L}*|keder\p{L}*|yalnız\p{L}*|sevinç\p{L}*|umut\p{L}*|özlem\p{L}*|korku\p{L}*|kaygı\p{L}*|hüzün\p{L}*)(?=$|[^\p{L}])/iu;
  const images = poems.map(imagePhrases);
  const allImages = images.flat();
  return {
    poem_count: poems.length, line_count: lines.length, mean_words_per_line: rounded(mean),
    line_length_variation: rounded(mean ? Math.sqrt(variance) / mean : 0),
    direct_emotion_rate: rounded(lines.length ? lines.filter((line) => emotion.test(line)).length / lines.length : 0),
    image_repetition_rate: rounded(allImages.length ? 1 - new Set(allImages).size / allImages.length : 0),
    imagery_coverage: rounded(poems.length ? images.filter((items) => items.length > 0).length / poems.length : 0)
  };
}

function reviewChanges(metrics: CharacterStyleMetrics, previous: CharacterStyleMetrics | null, preferences: CharacterStylePreferences,
  evidence: CharacterEvidence[]): CharacterStyleChange[] {
  if (metrics.poem_count < 6 || metrics.line_count < 12) return [];
  type Proposal = { key: keyof CharacterStylePreferences; delta: number; priority: number; reason: string };
  const proposals: Proposal[] = [];
  if (metrics.mean_words_per_line > 10 || (previous && metrics.mean_words_per_line > previous.mean_words_per_line * 1.2 && metrics.mean_words_per_line > 6)) {
    proposals.push({ key: "brevity", delta: 0.06, priority: metrics.mean_words_per_line / 10, reason: "Dize başına sözcük sayısı yükseldi; sonraki dönemde biraz daha sıkıştırmayı dene." });
  } else if (metrics.mean_words_per_line < 3) {
    proposals.push({ key: "brevity", delta: -0.06, priority: 1, reason: "Dizeler çoğunlukla çok kısa kaldı; bazı ilişkilerin biraz daha uzun nefes almasını dene." });
  }
  if (metrics.line_length_variation < 0.25) {
    proposals.push({ key: "rhythmic_variation", delta: 0.06, priority: 1.2, reason: "Dize uzunlukları birbirine yaklaştı; küçük nefes ve kesinti farkları dene." });
  } else if (metrics.line_length_variation > 1.1) {
    proposals.push({ key: "rhythmic_variation", delta: -0.04, priority: 0.9, reason: "Dize uzunlukları çok keskin salındı; zaman zaman daha devamlı bir nefes dene." });
  }
  if (metrics.direct_emotion_rate > 0.25) {
    proposals.push({ key: "emotional_indirection", delta: 0.06, priority: 1 + metrics.direct_emotion_rate, reason: "Duygular sıkça doğrudan adlandırıldı; bir kısmını davranış ve ilişki üzerinden hissettir." });
  } else if (previous && metrics.direct_emotion_rate < 0.025 && previous.direct_emotion_rate < 0.025) {
    proposals.push({ key: "emotional_indirection", delta: -0.04, priority: 0.8, reason: "İki dönemde de duygu adları çok az göründü; gerektiğinde tek açık duygudan kaçınma." });
  }
  if (metrics.imagery_coverage >= 0.5 && metrics.image_repetition_rate > 0.5) {
    proposals.push({ key: "image_variation", delta: 0.06, priority: 1.4 + metrics.image_repetition_rate, reason: "Kanıtlı imge ifadeleri dönemde sık tekrarlandı; eski imgeyi başka bir ilişkiye sokmayı dene." });
  }
  return proposals.sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key)).flatMap((proposal) => {
    const before = preferences[proposal.key];
    const after = rounded(bounded(before + proposal.delta, 0.2, 0.8));
    return after === before ? [] : [{ preference: proposal.key, before, after, reason: proposal.reason,
      evidence_refs: evidence.map((item) => item.source_ref) }];
  }).slice(0, 2);
}

function deriveReviews(timeline: DailyPoem[], accepted: DailyPoem[]): { reviews: CharacterReview[]; preferences: CharacterStylePreferences } {
  const preferences = { ...DEFAULT_PREFERENCES };
  const reviews: CharacterReview[] = [];
  const completedAge = Math.max(0, ...timeline.map((poem) => Number.isInteger(poem.age_months) ? poem.age_months : 0));
  for (let ageTo = 12; ageTo <= completedAge; ageTo += 12) {
    const boundary = timeline.find((poem) => poem.age_months === ageTo);
    if (!boundary) continue; // A missing production boundary is not invented from a future poem.
    const period = accepted.filter((poem) => poem.date <= boundary.date && poem.age_months > ageTo - 12 && poem.age_months <= ageTo);
    const prior = accepted.filter((poem) => poem.date <= boundary.date && poem.age_months > ageTo - 24 && poem.age_months <= ageTo - 12);
    const evidence = period.map((poem) => poemEvidence(poem));
    const metrics = measureCharacterStyle(period);
    const previous = prior.length ? measureCharacterStyle(prior) : null;
    const changes = reviewChanges(metrics, previous, preferences, evidence);
    for (const change of changes) preferences[change.preference] = change.after;
    reviews.push({ id: `character-year-${ageTo / 12}`, year: ageTo / 12, age_from: ageTo - 11, age_to: ageTo,
      completed_at: boundary.date, metrics, previous_metrics: previous, changes, evidence,
      note: metrics.poem_count < 6 ? "Bu dönemde güvenilir metin kanıtı az; üslup tercihi değiştirilmedi."
        : "Ölçülen örüntüler küçük yazma denemelerine çevrildi; estetik başarı veya yaşa bağlı evre varsayılmadı." });
  }
  return { reviews, preferences };
}

const genericAnchor = /^(?:henüz|sonunda|artık|bugün|yarın|belki|sanki|keşke|hâlâ|hala|küçük|büyük|kapalı|açık|eski|yeni|ince|yarım|kalan|kendi|bekleyen|ertelenen|cevapsız)$/u;
function intentionAnchors(poem: DailyPoem, quotes: string[]): string[] {
  const observedTokens = words(normalized(quotes.join(" ")));
  const observedStems = new Set(observedTokens.map(turkishMemoryStem));
  // An unrelated image elsewhere in the poem cannot become this intention's object.
  const groundedImages = words(imagePhrases(poem).join(" ")).filter((word) => observedStems.has(turkishMemoryStem(word)));
  const tokens = groundedImages.length ? groundedImages : observedTokens;
  return [...new Set(tokens.filter((word) => word.length >= 4 && !genericAnchor.test(word) &&
    !/(?:madım|medim|amadım|emedim|acağım|eceğim|iyorum|ıyorum|uyorum|üyorum)$/u.test(word)).map(turkishMemoryStem))].slice(0, 4);
}
function sharesAnchor(anchors: string[], text: string): boolean {
  const tokens = new Set(words(normalized(text)).map(turkishMemoryStem));
  return anchors.some((anchor) => tokens.has(turkishMemoryStem(anchor)));
}

function deriveIntentions(poems: DailyPoem[]): CharacterIntention[] {
  const intentions: CharacterIntention[] = [];
  for (const poem of poems) {
    for (const intent of intentions.filter((item) => item.status !== "resolved" && item.opened_on < poem.date)) {
      let offset = 0;
      for (const line of poem.poem_text.split(/\r?\n/u)) {
        const start = poem.poem_text.indexOf(line, offset);
        offset = start + line.length;
        // Only an explicit completed action with the same grounded object can close an intention.
        if (sharesAnchor(intent.anchors, line) && /(?:sonunda|nihayet|bu kez)/iu.test(line) &&
            /(?:açtım|bitirdim|tamamladım|söyledim|yazdım|gönderdim|geri verdim|yerine koydum)/iu.test(line) &&
            !/(?:sandım|sanıyordum|sanmış|gibi|keşke|hayal|değil|yapmadım|yapamadım|bilmiyorum|\?)/iu.test(line)) {
          intent.status = "resolved";
          intent.last_seen_on = poem.date;
          intent.resolution = { ...poemEvidence(poem), start, end: start + line.length, quote: line };
          break;
        }
      }
    }
    const tension = validEpisode(poem)?.unresolved_tension;
    if (!tension?.interpretation || typeof tension.text !== "string") continue;
    const evidence = evidenceForInsight(poem, tension);
    if (!evidence.length) continue;
    const summary = tension.text.replace(/\s+/gu, " ").trim().slice(0, 220);
    if (!summary || normalized(poem.poem_text).includes(normalized(summary))) continue;
    const anchors = intentionAnchors(poem, evidence.map((item) => item.quote ?? ""));
    // An abstract fragment such as “yarım” cannot identify something to revisit or resolve.
    // Keep the episode as evidence, but do not invent an object for a persistent intention.
    if (!anchors.length) continue;
    const existing = intentions.find((item) => item.status !== "resolved" && sharesAnchor(item.anchors, anchors.join(" ")));
    if (existing) {
      existing.last_seen_on = poem.date;
      existing.status = "revisited";
      existing.evidence.push(...evidence);
    } else {
      intentions.push({ id: `intention-${hash(`${poem.date}:${evidence[0].start}:${summary}`).slice(0, 16)}`,
        interpretation: true, summary, anchors, opened_on: poem.date, last_seen_on: poem.date,
        status: "open", evidence, resolution: null });
    }
  }
  return intentions;
}

function deriveDreamAftereffect(date: string, dreams: DreamRecord[], acceptedPoems: DailyPoem[]): DreamAftereffect | null {
  const poemDates = new Set(acceptedPoems.map((poem) => poem.date));
  const dream = [...dreams].filter((item) => validDate(item.date) && item.date < date && item.source_date < date && item.source_date <= item.date &&
    poemDates.has(item.source_date) && evaluatePublication(item).publishable && item.generation.publication?.status !== "provisional")
    .sort((a, b) => b.date.localeCompare(a.date) || hash(a.dream_text).localeCompare(hash(b.dream_text)))[0];
  if (!dream) return null;
  const age = daysBetween(dream.date, date);
  if (age < 1 || age > 7) return null;
  const source = dream.mood_after?.trim();
  if (!source) return null;
  const signals: Array<{ pattern: RegExp; label: string; delta: Partial<Mood>; positive?: boolean }> = [
    { pattern: /^(?:rahat|ferah|dingin|sakin|hafifle)\p{L}*$/iu, positive: true, label: "kısmi rahatlama", delta: { melancholy: -2, clarity: 2, hope: 1 } },
    { pattern: /^(?:gergin|huzursuz|rahatsız|telaş|sıkış)\p{L}*$/iu, label: "süren gerginlik", delta: { fatigue: 1, anger: 1, clarity: -2 } },
    { pattern: /^(?:hüzün|üzgün|keder)\p{L}*$/iu, label: "kalan hüzün", delta: { melancholy: 2, hope: -1 } },
    { pattern: /^(?:merak|istek|heves)\p{L}*$/iu, positive: true, label: "küçük bir merak", delta: { desire: 2, clarity: 1 } },
    { pattern: /^(?:yorgun|bitkin|halsiz)\p{L}*$/iu, label: "kalan yorgunluk", delta: { fatigue: 2, desire: -1 } },
    { pattern: /^(?:kararsız|belirsiz)\p{L}*$/iu, label: "süren kararsızlık", delta: { clarity: -2, fatigue: 0.5 } }
  ];
  // Deliberately conservative lexical cues, not a Turkish sentiment parser. The whole
  // token matters: “rahatsızım” and “isteksizim” reverse their apparent positive stem.
  const absentPositive = /^(?:rahat|ferah|dingin|sakin|merak|istek|heves)(?:sız|siz|suz|süz)/u;
  const negatedVerb = /(?:madı|medi|mamış|memiş|mıyor|miyor|muyor|müyor|mayacak|meyecek|maz|mez|mayıp|meyip|madan|meden|mam$|mem$|mamak|memek|mamalı|memeli)/u;
  const clauses = source.split(/[.;!?]/u).map((clause) => clause.trim()).filter(Boolean);
  for (const signal of signals) {
    const candidate = clauses.flatMap((text) => {
      if (/(?:değil\p{L}*|yok\p{L}*|azaldı|kayboldu|hissetmedi\p{L}*)/iu.test(text)) return [];
      const match = Array.from(text.matchAll(/\p{L}+/gu)).find((token) => {
        const term = token[0].toLocaleLowerCase("tr");
        return signal.pattern.test(term) && !negatedVerb.test(term) && !(signal.positive && absentPositive.test(term));
      });
      return match ? [{ clause: text, match }] : [];
    })[0];
    if (!candidate) continue;
    const { clause, match } = candidate;
    const start = source.indexOf(clause) + match.index;
    const decay = rounded(Math.exp(-(age - 1) / 2));
    const delta = Object.fromEntries(Object.entries(signal.delta).map(([key, value]) => [key, rounded(bounded(value * decay, -3, 3))]));
    const sourceRef = `data/dreams/${dream.date}.json`;
    return { interpretation: true, source_ref: sourceRef, source_date: dream.date, age_days: age, decay, label: signal.label, delta,
      evidence: [{ source_kind: "dream", source_date: dream.date, source_ref: sourceRef, source_hash: hash(dream.dream_text), field: "mood_after",
        start, end: start + match[0].length, quote: match[0] }] };
  }
  return null;
}

export function deriveCharacterEvolution(args: {
  date: string; poems: DailyPoem[]; dreams: DreamRecord[]; phase?: "before" | "after";
}): CharacterEvolutionState {
  const phase = args.phase ?? "before";
  if (!validDate(args.date)) throw new Error("Character evolution requires a valid logical date.");
  const timeline = [...args.poems].filter((poem) => validDate(poem.date) &&
    (phase === "before" ? poem.date < args.date : poem.date <= args.date) &&
    (!poem.generation.publication || poem.generation.publication.publishable))
    .sort((a, b) => a.date.localeCompare(b.date) || hash(a.poem_text).localeCompare(hash(b.poem_text)));
  const poems = acceptedCharacterPoems(timeline, args.date, phase === "after");
  const recent = poems.filter((poem) => daysBetween(poem.date, args.date) <= 7);
  const background = { ...CHARACTER_BASE_MOOD };
  let weight = 1;
  for (const poem of recent) {
    const influence = Math.exp(-daysBetween(poem.date, args.date) / 4);
    weight += influence;
    for (const key of MOOD_KEYS) background[key] += poem.mood[key] * influence;
  }
  for (const key of MOOD_KEYS) background[key] = rounded(background[key] / weight);
  const { reviews, preferences } = deriveReviews(timeline, poems);
  const intentions = deriveIntentions(poems);
  const open = intentions.filter((intent) => intent.status !== "resolved");
  // Retain the oldest unfinished thread and the two most recently revisited ones.
  const active = [...new Map([...(open.length ? [open[0]] : []), ...[...open].sort((a, b) => b.last_seen_on.localeCompare(a.last_seen_on))]
    .map((intent) => [intent.id, intent])).values()].slice(0, 3);
  const state: Omit<CharacterEvolutionState, "signature"> = {
    version: 1, as_of: args.date, phase,
    completed_days: Math.max(0, ...timeline.map((poem) => Number.isInteger(poem.age_months) ? poem.age_months : 0)),
    evidence_poem_count: poems.length, previous_mood: poems.at(-1)?.mood ?? null,
    emotional_background: background, background_evidence: recent.map((poem) => poemEvidence(poem, "mood")),
    dream_aftereffect: deriveDreamAftereffect(args.date, args.dreams, poems),
    slow_preferences: preferences, intentions, open_intentions: active, reviews
  };
  return { ...state, signature: hash(JSON.stringify(state)) };
}

export function characterDayContext(state: CharacterEvolutionState): CharacterDayContext {
  return { version: 1, as_of: state.as_of, phase: state.phase, background_mood: state.emotional_background,
    dream_source_ref: state.dream_aftereffect?.source_ref ?? null, dream_decay: state.dream_aftereffect?.decay ?? 0,
    focus_intention_id: focusCharacterIntention(state)?.id ?? null, intention_ids: state.open_intentions.map((intent) => intent.id),
    style_review_id: state.reviews.at(-1)?.id ?? null,
    evidence_refs: [...new Set([...state.background_evidence.map((evidence) => evidence.source_ref),
      ...(state.dream_aftereffect ? [state.dream_aftereffect.source_ref] : []),
      ...state.open_intentions.flatMap((intent) => intent.evidence.map((evidence) => evidence.source_ref))])] };
}

/** Rotate among observed unfinished threads once per completed production day, never per retry. */
export function focusCharacterIntention(state: CharacterEvolutionState): CharacterIntention | undefined {
  return state.open_intentions[state.completed_days % Math.max(1, state.open_intentions.length)];
}

export function characterMoodInfluence(state: CharacterEvolutionState): CharacterMoodInfluence {
  const backgroundDelta = Object.fromEntries(MOOD_KEYS.map((key) => [key,
    rounded(bounded((state.emotional_background[key] - CHARACTER_BASE_MOOD[key]) * 0.12, -3, 3))]));
  return { background: state.emotional_background, background_delta: backgroundDelta, dream_delta: state.dream_aftereffect?.delta ?? {},
    dream_source_ref: state.dream_aftereffect?.source_ref ?? null, evidence_refs: characterDayContext(state).evidence_refs };
}

/** Compact creative cues only: no scores, private quotes, source packets, or new biographical facts. */
export function compactCharacterInstructions(state?: CharacterEvolutionState): string[] {
  if (!state) return [];
  const cues: string[] = [];
  const labels: Record<MoodKey, string> = { melancholy: "melankoli", anger: "öfke", tenderness: "şefkat", fatigue: "yorgunluk", absurdity: "tuhaflık", clarity: "açıklık", desire: "istek", hope: "umut" };
  if (state.background_evidence.length) {
    const background = [...MOOD_KEYS].sort((a, b) => state.emotional_background[b] - state.emotional_background[a]).slice(0, 2);
    cues.push(`Birkaç günlük duygusal zeminde ${background.map((key) => labels[key]).join(" ve ")} kalmış; bugünkü duygu bunlarla aynı olmak zorunda değil.`);
  }
  if (state.dream_aftereffect && state.dream_aftereffect.decay >= 0.1) cues.push(`Önceki rüyadan ${state.dream_aftereffect.label} hafifçe sürüyor; yalnız ritmi ve dikkati etkilesin.`);
  const intention = focusCharacterIntention(state);
  if (intention) cues.push(`Önceki şiirden açık kalan kurmaca mesele: ${intention.summary} Bunu yeni yaşanmış bir olay veya doğrulanmış biyografi gibi anlatma; kalmış bir niyet olarak taşı.`);
  const directions: Record<keyof CharacterStylePreferences, [string, string]> = {
    brevity: ["Gerektiğinde bir ilişkiye biraz daha uzun nefes ver.", "Dizeyi biraz sıkıştır; her boşluğu açıklamayla doldurma."],
    rhythmic_variation: ["Birkaç dize arasında nefesin devam etmesine izin ver.", "Kısa ve uzun nefesleri azıcık değiştir; aynı ölçüyü tekrar etme."],
    emotional_indirection: ["Gerektiğinde tek bir duyguyu açıkça adlandırmaktan kaçınma.", "Duygunun bir kısmını adlandırmadan davranış ve ilişkiyle hissettir."],
    image_variation: ["Eski bir imgenin başka açıdan dönmesine izin ver.", "Tanıdık imgeyi yeni bir ilişkiye sok; yalnız nesnenin adını değiştirme."]
  };
  const preferences = (Object.keys(directions) as Array<keyof CharacterStylePreferences>)
    .sort((a, b) => Math.abs(state.slow_preferences[b] - 0.5) - Math.abs(state.slow_preferences[a] - 0.5));
  for (const key of preferences.filter((name) => Math.abs(state.slow_preferences[name] - 0.5) >= 0.035).slice(0, 2))
    cues.push(`Geçmiş yazılardan küçük üslup denemesi: ${directions[key][state.slow_preferences[key] >= 0.5 ? 1 : 0]}`);
  return cues.slice(0, 4);
}
