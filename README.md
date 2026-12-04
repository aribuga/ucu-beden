# UCU BEDEN

UCU BEDEN is a local-first poetic archive and daily generation system for a digital poet that ages, remembers, walks, dreams, forgets, mutates, and changes through its own writing.

It is not a generic poem generator. User poems placed in `poems_input/` become genetic memory. Generated poems, dreams, daily life records, source digests, and memory traces become lived memory. Weather, RSS sources, home state, walking state, recurring surfaces, avoided words, and yearly reports influence the next poem without becoming direct news summaries.

The current system keeps complexity mostly inside the engine: sources are digested into safe language and esthetic cues, memory is retrieved as trace residue, OpenAI receives compact creative prompts, and validators guard Turkish output, raw source leakage, and overexposed surfaces.

## Install

Use Node.js 22.9 or newer. The generation CLI uses its optional environment-file loading flag.

```bash
npm install
```

## Environment

Copy `.env.example` to `.env.local` if you want live services.

The `generate:today`, `generate:dream`, `catchup:dreams`, `backfill:visuals`, and `digest:sources` commands read `.env.local` when it exists. Variables already set in the host environment, including GitHub Actions secrets, take precedence over values in that file. A missing file is allowed; test commands do not load it.

```txt
OPENAI_API_KEY=
OPENAI_MODEL=
OPENAI_EPISODE_MODEL=
OPENAI_IMAGE_MODEL=gpt-image-2.6-flare
OPENAI_IMAGE_SIZE=768x960
OPENAI_IMAGE_QUALITY=low
OPENAI_IMAGE_FORMAT=webp
OPENAI_IMAGE_DELAY_MS=1200
NEWS_API_KEY=
WEATHER_API_KEY=
NEXT_PUBLIC_BASE_PATH=
```

Missing source services use deterministic source fallbacks. Missing or failing text generation creates a private provisional attempt under `data/provisional/`; it does not publish a new poem, increment age, or count memories as recalled. Existing published pages and visual fallbacks remain available.

Transient connections, rate limits and 5xx responses retry before falling back. Billing/quota errors do not repeatedly consume attempts. Generated records include `generation.provider` and a versioned publication decision. See [Recoverable generation and character development](docs/EVOLVING_POET.md).

## Input Poems

Put `.txt` files in `poems_input/`. Poems are separated only by a single-line `-` separator.

```txt
first poem
continues here

-

second poem
continues here
```

Internal hyphens are not separators. Empty parts are ignored. The original user files are never overwritten.

Analyze input poems:

```bash
npm run analyze:input
```

The analysis is written to `data/analysis/input_poems_analysis.json`.

## Home And Walk

The world file lives at `data/world/ucu_beden_world.json`. UCU BEDEN lives in a 35 m2 1+1 home around Osmanaga, Kadikoy. The living room has a grey couch, a blue-figure rug, a computer, and a small kitchen area.

Its ordinary walk starts around Osmanaga, passes through Yogurtcu Park, stretches toward Kalamis Park, and may stop early, return home, or end on the couch.

## Daily Generation

```bash
npm run generate:today
```

The script:

- recovers incomplete generation journals, then preserves already published text,
- scans and analyzes `poems_input/`,
- gathers live or fallback sources,
- digests RSS/source material into private factual records and public-safe poetic cues,
- creates mood, a rich daily life record, and walking state,
- analyzes the last 30 poems for soft repetition pressure,
- selects a small set of memory traces instead of sending the whole memory store,
- sends a compact Turkish OpenAI prompt,
- validates language, raw source leakage, repeated surfaces, and title surfaces,
- extracts a small evidence-linked episode from accepted text,
- journals the accepted candidate before writing `data/generated_poems/YYYY-MM-DD.json`,
- writes `data/daily_life/YYYY-MM-DD.json`,
- writes source digestion to `data/source_digests/YYYY-MM-DD.json`,
- updates state, trace recall metadata, memory reports, vocabulary memory, image mutations, and yearly reports idempotently,
- records completion before independently repairing visual metadata at `data/visuals/YYYY-MM-DD-poem.json`.

Retry an unpublished attempt (ordinary reruns also retry provisional attempts):

```bash
npm run generate:today -- --force
```

Published text is immutable, including with `--force`. A rejected or mock attempt exits with code 2 and stays outside the public archive. New poems cannot be inserted behind a newer published poem without a separate reviewed migration.

## Dream Generation

```bash
npm run generate:dream
```

The default dream run uses the current Europe/Istanbul generation date unless `--date` is supplied. It writes:

```txt
data/dreams/YYYY-MM-DD.json
data/visuals/YYYY-MM-DD-dream.json
```

Use `npm run generate:dream -- --date=YYYY-MM-DD` for a specific completed day. Existing dreams are preserved, including with `--force`. `npm run catchup:dreams` retries up to three recent missing dreams from the new lifecycle; it does not fill historical archive gaps.

Dreams can use the day's poem, rich daily life, repeated motifs, outside residue, and dim/suppressed memory. Dream generation weights suppressed/repressed traces more strongly and can mark dream-return relations in memory.

## UI

```bash
npm run dev
```

The home page preserves the poem archive on the left and adds a visual consciousness field on the right. It shows the latest poem feeling, latest dream, and a live Istanbul-time activity selected from the daily schedule. Additional pages:

- `/archive`
- `/dreams`
- `/memory`
- `/memory/mutations`
- `/memory-map`
- `/phone`
- `/sources`
- `/sources/health`
- `/mood-map`
- `/settings`
- `/anatomy`
- `/poem/YYYY-MM-DD`

`/memory` reads `data/memory/report.json` when available and falls back to legacy state only when the trace report is missing. `/memory/mutations` shows the trace mutation graph. `/memory-map` is a separate visual memory map with a focused near-field view and a full memory view. `/phone` is a standalone UCU BEDEN device interface with live HTML/CSS apps for gallery, notes, weather, memory, contacts, and messages.

More implementation notes:

- `docs/MEMORY_AND_SOURCE_SYSTEM.md`
- `docs/PHONE_AND_MEMORY_MAP.md`
- `docs/AUTOMATION.md`
- `docs/IMAGE_GENERATION.md`
- `MEMORY_PRODUCTION_CHECKLIST.md`

## Themes And Logos

Theme selection is controlled by `data/settings/site_settings.json`.

```json
{
  "theme": "fresh90s",
  "showMoodDots": true,
  "showFooterDedication": true
}
```

Supported themes:

- `minimal`: the original Space Mono archive theme.
- `sims2000`: a 2000s life-sim inspired skin.
- `fresh90s`: a dark 90s web skin with rainbow logo, side-menu styling, cyan text, and loud borders.

Logo files live in `public/logo.svg`, `public/footer-logo.svg`, and `public/assets/favicon.svg`.

## Age

Every accepted day adds 1 month. 12 accepted days equal 1 year. Provisional attempts add neither days nor months. Existing historical ages, including legacy fallback days, are preserved; life stages are never hardcoded.

## Memory

Memory is file-based and trace-oriented. Rebuild output lives under:

```txt
data/memory/traces/YYYY-MM-DD.json
data/memory/index.json
data/memory/report.json
```

Each memory trace is a lived residue rather than a simple word counter. Traces can come from poems, dreams, daily life, sources, walks, visuals, or contact residue. They carry status such as `active`, `dim`, `suppressed`, `fossilized`, `overexposed`, or `unstable`, plus recall metadata and linked traces.

Generation does not dump all memory into the prompt. `selectMemoryForGeneration(...)` chooses a small set of direct, indirect, suppressed, and long-term traces. Selected trace IDs are stored in poem/dream metadata, and successful generation updates recall counts, `last_recalled_at`, dream-return links, and the public memory report.

`memory_density` reflects a bounded active field: recent or reactivated traces, emotional weight and unresolved tensions, independent of archive size. The UI continues to use climate/report language. Lifetime recall counts remain audit evidence; repeated use cools over seven days rather than becoming a permanent ban.

New poems carry `analysis.episode` with exact source spans and hashes; interpretations stay separate from original text. `state.character_evolution` derives a multi-day emotional background, a small decaying previous-dream effect, grounded unfinished intentions, and at most two modest writing preference changes at each 12-day boundary. Only compact qualitative cues enter creative prompts.

Useful commands:

```bash
npm run rebuild:memory
npm run validate:memory
npm run debug:memory-cycle
npm run debug:latest-memory
```

## Anatomy Graph

`/anatomy` is a local, read-only system map for the scanner output. It visualizes the current repository anatomy from these files only:

```txt
graph/nodes.json
graph/edges.json
graph/evidence.json
graph/alerts.json
graph/scan-summary.json
```

Start the local UI:

```bash
npm run dev
```

Then open `/anatomy`. The page does not run the scanner, trigger schedulers, call OpenAI, change Gmail, or edit graph data. The `Reload JSON` button only reloads the page so the latest already-written graph JSON can be read again. Run the scanner separately when the graph needs to be refreshed:

```bash
npm run scan:graph
npm run validate:graph
```

This first UI uses the existing Next/React/TypeScript app instead of adding a separate Vite/React Flow app. The current local bundled runtime does not include `npm`, so adding new packages was avoided. The canvas is a read-only SVG node map with zoom, pan, draggable local-only layout, search, filters, alerts, and an inspector. Dragged positions are stored only in browser `localStorage`; scanner JSON is never modified.

The UI has four read-only views:

- `Overview`: default minimal projection. It groups real scanner nodes into broad system regions such as External Sources, Ingestion, Memory, Context Assembly, Generation, Outputs, and Observability. Overview group nodes keep `memberNodeIds`, and grouped edges keep `memberEdgeIds`; no separate graph source is created.
- `Anatomy`: the practical system graph. It hides presentation/UI-only nodes, test/demo helpers, and secondary helper edges by default so the main data flow is easier to follow.
- `Technical`: the detailed graph surface. Presentation/UI-only nodes can be revealed with `Show presentation/UI-only nodes`.
- `Alerts`: scanner alerts with links back to the graph.

View state is remembered locally and can also be shared with `/anatomy?view=overview`, `/anatomy?view=anatomy`, or `/anatomy?view=technical`.

Presentation classification is a UI projection only. The raw scanner output is not rewritten. UI components and routes with observed reads, writes, storage access, API calls, or memory access are treated as `interface / data-flow`. Static presentation, styling, layout, hook, formatter, and decorative UI nodes are treated as `presentation / ui-only` and are hidden by default.

`Focus` mode can be enabled from a selected node or edge. It shows the selected item plus one upstream and one downstream connection level, dimming the rest of the graph. Double-clicking an Overview group opens Anatomy focused on the real nodes inside that group.

Node status meanings:

- `defined`: scanner found code/config/file evidence, but no runtime event time is measured.
- `active`: reserved for future runtime evidence such as a measured last run.
- `inactive`: scanner found the node but marked it inactive.
- `broken`: a required source/target or relation is missing.
- `unknown`: runtime state is not measured.

Edge status meanings:

- `observed`: direct scanner evidence exists, such as a workflow command, function call, or file read/write call.
- `inferred`: probable relation, but not promoted to direct fact.
- `planned`: not implemented as a real connection.
- `broken`: endpoint or required relation is missing.

Confidence is the scanner's confidence in the relation or node detection, not a runtime success rate. Missing runtime metrics are shown as `Not measured` or `No runtime data` instead of `0`.

Gmail reading: the UI follows scanner evidence. If `external:gmail` has no observed script, storage output, or memory edge, Overview surfaces it as an External Sources issue and the detailed views show it as an orphan source with `Memory connection: none observed` and `Output influence: 0% by graph evidence`. The UI must not draw a planned Gmail-to-memory edge unless the scanner outputs one.

Known limitations:

- The UI does not execute scanner refreshes itself.
- Static builds include the graph state available at build time; local dev reloads can reflect newly written graph JSON.
- Layout is heuristic and local-only.
- The canvas is ComfyUI-like, but not powered by React Flow in this first version.

Next phase ideas:

- Add a small local-only API for live graph reloads in non-export mode.
- Add React Flow once package installation is available.
- Add runtime event timestamps to scanner output.
- Add a true Gmail intake node only after a real repo script/storage path exists.



## Visual Generation

Poem and dream visuals share a tactile airbrush paint language in a `4:5` portrait aspect ratio. With `OPENAI_API_KEY`, the Image API generates a portrait; `sharp` normalizes its dimensions and file format to the final `768x960` image. Paint softness and grain come from the generation prompt and references, not a postprocessing blur. Files are stored under `public/generated/visuals/`; metadata under `data/visuals/` records the actual concept, reference IDs and byte hashes, prompt/input fingerprints, provider settings and fallback state.

Before generating a visual, a text model reads the complete Turkish poem or dream and proposes one physical image, its feeling, composition and palette. The image model receives that concept, the shared paint language and actual images selected from a curated Are.na pool. Poems use one primary reference; dreams may add a material reference. Selection is reproducible, recent references are deprioritized, and verified cache/local/text-only fallbacks keep external failures from blocking generation. See [IMAGE_GENERATION.md](docs/IMAGE_GENERATION.md) and the [2026-12-04 review](docs/REVIEW-2026-12-04.md).

The default model is `gpt-image-2.6-flare`, quality is `low`, and format is `webp`. These can be changed with the image environment variables above. If image generation fails, accepted text and its memory commit stay complete and the visual can be repaired later. A missing text API key creates a provisional attempt instead of new published life.

Generate missing historical metadata and images sequentially:

```bash
npm run backfill:visuals
npm run backfill:visuals -- --from=2026-06-01
npm run backfill:visuals -- --from=2026-06-01 --to=2026-06-11
npm run backfill:visuals -- --images-only
npm run backfill:visuals -- --dry-run --limit=2
```

Backfill preserves existing usable images. Use `--dry-run` to preview selected records, `--images-only` to require existing metadata, `--from` and `--to` to limit dates, and `--limit` to cap the number of records attempted. Use a limit for cost-sensitive tests.

## Yearly Reports

Every 12 generated poems creates a report in `data/yearly_reports/year_XX.json`. Reports are based on actual generated poems and later become part of memory.

## Sources

The source collector is adapter-shaped. Open-Meteo can be used for weather. RSS sources are managed directly in `data/settings/rss_sources.json`; no feed combiner is required. Successful RSS items are mood-tagged into `data/sources/YYYY-MM-DD.json`.

RSS categories:

- `science_culture`
- `entertainment`
- `art`
- `news`
- `life`

Each RSS source can define:

```json
{
  "name": "Example",
  "category": "art",
  "url": "https://example.com/feed/",
  "alternateUrls": ["https://example.com/feed", "https://example.com/rss"],
  "enabled": true,
  "fetchStrategy": "default",
  "moodBias": {
    "clarity": 4,
    "desire": 2
  }
}
```

- `fetchStrategy: "default"` tries the normal feed request first.
- `fetchStrategy: "browser_headers"` still avoids scraping or challenge bypassing, but makes the browser-like header retry more explicit for sources that often block simple fetches.
- `alternateUrls` lets WordPress-style feeds try `/feed`, `/rss`, or `/feed.xml` variants before giving up.

RSS fetching is intentionally polite: it follows redirects, uses timeouts, limits items per source, and fetches with small concurrency. If a source returns `401`, `403`, `406`, or `429`, UCU BEDEN retries with browser-like RSS headers. If it is still blocked, that source is marked in health data and ignored by mood generation for that day.

Daily source JSON includes `rssHealth` and per-source health rows under `rss.sources`. Possible statuses include `ok`, `empty`, `blocked_403`, `rate_limited_429`, `not_found_404`, `timeout`, `parse_error`, and `failed`.

The `/sources/health` page shows source name, category, status, item count, last check time, used URL, and any short error message. Cloudflare or bot-protection challenges are not bypassed; the system only tries browser-like headers, alternate feed URLs, and graceful fallback.

The `/mood-map` page visualizes successful RSS items as mood-colored dots. Blocked or failed sources do not appear as dots, but remain visible in `/sources/health`. Missing APIs or failing RSS feeds fall back to local mock summaries without breaking generation.

Source digestion adds a learning layer on top of raw RSS/source data:

```bash
npm run digest:sources
npm run digest:sources -- --date YYYY-MM-DD
npm run digest:sources -- --date YYYY-MM-DD --force
```

Digest records are stored in `data/source_digests/YYYY-MM-DD.json`. They separate `private_factual_digest` from `public_poetic_digest`. Private digest may keep raw titles, URLs, source names, categories, entities, and health for audit. Public digest is the only layer allowed into poem/dream generation; it contains safe Turkish vocabulary candidates, conceptual drifts, aesthetic cues, rhythm cues, attention shifts, image expansion candidates, sentence moves, rejected unsafe terms, and do-not-surface terms.

If OpenAI is unavailable, deterministic digestion still creates varied category-aware cues. Prompt builders use digest-derived source influence when available and fall back to deterministic source influence packets otherwise.

## GitHub Actions And Pages

`.github/workflows/daily-poem-and-deploy.yml` targets `08:07`, `09:07`, and `10:07 Europe/Istanbul`.

`.github/workflows/night-dream-and-deploy.yml` targets `08:37`, `09:37`, and `10:37 Europe/Istanbul`. Delayed daily runs also catch up eligible recent dreams after the first dream slot. Repeated runs preserve published writing. Commit steps run after generation errors too, so new provisional/recovery journals can survive the runner; failed generation does not deploy partial state.

Both workflows log UTC time, Europe/Istanbul time, local generation date, target local time, and the incoming `github.event.schedule`.

For project pages under a repository subpath, set `NEXT_PUBLIC_BASE_PATH` in the workflow or repository variables.

## Future Ideas

- embeddings for memory retrieval,
- richer RSS collectors,
- admin-only regeneration controls,
- hand-edited yearly annotations,
- stronger LLM schema validation.
