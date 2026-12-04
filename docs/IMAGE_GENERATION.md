# OpenAI image generation and Are.na style references

UCU BEDEN keeps visual metadata for every poem and dream. `src/lib/openaiImageProvider.ts` requests an image when `OPENAI_API_KEY` is available. The visual pipeline is separate from poem/dream text generation.

## Environment

```txt
OPENAI_API_KEY=
OPENAI_MODEL=
OPENAI_VISUAL_BRIEF_MODEL=
OPENAI_IMAGE_MODEL=gpt-image-2.6-flare
OPENAI_IMAGE_SIZE=768x960
OPENAI_IMAGE_QUALITY=low
OPENAI_IMAGE_FORMAT=webp
OPENAI_IMAGE_DELAY_MS=1200
```

The existing image model and quality default are preserved. `OPENAI_VISUAL_BRIEF_MODEL` overrides the text model used to read the work; otherwise it uses `OPENAI_MODEL` or `gpt-4.1-mini`. The default request and final WebP are 768×960 (4:5). Sharp normalizes the output size and format.

## Prompt structure

The reading model receives the complete published Turkish text, plus up to four recent visual scenes across poems and dreams for variety. The other work from the same date may be included; the current visual and future dates are excluded. It returns five bounded English fields:

- `feeling`: the particular felt movement, up to 32 words.
- `anchor`: a sensation or relationship that motivates the image, up to 24 words.
- `scene`: one simple form and at most one counterform, changed by one physical action, up to 45 words.
- `composition`: crop, shallow space, a meaningful gap and a painted field, up to 28 words.
- `palette`: one dominant field and at most two accents, up to 20 words.

A source hash and concept version let image retries reuse a valid reading. The requested word targets sit below these hard limits, leaving room for counting errors. Missing, incomplete, overlong, copied or photographic/literal-emblem readings receive one bounded semantic retry with the validator's exact field diagnostic and shorter word targets; if that also fails, no image is requested. Raw rejected model text is never repeated as an instruction. The concept translates feeling into material behavior, such as pressure, folding or a displaced gap. The anchor stays in metadata for review. The original literary text is not passed to the image model.

`buildVisualPrompt()` in `src/lib/visualEngine.ts` builds both poem and dream prompts. Medium and paint references come first, followed by the work's role, physical scene, composition, palette and inner tension. The target medium is continuous fine airbrush spray across both forms and background, with full pigment coverage and a smooth satin surface. Joined sprayed tonal gradients, subtle overspray and restrained painted highlights create simplified volume. Fine pigment grain must not become visible paper texture, chalk, dry pastel, crayon or coarse mottling. Painted body fragments use invented colors. Photographic skin, polished 3D materials, smiling faces, glass hearts, optical refraction and commercial product staging are excluded. Poems hold one suspended physical relationship; dreams may distort a physical rule while retaining the same spray language.

## Curated references

The source channel is [airbrush_style](https://www.are.na/yasin-aribuga/airbrush_style). Its 83-block snapshot on 2026-12-04 contained 82 images and one failed ZIP upload represented as Text. It also mixed soft airbrush, chrome/gel, naive figures and low-poly imagery. Selecting uniformly from all blocks would change the visual identity unpredictably.

`data/settings/visual_style.json` version `airbrush-v4-spray-2026-12-04` narrows the reviewed primary pool around continuous sprayed shading and a smooth satin paint surface. Disabled entries retain the earlier curation history.

- Both a poem and a dream receive one primary paint reference.
- Material references are disabled. The loader still supports a secondary material role if a later curation explicitly enables it.
- Low-poly, photographic-hand and glass-heart references are not part of the active pool.
- Only enabled IDs observed as `Image` members of the configured channel are eligible. New channel additions remain candidates until explicitly added to the manifest.
- The seed includes date, work kind, source-text hash and curation version. References used in the last four calendar days are deprioritized; a small pool can be reused with an explicit warning.
- Retries pin the previous block IDs and image hashes when the selection key still matches. If original bytes cannot be reproduced, the loader records the fallback instead of silently treating changed bytes as the original reference.

The public Are.na v3 contents API is paginated. Only local curator notes become prompt instructions; block captions and external page text are never inserted into prompts. The loader checks HTTPS URLs, observed CDN hosts, redirect destinations, response sizes and decoded image dimensions. Reference bytes are sent as multipart `image[]` inputs to the Images edits endpoint; image URLs in prose are not substitutes for actual image inputs.

Cache files live under `.cache/visual-references/` and are ignored by Git. Generation workflows restore/save them with `actions/cache`; source bytes are SHA-256 checked before reuse. On remote failure, a verified cached reference is preferred. If no curated primary can be used, the old local `data/settings/airbrush-reference.webp` is a fallback. If even that is unavailable, the prompt explicitly says no image is attached and uses the generations endpoint with the written style.

## Files and metadata

Images are written to `public/generated/visuals/YYYY-MM-DD-poem.webp` and `YYYY-MM-DD-dream.webp`. Metadata remains under `data/visuals/` and includes:

- `visual_concept`: structured reading, source hash and concept version.
- `style_reference`: curation version, selection key, actual reference IDs/roles/source URLs/byte hashes and warnings.
- `visual_prompt`, `prompt_hash`: actual submitted prompt and its text hash.
- `input_hash`: fingerprint including prompt, source hash, reference bytes, model, API size and quality.
- Existing provider, output path, size, quality, format and error/fallback fields.

Usable existing covers are skipped by default. A failed forced replacement preserves the old cover and its provenance, recording `last_attempt_error`. Transient connection errors, body-stream interruptions, rate limits and 5xx failures retry up to three attempts. Billing/quota failures do not repeatedly spend attempts. Reading requests have a 60-second timeout per attempt; image requests 240 seconds. Image validity checks still reject unreadable, blank or excessively featureless outputs; they are not an aesthetic scoring model.

## Review examples

`docs/examples/visual-concepts.json` contains two manually art-directed concepts based on the published 2026-12-03 poem and dream. Their review images were produced in ChatGPT with the shared prompt builder and the named Are.na reference images. They show the proposed paint language, not measured quality of an unattended `gpt-image-2.6-flare` API run. They do not replace the published covers or texts.

The first live archive canary, `airbrush-2026-12-04`, passed file/provider checks but failed visual review: its poem became a beauty photograph and its dream a glass-heart product render. That campaign remains capped at two. Its files and result journal remain for audit; its two canonical metadata records were restored.

The second canary, `airbrush-painted-2026-12-04`, was also rejected: its treatment drifted into pastel and paper texture. Both candidates remain in its preview journal and versioned image folder. They were never published to canonical metadata.

The active campaign, `airbrush-spray-2026-12-04`, uses `airbrush-v4-spray-2026-12-04` and targets continuous fine spray with a satin surface. It starts with `preview_only: true` and a cumulative limit of two candidates. Its results must pass visual review before publication or expansion to the remaining archive.

## Historical backfill

```bash
npm run backfill:visuals -- --dry-run --kind=dream --limit=2
npm run backfill:visuals -- --images-only --from=2026-11-28 --limit=2
npm run backfill:visuals -- --reviewed --dry-run --kind=poem --from=2026-11-28 --to=2026-11-28
```

Backfill preserves usable covers and only attempts missing images. New records share a versioned publication decision with text generation: language/source/genetic-copy failures are blocked, while aesthetic repetition may be accepted with warnings after retries. Legacy records retain strict eligibility; `--reviewed` is limited to one exact date and kind and only permits explained aesthetic warnings. It cannot override source leakage, genetic copying or language failures. Scheduled historical backfills remain capped at four attempts.

The publication/backfill policy split identified in the [runtime audit](reviews/runtime-2026-12-04.md) is implemented prospectively. Historical texts and covers are not automatically replaced or reclassified. See [EVOLVING_POET.md](EVOLVING_POET.md) for the generation lifecycle.

A merge commit containing `[publish-only]` builds/deploys committed files without also requesting new text/images. No historical regeneration is required for this change.

## Reviewed archive refresh

Missing-image backfill never replaces a working cover. For a requested style refresh, use an explicit reviewed request in `data/visual_refresh/requests/ID.json`:

```bash
npm run refresh:visuals -- --request=airbrush-spray-2026-12-04 --dry-run
```

The 23 October–4 December 2026 request pins 84 published texts (42 poems and 42 dreams) by text hash and style version. There are no poem/dream records for 1 December. The first run sets `preview_only: true` and permits two images for live provider and visual review. Preview candidates are journaled as `generated` without changing canonical metadata or deploying. The preview limit is cumulative: repeating that request does not generate another pair. After visual review, setting `preview_only: false` publishes those exact candidates without another image call; increasing `max_items_per_run` resumes the remaining reviewed scope. Both controls are excluded from the immutable scope hash.

Archive illustration is separate from publishing new writing. Legacy mock metadata and historic aesthetic warnings remain unchanged. Every target's actual title and text must still pass current Turkish, source, genetic-copy and self-explanation checks before any paid generation. The review records are in `docs/reviews/visual-refresh-2026-12-04.json`.

The main-only **Refresh published covers** workflow runs when exactly one request JSON is pushed or is manually dispatched. Pushes resolve the ID from the changed request and verify it against the filename. The workflow loads the existing Actions secrets and requires verified Are.na references. Each replacement receives a new URL under `public/generated/visuals/refresh-ID/`; the former image is retained. A generated candidate and its image hash are journaled before the visual metadata is switched. Failure, including a provider response that merely preserved the old cover, cannot count as a completed refresh.

The workflow checkpoints each successful image and its journal to Git; canonical metadata is included only in publication mode. `data/visual_refresh/results/ID.json` makes completed targets reusable without another model call; the same request resumes interrupted candidates. Source, style, metadata and image hashes are checked on resume. Each item has at most three campaign attempts, and a provider failure stops the batch. A failed or preview-only workflow does not deploy. A successful publication batch can be partial; the result counts distinguish it from the complete campaign. Source poems, dreams, age and memory are never edited by this command.

## Verification

```bash
npm run typecheck
npm run test:visuals
npm run test:visual-references
npm run test:visual-refresh
npm run test:memory-safety
npm run test:creative-memory
npm run build
```

Regression tests use temporary directories and mocked provider responses. They do not consume API credits or mutate the archive. Reference tests cover pagination, curation/type filters, unsafe URLs, cache/pinning, repeat selection and fallbacks. Provider tests cover structured concepts, actual multipart input, source-cache invalidation, blank output, forced-replacement preservation and transient/billing error distinctions.

## API references

- [OpenAI image edits](https://developers.openai.com/api/reference/resources/images/methods/edit)
- [OpenAI image prompting](https://developers.openai.com/api/docs/guides/image-prompting)
- [Are.na v3 channel contents](https://www.are.na/developers/explore/channel/contents)
