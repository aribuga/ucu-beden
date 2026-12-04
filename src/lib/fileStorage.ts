import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { assertGenerationDate } from "./scheduler";

import type { DailyLifeRecord, DailyPoem, DreamRecord, InputPoemsAnalysis, MemoryIndex, MemoryReport, MemoryTrace, MemoryTraceFile, PersonalitySettings, RssSource, SiteSettings, SourceBundle, SourceDigestRecord, UcuBedenState, VisualMetadata, World, YearlyReport } from "./types";

export const rootDir = process.cwd();
export const storagePaths = { poemsInput:"poems_input", world:"data/world/ucu_beden_world.json", state:"data/state/ucu_beden_state.json", generatedPoems:"data/generated_poems", dailyLife:"data/daily_life", dreams:"data/dreams", visuals:"data/visuals", yearlyReports:"data/yearly_reports", sources:"data/sources", sourceDigests:"data/source_digests", memoryTraces:"data/memory/traces", memoryIndex:"data/memory/index.json", memoryReport:"data/memory/report.json", siteSettings:"data/settings/site_settings.json", personalitySettings:"data/settings/personality_settings.json", customCode:"data/settings/custom_code.html", rssSources:"data/settings/rss_sources.json", inputAnalysis:"data/analysis/input_poems_analysis.json", vocabularyMemory:"data/analysis/vocabulary_memory.json", imageMutations:"data/analysis/image_mutations.json", generationRuns:"data/generation_runs", provisional:"data/provisional" } as const;
const dataDirs=["poems_input","data/world","data/state","data/generated_poems","data/daily_life","data/dreams","data/visuals","data/yearly_reports","data/sources","data/source_digests","data/memory","data/memory/traces","data/settings","data/analysis","data/generation_runs","data/provisional"];
export function resolvePath(relativePath:string):string{return path.join(rootDir,relativePath)}
export async function ensureDataDirs():Promise<void>{await Promise.all(dataDirs.map((dir)=>fs.mkdir(resolvePath(dir),{recursive:true})))}
function isMissing(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === "ENOENT"; }
export async function pathExists(relativePath: string): Promise<boolean> {
  try { await fs.access(resolvePath(relativePath)); return true; }
  catch (error) { if (isMissing(error)) return false; throw error; }
}
export async function readJsonFile<T>(relativePath: string, fallback: T): Promise<T> {
  let text: string;
  try { text = await fs.readFile(resolvePath(relativePath), "utf8"); }
  catch (error) { if (isMissing(error)) return fallback; throw error; }
  try { return JSON.parse(text) as T; }
  catch (error) { throw new Error(`Invalid JSON in ${relativePath}; refusing to substitute an empty state.`, { cause: error }); }
}
export async function writeJsonFile(relativePath: string, data: unknown): Promise<void> {
  await writeTextFile(relativePath, `${JSON.stringify(data, null, 2)}\n`);
}
export async function readTextFile(relativePath:string):Promise<string>{return fs.readFile(resolvePath(relativePath),"utf8")}
export async function readOptionalTextFile(relativePath: string): Promise<string> {
  try { return await readTextFile(relativePath); }
  catch (error) { if (isMissing(error)) return ""; throw error; }
}
/** Readers see either the old complete file or the new complete file. */
export async function writeTextFile(relativePath: string, text: string): Promise<void> {
  const absolutePath = resolvePath(relativePath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  const temporaryPath = `${absolutePath}.tmp-${process.pid}-${randomUUID()}`;
  const handle = await fs.open(temporaryPath, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
    await handle.close();
    await fs.rename(temporaryPath, absolutePath);
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  } finally { await fs.rm(temporaryPath, { force: true }).catch(() => {}); }
}
export async function listFiles(relativeDir: string, extension: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(resolvePath(relativeDir), { withFileTypes: true });
    return entries.filter((entry) => entry.isFile() && entry.name.toLocaleLowerCase("tr").endsWith(extension))
      .map((entry) => path.join(relativeDir, entry.name).replaceAll("\\", "/")).sort();
  } catch (error) { if (isMissing(error)) return []; throw error; }
}
export async function listGeneratedPoems():Promise<DailyPoem[]>{const files=await listFiles(storagePaths.generatedPoems,".json");const poems=await Promise.all(files.map((file)=>readJsonFile<DailyPoem|null>(file,null)));return poems.filter((poem):poem is DailyPoem=>poem!==null).sort((a,b)=>a.date.localeCompare(b.date))}
export async function getLatestPoem():Promise<DailyPoem|null>{return (await listGeneratedPoems()).at(-1)??null}
export async function readDailyLife(date:string):Promise<DailyLifeRecord|null>{return readJsonFile<DailyLifeRecord|null>(`${storagePaths.dailyLife}/${date}.json`,null)}
export async function listDreams():Promise<DreamRecord[]>{const files=await listFiles(storagePaths.dreams,".json");const dreams=await Promise.all(files.map((file)=>readJsonFile<DreamRecord|null>(file,null)));return dreams.filter((dream):dream is DreamRecord=>dream!==null).sort((a,b)=>a.date.localeCompare(b.date))}
export async function getLatestDream():Promise<DreamRecord|null>{return (await listDreams()).at(-1)??null}
export async function readVisual(date:string,type:"poem"|"dream"):Promise<VisualMetadata|null>{return readJsonFile<VisualMetadata|null>(`${storagePaths.visuals}/${date}-${type}.json`,null)}
export async function readWorld():Promise<World>{return readJsonFile<World>(storagePaths.world,{home:{city:"İstanbul",district:"Kadıköy / Osmanağa",building:"apartman detayı gizli",apartment_type:"1+1",size_m2:35,building_feel:"mütevazı, yeni bir bina",rooms:{living_room:{description:"mutfakla birleşik salon",objects:["tek gri koltuk","üzerinde mavi bir figür olan halı","bilgisayar"],habits:["koltukta uzanmayı seviyor"]},bedroom:{description:"oldukça küçük yatak odası",objects:["çift kişilik sayılabilecek küçük bir yatak"],habits:["dar odada daha içe kapanık şiirler yazıyor"]}}},walking_routes:[]})}
function validState(value: unknown): value is UcuBedenState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  if (state.name !== "UCU BEDEN" || !Number.isSafeInteger(state.generated_days) || Number(state.generated_days) < 0 ||
      !Number.isSafeInteger(state.age_months) || Number(state.age_months) < 0 ||
      typeof state.memory_density !== "number" || !Number.isFinite(state.memory_density) || state.memory_density < 0 || state.memory_density > 100) return false;
  if (state.last_generated_date !== null) {
    try { assertGenerationDate(state.last_generated_date); } catch { return false; }
  }
  const arrays = ["mood_history", "dominant_words", "obsessions", "avoided_words", "recurring_images"];
  if (arrays.some((key) => !Array.isArray(state[key]))) return false;
  const groups: Array<[string, string[]]> = [
    ["home_memory", ["frequent_locations", "object_fixations", "recent_body_states"]],
    ["walk_memory", ["frequent_segments", "seen_objects", "route_mood_associations"]],
    ["poetic_drift", ["recent_changes", "things_it_is_forgetting", "things_it_keeps_returning_to"]]
  ];
  if (state.external_memory !== undefined) groups.push(["external_memory", ["recurring_source_words", "recent_learning_fragments", "source_mood_history"]]);
  for (const [name, fields] of groups) {
    const group = state[name];
    if (!group || typeof group !== "object" || Array.isArray(group) || fields.some((field) => !Array.isArray((group as Record<string, unknown>)[field]))) return false;
  }
  if (state.last_mood !== null) {
    const mood = state.last_mood;
    if (!mood || typeof mood !== "object" || ["melancholy", "anger", "tenderness", "fatigue", "absurdity", "clarity", "desire", "hope"]
      .some((key) => typeof (mood as Record<string, unknown>)[key] !== "number" || !Number.isFinite((mood as Record<string, unknown>)[key]))) return false;
  }
  return true;
}

export async function readState(): Promise<UcuBedenState> {
  const fallback: UcuBedenState = {name:"UCU BEDEN",generated_days:0,age_months:0,last_generated_date:null,last_mood:null,mood_history:[],dominant_words:[],obsessions:[],avoided_words:[],recurring_images:[],memory_density:0,home_memory:{frequent_locations:[],object_fixations:[],recent_body_states:[]},walk_memory:{frequent_segments:[],seen_objects:[],route_mood_associations:[]},external_memory:{recurring_source_words:[],recent_learning_fragments:[],source_mood_history:[]},poetic_drift:{style_notes:"Henüz kendi şiir hafızasını toplamaya başladı.",recent_changes:[],things_it_is_forgetting:[],things_it_keeps_returning_to:[]}};
  const state = await readJsonFile<unknown>(storagePaths.state, undefined);
  if (state === undefined) return fallback;
  if (!validState(state)) throw new Error(`Invalid state shape in ${storagePaths.state}; refusing to reset the poet's age or memory.`);
  return { ...state, external_memory: state.external_memory ?? fallback.external_memory };
}
export async function readInputAnalysis():Promise<InputPoemsAnalysis>{return readJsonFile<InputPoemsAnalysis>(storagePaths.inputAnalysis,{files:[],global:{poem_count:0,word_count:0,dominant_words:[],image_fields:[],food_images:[],body_images:[],animal_images:[],city_images:[],absurd_fragments:[],repeated_phrases:[],tone:["gündelik","absürt","bedensel"],rhythm_notes:"Kullanıcı şiirleri analiz edilince ritim notları burada oluşur.",style_notes:"Gündelik olanla absürt olan iç içe geçebilir.",taboo_copying_rules:"Do not reproduce full lines from input poems."}})}
export async function readSiteSettings():Promise<SiteSettings>{const settings=await readJsonFile<Partial<SiteSettings>>(storagePaths.siteSettings,{});return{theme:settings.theme==="sims2000"||settings.theme==="minimal"||settings.theme==="fresh90s"?settings.theme:"fresh90s",showMoodDots:settings.showMoodDots??true,showFooterDedication:settings.showFooterDedication??true}}
export async function readPersonalitySettings():Promise<PersonalitySettings>{return readJsonFile<PersonalitySettings>(storagePaths.personalitySettings,{hidden_voice_traits:{dry_sarcasm:.68,absurd_domestic_humor:.82,gentle_passive_aggression:.44,panic_comedy:.71,sentimental_leak:.37},tone_balance:{absurd_domestic:.6,dry_sarcasm:.25,sentimental_leak:.15},publicly_visible:false,private_prompt_note:"UCU BEDEN'in şiirsel karakterinde arka planda çalışan kuru, hafif sarkastik ve gündelik absürt bir damar olmalı; bu özellik arayüzde görünmemeli, sadece üretim dilini etkilemelidir.",hidden_voice_rules:["Sarkazm kaba, saldırgan veya stand-up punchline gibi olmamalı.","Ses kuru, gündelik, içten içe alaycı, hafif bıkkın, bazen çocukça, bazen pasif-agresif kalmalı.","UCU BEDEN dünyaya doğrudan öfkelenmek yerine nesnelerle ve küçük gözlemlerle dalga geçmeli.","Haberleri politik slogan yapma; dünyanın saçmalığını ev nesnelerine, yürüyüşe, yemeklere ve bedene sızdır.","Sarkazm şiirin yüzeyinde bağırmasın; alttan çalışsın.","Dünyayla dalga geç ama tamamen kalpsiz olma."]})}
export async function readRssSources():Promise<RssSource[]>{return readJsonFile<RssSource[]>(storagePaths.rssSources,[])}
export async function listYearlyReports():Promise<YearlyReport[]>{const files=await listFiles(storagePaths.yearlyReports,".json");const reports=await Promise.all(files.map((file)=>readJsonFile<YearlyReport|null>(file,null)));return reports.filter((report):report is YearlyReport=>report!==null).sort((a,b)=>a.year-b.year)}
export async function listSources():Promise<SourceBundle[]>{const files=await listFiles(storagePaths.sources,".json");const sources=await Promise.all(files.map((file)=>readJsonFile<SourceBundle|null>(file,null)));return sources.filter((source):source is SourceBundle=>source!==null).sort((a,b)=>a.date.localeCompare(b.date))}
export async function readSourceDigest(date:string):Promise<SourceDigestRecord|null>{return readJsonFile<SourceDigestRecord|null>(`${storagePaths.sourceDigests}/${date}.json`,null)}
export async function listSourceDigests():Promise<SourceDigestRecord[]>{const files=await listFiles(storagePaths.sourceDigests,".json");const digests=await Promise.all(files.map((file)=>readJsonFile<SourceDigestRecord|null>(file,null)));return digests.filter((digest):digest is SourceDigestRecord=>digest!==null).sort((a,b)=>a.date.localeCompare(b.date))}
export async function listMemoryTraceFiles():Promise<MemoryTraceFile[]>{const files=await listFiles(storagePaths.memoryTraces,".json");const traceFiles=await Promise.all(files.map((file)=>readJsonFile<MemoryTraceFile|null>(file,null)));return traceFiles.filter((traceFile):traceFile is MemoryTraceFile=>traceFile!==null).sort((a,b)=>a.date.localeCompare(b.date))}
export async function listMemoryTraces():Promise<MemoryTrace[]>{return (await listMemoryTraceFiles()).flatMap((traceFile)=>traceFile.traces).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id))}
export async function readMemoryIndex():Promise<MemoryIndex|null>{return readJsonFile<MemoryIndex|null>(storagePaths.memoryIndex,null)}
export async function readMemoryReport():Promise<MemoryReport|null>{return readJsonFile<MemoryReport|null>(storagePaths.memoryReport,null)}
