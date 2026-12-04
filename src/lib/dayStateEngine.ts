import { characterDayContext, focusCharacterIntention, type CharacterEvolutionState } from "./characterEvolution";
import { seededNumber } from "./random";
import type { DailyLife, DailyLifeRecord, Mood, PersonalitySettings, SourceBundle, UcuBedenState } from "./types";

const ratio = (value: number) => Math.max(0, Math.min(1, Math.round(value * 100) / 100));

export function memoryWeather(density: number) {
  if (density >= 85) return { state: "taşmış", sentence: "eski sesler bugün çekmecelerin kapanmasına izin vermiyor." };
  if (density >= 65) return { state: "sızıntılı", sentence: "bazı anılar kapının altında ince bir çizgi halinde birikiyor." };
  if (density >= 40) return { state: "bulanık", sentence: "hatırladıkları ile uydurdukları bugün aynı ceketi giyiyor." };
  if (density >= 18) return { state: "hafif", sentence: "birkaç eski kelime odada fazla yer kaplamadan dolaşıyor." };
  return { state: "dipte", sentence: "hafıza bugün ses çıkarmadan aşağı katta bekliyor." };
}

function dominant(mood: Mood): string {
  const labels: Record<keyof Mood, string> = {
    melancholy: "içe çöken", anger: "iğneli", tenderness: "istemeden şefkatli", fatigue: "ağır",
    absurdity: "hafifçe saçma", clarity: "beklenmedik biçimde açık", desire: "bir şeye uzanan", hope: "temkinli biçimde açık"
  };
  return labels[(Object.entries(mood).sort((a, b) => b[1] - a[1])[0] as [keyof Mood, number])[0]];
}

export function createDailyLifeRecord(params: {
  date: string; base: DailyLife; mood: Mood; sources: SourceBundle; state: UcuBedenState;
  personality: PersonalitySettings; characterEvolution?: CharacterEvolutionState; generatedAt?: string;
}): DailyLifeRecord {
  const supplied = params.characterEvolution ?? params.state.character_evolution;
  const evolution = supplied?.as_of === params.date ? supplied : undefined;
  const intention = evolution ? focusCharacterIntention(evolution) : undefined;
  const aftereffect = evolution?.dream_aftereffect;
  const memory = memoryWeather(params.state.memory_density);
  const energy = ratio((100 - params.mood.fatigue + params.mood.hope * 0.25) / 100);
  const focus = intention ? `Aklında kalan mesele: ${intention.summary}` : params.base.attention;
  const avoidance = intention ? "Açık kalan meseleyi hemen açıklayıp kapatmak" : "Bugünkü duyguyu aceleyle açıklamak";
  const inner = aftereffect && aftereffect.decay >= 0.1
    ? `Önceki rüyanın ${aftereffect.label} izi hâlâ hafifçe duruyor.`
    : intention ? "Aklındaki mesele bugün de kapanmadı; başka bir yerinden tutmayı düşünüyor."
      : "Bugünün küçük etkilerine henüz bir anlam vermedi.";
  const styleChange = evolution?.reviews.at(-1)?.changes[0];
  return {
    ...params.base,
    date: params.date,
    generated_at: params.generatedAt ?? new Date().toISOString(),
    wake_time: "08:00",
    mood: dominant(params.mood), energy,
    irritation: ratio(params.mood.anger / 100), tenderness: ratio(params.mood.tenderness / 100),
    sarcasm_level: ratio(params.personality.hidden_voice_traits.dry_sarcasm),
    shame_self_awareness: ratio((params.mood.clarity + seededNumber(`${params.date}:life:awareness`) * 12) / 100),
    obsession: intention?.summary ?? params.state.obsessions[0] ?? params.base.attention,
    avoidance, current_focus: focus,
    private_joke: "", // A recurring joke needs textual evidence, not a fixed invented biography.
    social_distance: energy < 0.4 ? "dışarıyla daha az temas kurmak istiyor" : "dışarıyla ölçülü bir mesafe kuruyor",
    weather_reaction: params.sources.weather.body_effect,
    outside_pressure: params.sources.turkey_news.emotional_weight >= 60
      ? "dış etkiler bugün dikkatini daha sık bölüyor" : "dış etkiler bugün daha arkada kalıyor",
    memory_pressure: ratio(params.state.memory_density / 100), memory_state: memory.state,
    memory_sentence: memory.sentence, inner_note: inner,
    ...(evolution ? { character_context: characterDayContext(evolution) } : {}),
    schedule: [
      { time: "08:00", activity: params.base.activity, inner_note: inner,
        mood_shift: aftereffect ? "önceki rüyanın küçük etkisi sabah dikkatine karışıyor" : "günün bedensel ritmi beliriyor" },
      { time: "13:00", activity: params.base.movement, inner_note: params.sources.weather.body_effect,
        mood_shift: "hava ve dış etkiler bugünkü duyguya karışıyor" },
      { time: "16:00", activity: intention ? "açık kalan meseleye yeniden dikkat veriyor" : "günün izlerini yokluyor",
        inner_note: intention?.summary ?? memory.sentence,
        mood_shift: styleChange ? "geçmiş yazılardan gelen küçük biçim denemesine yer açıyor" : "hafızaya kısa bir dönüp bakma bırakıyor" },
      { time: "22:00", activity: "rüyaya yaklaşıyor", inner_note: `kaçındığı şey: ${avoidance}`,
        mood_shift: "tamamlanmamış meseleler geceye sarkıyor" }
    ]
  };
}
