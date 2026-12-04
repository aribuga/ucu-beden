import { writeJsonFile, listGeneratedPoems, listYearlyReports, storagePaths } from "./fileStorage";
import { tokenize, topWords } from "./inputPoems";
import { episodeMatchesSource, episodePromptResidue, extractNovelImages } from "./episodicMemory";
import { buildMemoryArchive, calculateActiveMemoryPressure } from "./memoryTraceEngine";
import type { DailyPoem, ImageMutation, InputPoemsAnalysis, Mood, UcuBedenState } from "./types";

function topFromStrings(items: string[], limit = 10): string[] {
  const counts = new Map<string, number>();
  for (const item of items.filter(Boolean)) counts.set(item, (counts.get(item) ?? 0) + 1);
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "tr")).slice(0, limit).map(([item]) => item);
}
export function extractImages(text: string): string[] {
  return extractNovelImages(text, 12);
}
function poemImages(poem: DailyPoem): string[] {
  const episode = poem.analysis.episode;
  if (episodeMatchesSource(episode, poem.date, poem.poem_text)) return episode.images.map((image) => image.text);
  return poem.analysis.new_images.length ? poem.analysis.new_images : extractImages(poem.poem_text);
}
function moodLabel(mood: Mood): string {
  return Object.entries(mood).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key]) => key).join(" / ");
}
function mutateImage(image: string, date: string): ImageMutation {
  const map: Record<string, string> = { mavi: "yerde mavi bir canlı", halı: "odanın alttan konuşan zemini", koltuk: "gövdeyi yutan gri çukur", park: "ağaçların içeri bakan ağzı", bank: "oturmayı hatırlayan ıslak tahta", deniz: "uzakta açık bırakılmış ağız", ekran: "ışıklı bir yara bandı", yatak: "dar bir uyku teknesi", nem: "tişörte yapışan görünmez el", dil: "paslı küçük kapı" };
  return { from: image, to: map[image] ?? image + " gölgesinin yanlış hatırlanmış hali", reason: "Eski imge birebir dönmesin diye hafıza içinde mutasyona uğratıldı.", date };
}
export async function selectMemoryFragments(params: { date: string; state: UcuBedenState; inputAnalysis: InputPoemsAnalysis }): Promise<string[]> {
  const poems = (await listGeneratedPoems()).filter((poem) => poem.date < params.date && poem.generation.publication?.status !== "provisional" &&
    !(poem.generation.provider === "mock" && poem.generation.publication));
  const reports = await listYearlyReports();
  const fragments: string[] = [];
  for (const poem of poems.slice(-3)) {
    if (episodeMatchesSource(poem.analysis.episode, poem.date, poem.poem_text)) {
      const residue = episodePromptResidue(poem.analysis.episode);
      if (residue) { fragments.push(residue); continue; }
    }
    const images = poemImages(poem);
    fragments.push(images.length ? poem.date + " şiirinden " + images.slice(0, 3).join(", ") + " imgeleri eksik hatırlanıyor."
      : poem.date + " şiirinden " + moodLabel(poem.mood) + " ruh hali kalıyor.");
  }
  const lastReport = reports.filter((report) => report.completed_at < params.date).at(-1);
  if (lastReport) fragments.push("Son yıl raporu: " + lastReport.summary);
  if (params.state.home_memory.object_fixations.length) fragments.push("Ev hafızası " + params.state.home_memory.object_fixations.slice(0, 3).join(", ") + " çevresinde dolaşıyor.");
  if (params.state.walk_memory.frequent_segments.length) fragments.push("Yürüyüş hafızası " + params.state.walk_memory.frequent_segments.slice(0, 2).join(" ve ") + " arasında gidip geliyor.");
  if (params.state.memory_layers?.dim_suppressed.length) fragments.push("Loş hafıza doğrudan görünmeden " + params.state.memory_layers.dim_suppressed.slice(0, 3).join(", ") + " çevresinde kıpırdıyor.");
  if (params.inputAnalysis.global.poem_count) fragments.push("Genetik hafıza: " + params.inputAnalysis.global.style_notes);
  return (fragments.length ? fragments : ["İlk hafıza: gri koltuk, mavi figürlü halı ve henüz yazılmamış eski şiir hissi."]).slice(0, 8);
}
export async function rebuildMemoryState(params: { previousState: UcuBedenState; inputAnalysis: InputPoemsAnalysis }): Promise<UcuBedenState> {
  const [allPoems, reports, archive] = await Promise.all([listGeneratedPoems(), listYearlyReports(), buildMemoryArchive()]);
  // Legacy mocks remain readable history. New provisional/mock runs are attempts,
  // not additional lived days. Journal replay derives the same state again.
  const poems = allPoems.filter((poem) => poem.generation.publication?.status !== "provisional" &&
    !(poem.generation.provider === "mock" && poem.generation.publication));
  const allWords = tokenize(poems.map((poem) => poem.poem_text).join("\n"));
  const dominantWords = topWords(allWords, 20);
  const recurringImages = topFromStrings(poems.flatMap(poemImages), 14);
  const lastPoem = poems.at(-1);
  const recentWords = new Set(tokenize(poems.slice(-7).map((poem) => poem.poem_text).join("\n")));
  const forgotten = params.previousState.dominant_words.filter((word) => !recentWords.has(word)).slice(0, 10);
  const asOf = lastPoem?.date ?? params.previousState.last_generated_date ?? "1970-01-01";
  const pressure = calculateActiveMemoryPressure(archive.traces, asOf);
  const state: UcuBedenState = {
    ...params.previousState,
    name: "UCU BEDEN", generated_days: poems.length, age_months: lastPoem?.age_months ?? poems.length,
    last_generated_date: lastPoem?.date ?? null, last_mood: lastPoem?.mood ?? params.previousState.last_mood,
    mood_history: poems.slice(-30).map((poem) => ({ date: poem.date, mood: poem.mood, sentence: poem.mood_sentence })),
    dominant_words: dominantWords,
    obsessions: topFromStrings([...dominantWords.slice(0, 10), ...recurringImages], 12),
    avoided_words: topFromStrings([...params.previousState.avoided_words, ...forgotten], 12),
    recurring_images: recurringImages,
    memory_density: Math.round(pressure.value * 100),
    memory_pressure_analysis: { ...pressure, as_of: asOf },
    home_memory: {
      frequent_locations: topFromStrings(poems.map((poem) => poem.daily_life.location), 8),
      object_fixations: topFromStrings(poems.map((poem) => poem.daily_life.object_focus), 8),
      recent_body_states: poems.slice(-8).map((poem) => poem.daily_life.body_state)
    },
    walk_memory: {
      frequent_segments: topFromStrings(poems.map((poem) => poem.walk_state.current_segment), 8),
      seen_objects: topFromStrings(poems.flatMap((poem) => poem.walk_state.seen_objects), 12),
      route_mood_associations: topFromStrings(poems.map((poem) => poem.walk_state.current_segment + ": " + poem.walk_state.walk_influence), 8)
    },
    external_memory: params.previousState.external_memory,
    memory_layers: {
      short_term: poems.slice(-3).map((poem) => {
        const episode = poem.analysis.episode;
        return poem.date + ": " + (episodeMatchesSource(episode, poem.date, poem.poem_text)
          ? episodePromptResidue(episode) : poem.analysis.new_images.slice(0, 3).join(", ") || poem.mood_sentence);
      }),
      mid_term: ["Tekrar eden imgeler: " + recurringImages.slice(0, 8).join(", "), "Dil tortusu: " + dominantWords.slice(0, 8).join(", ")],
      long_term: [params.inputAnalysis.global.style_notes, reports.at(-1)?.summary ?? ""].filter(Boolean),
      dim_suppressed: topFromStrings([...forgotten, ...(params.previousState.memory_layers?.dim_suppressed ?? [])], 12)
    },
    poetic_drift: {
      style_notes: "Kendi şiirlerinden, input şiirlerin genetik izinden, ev, yürüyüş ve yanlış öğrendiği dış dünya parçalarından dili yavaşça kayıyor.",
      recent_changes: ["Dil " + dominantWords.slice(0, 4).join(", ") + " çevresinde sıklaşıyor."],
      things_it_is_forgetting: forgotten,
      things_it_keeps_returning_to: topFromStrings([...dominantWords.slice(0, 8), ...recurringImages.slice(0, 8)], 12)
    }
  };
  await writeJsonFile(storagePaths.state, state);
  const updatedAt = lastPoem?.generated_at ?? asOf + "T00:00:00.000Z";
  await writeJsonFile(storagePaths.vocabularyMemory, { updated_at: updatedAt, dominant_words: dominantWords, avoided_words: state.avoided_words, forgotten_words: forgotten });
  await writeJsonFile(storagePaths.imageMutations, { updated_at: updatedAt, mutations: recurringImages.slice(0, 12).map((image) => mutateImage(image, asOf)) });
  return state;
}
export async function updateMemoryAfterPoem(params: { previousState: UcuBedenState; inputAnalysis: InputPoemsAnalysis }): Promise<UcuBedenState> {
  return rebuildMemoryState(params);
}
export function buildImageMutations(images: string[], date: string): ImageMutation[] {
  return topFromStrings(images, 6).map((image) => mutateImage(image, date));
}
