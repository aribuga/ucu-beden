import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { resolvePath } from "./fileStorage";

type VisualKind = "poem" | "dream";
type ReferenceRole = "primary" | "material";

export type VisualReferenceMeta = {
  block_id: number | null;
  source_url: string | null;
  family: string;
  role: ReferenceRole | "legacy";
  note: string;
  sha256: string;
};

export type VisualReferenceProvenance = {
  version: string;
  status: "arena" | "cache" | "legacy" | "none";
  references: VisualReferenceMeta[];
  warnings: string[];
  /** Pins a retry to the same date, text, kind, and curation version. */
  selection_key?: string;
};

export type VisualReferenceBundle = {
  references: Array<{ data: Buffer; mimeType: string; metadata: VisualReferenceMeta }>;
  provenance: VisualReferenceProvenance;
};

type CuratedReference = {
  block_id: number;
  family: string;
  role: ReferenceRole;
  kinds: VisualKind[];
  note: string;
};
type Settings = {
  version: string;
  channel_slug: string;
  cooldown_days: number;
  references: CuratedReference[];
};
type ArenaImage = { id: number; url: string };
type CachedImage = { data: Buffer; mimeType: string; sha256: string };

const CACHE_DIR = ".cache/visual-references";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 16_000_000;
const MAX_PAGES = 5;
const MAX_FETCHES_PER_ROLE = 3;
const CDN_HOSTS = new Set(["images.are.na", "d2w9rnfcy7mm78.cloudfront.net"]);
const API_HOSTS = new Set(["api.are.na"]);
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const isId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function safeUrl(value: unknown, hosts: Set<string>): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443") && hosts.has(url.hostname)
      ? url.toString() : null;
  } catch {
    return null;
  }
}

async function readBounded(file: string, maxBytes: number): Promise<Buffer> {
  const target = resolvePath(file);
  if ((await fs.stat(target)).size > maxBytes) throw new Error("file_too_large");
  const data = await fs.readFile(target);
  if (data.length > maxBytes) throw new Error("file_too_large");
  return data;
}

async function atomicCacheWrite(file: string, data: string | Buffer): Promise<void> {
  const target = resolvePath(file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    await fs.writeFile(temp, data);
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

async function readSettings(): Promise<Settings> {
  const raw: unknown = JSON.parse((await readBounded("data/settings/visual_style.json", 256 * 1024)).toString("utf8"));
  if (!isObject(raw) || typeof raw.version !== "string" || !raw.version.trim() || raw.version.length > 100 ||
      typeof raw.channel_slug !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(raw.channel_slug) || !Array.isArray(raw.references)) {
    throw new Error("invalid_visual_style_settings");
  }
  const references: CuratedReference[] = [];
  const seen = new Set<string>();
  for (const item of raw.references.slice(0, 100)) {
    if (!isObject(item) || item.enabled !== true || !isId(item.block_id) ||
        (item.role !== "primary" && item.role !== "material") || typeof item.family !== "string" ||
        !Array.isArray(item.kinds) || typeof item.note !== "string") continue;
    const kinds = item.kinds.filter((kind): kind is VisualKind => kind === "poem" || kind === "dream");
    const key = `${item.block_id}:${item.role}`;
    if (!kinds.length || seen.has(key)) continue;
    seen.add(key);
    references.push({ block_id: item.block_id, family: item.family.slice(0, 80), role: item.role, kinds, note: item.note.slice(0, 500) });
  }
  return {
    version: raw.version,
    channel_slug: raw.channel_slug,
    cooldown_days: typeof raw.cooldown_days === "number" && Number.isFinite(raw.cooldown_days)
      ? Math.max(0, Math.min(30, Math.floor(raw.cooldown_days))) : 4,
    references
  };
}

/** Every redirect is checked before fetching; neither API metadata nor captions are prompt instructions. */
async function fetchBounded(url: string, hosts: Set<string>, maxBytes: number, deadline: number): Promise<Buffer> {
  let next = safeUrl(url, hosts);
  if (!next) throw new Error("untrusted_reference_url");
  const timeout = Math.min(8_000, deadline - Date.now());
  if (timeout <= 0) throw new Error("reference_deadline_exceeded");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    for (let redirects = 0; redirects <= 2; redirects += 1) {
      const response: Response = await fetch(next, {
        method: "GET", redirect: "manual", signal: controller.signal,
        headers: { Accept: hosts === API_HOSTS ? "application/json" : "image/png,image/jpeg,image/webp", "User-Agent": "UcuBeden/1.0 (style reference read)" }
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location: string | null = response.headers.get("location");
        await response.body?.cancel();
        next = location ? safeUrl(new URL(location, next).toString(), hosts) : null;
        if (!next || redirects === 2) throw new Error("unsafe_or_excessive_reference_redirect");
        continue;
      }
      if (!response.ok) { await response.body?.cancel(); throw new Error(`reference_http_${response.status}`); }
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) { await response.body?.cancel(); throw new Error("reference_too_large"); }
      if (!response.body) throw new Error("empty_reference_response");
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) { await reader.cancel(); throw new Error("reference_too_large"); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      return Buffer.concat(chunks, size);
    }
    throw new Error("reference_redirect_limit");
  } finally { clearTimeout(timer); }
}

function imageFromBlock(block: unknown, curatedIds: Set<number>): ArenaImage | null {
  if (!isObject(block) || block.type !== "Image" || !isId(block.id) || !curatedIds.has(block.id) || !isObject(block.image)) return null;
  const url = safeUrl(block.image.src, CDN_HOSTS);
  return url ? { id: block.id, url } : null;
}

async function arenaImages(settings: Settings, deadline: number): Promise<ArenaImage[]> {
  const ids = new Set(settings.references.map((reference) => reference.block_id));
  const found = new Map<number, ArenaImage>();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = `https://api.are.na/v3/channels/${encodeURIComponent(settings.channel_slug)}/contents?per=100&page=${page}`;
    const payload: unknown = JSON.parse((await fetchBounded(url, API_HOSTS, MAX_JSON_BYTES, deadline)).toString("utf8"));
    if (!isObject(payload) || !Array.isArray(payload.data)) throw new Error("invalid_arena_response");
    for (const block of payload.data) {
      const image = imageFromBlock(block, ids);
      if (image) found.set(image.id, image);
    }
    const meta = isObject(payload.meta) ? payload.meta : null;
    if (found.size === ids.size || meta?.has_more_pages === false || meta?.next_page === null ||
        (typeof meta?.total_pages === "number" && page >= meta.total_pages) || (!meta && payload.data.length < 100)) return [...found.values()];
    if (page === MAX_PAGES) throw new Error("arena_page_limit_exceeded");
  }
  return [...found.values()];
}

async function validateImage(data: Buffer): Promise<CachedImage> {
  if (!data.length || data.length > MAX_IMAGE_BYTES) throw new Error("reference_image_size_invalid");
  const metadata = await sharp(data, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: "error" }).metadata();
  if (!metadata.width || !metadata.height || metadata.width < 32 || metadata.height < 32 ||
      metadata.width > 8192 || metadata.height > 8192 || metadata.width * metadata.height > MAX_IMAGE_PIXELS ||
      (metadata.pages ?? 1) > 1 || !["png", "jpeg", "webp"].includes(metadata.format ?? "")) {
    throw new Error("unsupported_reference_image");
  }
  // Force a bounded decode as metadata alone may accept a truncated image.
  await sharp(data, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: "error" }).resize(1, 1).raw().toBuffer();
  return { data, mimeType: `image/${metadata.format}`, sha256: sha(data) };
}

async function cachedImage(id: number, expectedHash?: string, expectedUrl?: string): Promise<CachedImage | null> {
  try {
    let hash = expectedHash;
    if (!hash) {
      const pointer: unknown = JSON.parse((await readBounded(`${CACHE_DIR}/block-${id}.json`, 2048)).toString("utf8"));
      if (!isObject(pointer) || pointer.block_id !== id || typeof pointer.sha256 !== "string" || (expectedUrl && pointer.url !== expectedUrl)) return null;
      hash = pointer.sha256;
    }
    if (!/^[a-f0-9]{64}$/.test(hash)) return null;
    const image = await validateImage(await readBounded(`${CACHE_DIR}/${id}-${hash}.bin`, MAX_IMAGE_BYTES));
    return image.sha256 === hash ? image : null;
  } catch { return null; }
}

async function saveImage(id: number, image: CachedImage, url: string): Promise<void> {
  await atomicCacheWrite(`${CACHE_DIR}/${id}-${image.sha256}.bin`, image.data);
  await atomicCacheWrite(`${CACHE_DIR}/block-${id}.json`, JSON.stringify({ block_id: id, sha256: image.sha256, url }));
}

async function recentReferences(date: string, kind: VisualKind, cooldown: number): Promise<Set<number>> {
  const used = new Set<number>();
  const current = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(current) || cooldown === 0) return used;
  const files = await fs.readdir(resolvePath("data/visuals")).catch(() => [] as string[]);
  const recent = files.filter((file) => {
    const match = /^(\d{4}-\d{2}-\d{2})-(poem|dream)\.json$/.exec(file);
    if (!match || file === `${date}-${kind}.json`) return false;
    const age = (current - Date.parse(`${match[1]}T00:00:00Z`)) / 86_400_000;
    return age >= 0 && age <= cooldown;
  }).sort().slice(-64);
  for (const file of recent) {
    try {
      const record: unknown = JSON.parse((await readBounded(`data/visuals/${file}`, MAX_JSON_BYTES)).toString("utf8"));
      if (!isObject(record) || !isObject(record.style_reference) || !Array.isArray(record.style_reference.references)) continue;
      for (const ref of record.style_reference.references) if (isObject(ref) && isId(ref.block_id)) used.add(ref.block_id);
    } catch { /* Legacy or incomplete visual metadata cannot block a new reference. */ }
  }
  return used;
}

async function legacyBundle(version: string, warnings: string[], selectionKey?: string): Promise<VisualReferenceBundle> {
  try {
    const image = await validateImage(await readBounded("data/settings/airbrush-reference.webp", MAX_IMAGE_BYTES));
    const metadata: VisualReferenceMeta = {
      block_id: null, source_url: null, family: "legacy_airbrush", role: "legacy",
      note: "Existing local pigment reference. Use its paint texture only; do not copy its subjects or collage layout.", sha256: image.sha256
    };
    return { references: [{ data: image.data, mimeType: image.mimeType, metadata }], provenance: { version, status: "legacy", references: [metadata], warnings, selection_key: selectionKey } };
  } catch {
    return { references: [], provenance: { version, status: "none", references: [], warnings: [...warnings, "No usable image reference; using the text style specification."], selection_key: selectionKey } };
  }
}

export async function loadVisualReferences(args: {
  date: string; kind: VisualKind; sourceHash: string; previous?: VisualReferenceProvenance;
}): Promise<VisualReferenceBundle> {
  const warnings: string[] = [];
  let settings: Settings;
  try { settings = await readSettings(); }
  catch { return legacyBundle("legacy-v1", ["Curated reference settings are unavailable."]); }
  const selectionKey = sha(JSON.stringify([args.date, args.kind, args.sourceHash, settings.version]));
  const previous = args.previous?.selection_key === selectionKey && args.previous.version === settings.version ? args.previous : undefined;
  const cacheIndex = `${CACHE_DIR}/channel-${sha(`${settings.channel_slug}:${settings.version}`).slice(0, 24)}.json`;
  const deadline = Date.now() + 25_000;
  let images: ArenaImage[] = [];
  try {
    images = await arenaImages(settings, deadline);
    await atomicCacheWrite(cacheIndex, JSON.stringify({ images })).catch(() => warnings.push("Reference index could not be cached."));
  } catch {
    warnings.push("Are.na is unavailable; trying verified cached references.");
    try {
      const cached: unknown = JSON.parse((await readBounded(cacheIndex, MAX_JSON_BYTES)).toString("utf8"));
      if (isObject(cached) && Array.isArray(cached.images)) images = cached.images.flatMap((item) => {
        if (!isObject(item) || !isId(item.id)) return [];
        const url = safeUrl(item.url, CDN_HOSTS);
        return url ? [{ id: item.id, url }] : [];
      });
    } catch { /* Local legacy reference remains available. */ }
  }
  const available = new Map(images.map((image) => [image.id, image]));
  const recent = await recentReferences(args.date, args.kind, settings.cooldown_days);
  const references: VisualReferenceBundle["references"] = [];
  let downloaded = false;
  for (const role of (args.kind === "dream" ? ["primary", "material"] : ["primary"]) as ReferenceRole[]) {
    const pinned = previous?.references.find((ref) => ref.role === role && ref.block_id !== null);
    const candidates = settings.references.filter((ref) => ref.role === role && ref.kinds.includes(args.kind) &&
      !references.some((loaded) => loaded.metadata.block_id === ref.block_id));
    candidates.sort((a, b) => {
      const pin = Number(b.block_id === pinned?.block_id) - Number(a.block_id === pinned?.block_id);
      const cooldown = Number(recent.has(a.block_id)) - Number(recent.has(b.block_id));
      return pin || cooldown || sha(`${selectionKey}:${role}:${a.block_id}`).localeCompare(sha(`${selectionKey}:${role}:${b.block_id}`));
    });
    let attempts = 0;
    for (const candidate of candidates) {
      const isPinned = candidate.block_id === pinned?.block_id;
      // A pinned reference may survive a temporary channel failure, but a new reference must be an observed Image member.
      if (!available.has(candidate.block_id) && !isPinned) continue;
      let image = await cachedImage(candidate.block_id, isPinned ? pinned?.sha256 : undefined, available.get(candidate.block_id)?.url);
      if (!image && available.has(candidate.block_id) && attempts < MAX_FETCHES_PER_ROLE) {
        attempts += 1;
        try {
          image = await validateImage(await fetchBounded(available.get(candidate.block_id)!.url, CDN_HOSTS, MAX_IMAGE_BYTES, deadline));
          if (isPinned && image.sha256 !== pinned?.sha256) {
            warnings.push(`Pinned reference ${candidate.block_id} changed upstream; its original bytes could not be reproduced. Trying another reference or the local fallback.`);
            image = null;
            continue;
          }
          downloaded = true;
          await saveImage(candidate.block_id, image, available.get(candidate.block_id)!.url).catch(() => warnings.push(`Reference ${candidate.block_id} could not be cached.`));
        } catch { warnings.push(`Reference ${candidate.block_id} is unavailable or invalid.`); }
      }
      if (!image) {
        if (isPinned) warnings.push(`Pinned reference ${candidate.block_id} is unavailable; its original bytes could not be reproduced. Trying another reference or the local fallback.`);
        continue;
      }
      if (recent.has(candidate.block_id) && !isPinned) warnings.push(`Reference ${candidate.block_id} reused because no unused candidate was available.`);
      const metadata: VisualReferenceMeta = {
        block_id: candidate.block_id, source_url: `https://www.are.na/block/${candidate.block_id}`,
        family: candidate.family, role, note: candidate.note, sha256: image.sha256
      };
      references.push({ data: image.data, mimeType: image.mimeType, metadata });
      break;
    }
    if (role === "primary" && references.length === 0) return legacyBundle(settings.version, [...warnings, "No usable curated primary reference."], selectionKey);
  }
  return {
    references,
    provenance: { version: settings.version, status: downloaded ? "arena" : "cache", references: references.map((ref) => ref.metadata), warnings: [...new Set(warnings)], selection_key: selectionKey }
  };
}
