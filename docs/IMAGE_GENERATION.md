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

The reading model receives the complete published Turkish text, plus up to four recent visual scenes for variety. It returns five bounded English fields:

- `feeling`: the particular felt movement, up to 45 words.
- `anchor`: a sensation or relationship that motivates the image, up to 24 words.
- `scene`: one drawable physical proposition, up to 65 words.
- `composition`: crop, scale, quiet space and one tension, up to 35 words.
- `palette`: one dominant field and at most two accents, up to 20 words.

A source hash and concept version let image retries reuse a valid reading. Missing, incomplete, overlong or copied readings do not trigger an image request. The anchor stays in metadata for review; the image prompt uses the feeling, scene, composition, palette and shared paint language. The original literary text is not passed to the image model.

`buildVisualPrompt()` in `src/lib/visualEngine.ts` builds both poem and dream prompts. The shared style emphasizes soft painted volume, uneven fine spray grain, softly lost contours, a few crisp overlaps/highlights and tactile, slightly awkward forms. Painted body fragments are allowed when the scene calls for them. Flat vector shapes, blanket blur and photographic product polish are not the target. Poems hold one suspended physical relationship; dreams may distort a physical rule while retaining the same paint language.

## Curated references

The source channel is [airbrush_style](https://www.are.na/yasin-aribuga/airbrush_style). Its 83-block snapshot on 2026-12-04 contained 82 images and one failed ZIP upload represented as Text. It also mixed soft airbrush, chrome/gel, naive figures and low-poly imagery. Selecting uniformly from all blocks would change the visual identity unpredictably.

`data/settings/visual_style.json` therefore enables 12 distinct reviewed images (13 role entries):

- A poem receives one primary paint reference.
- A dream receives one primary and, when available, a different material reference.
- Low-poly references are not part of the active pool.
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
npm run refresh:visuals -- --request=airbrush-2026-12-04 --dry-run
```

The 23 October–4 December 2026 request pins 84 published texts (42 poems and 42 dreams) by text hash and style version. There are no poem/dream records for 1 December. The first run permits two images for live provider and visual review; increasing `max_items_per_run` preserves the reviewed scope and resumes the same campaign.

Archive illustration is separate from publishing new writing. Legacy mock metadata and historic aesthetic warnings remain unchanged. Every target's actual title and text must still pass current Turkish, source, genetic-copy and self-explanation checks before any paid generation. The review records are in `docs/reviews/visual-refresh-2026-12-04.json`.

The main-only **Refresh published covers** workflow runs when a request is pushed or manually dispatched. It loads the existing Actions secrets and requires verified Are.na references. Each replacement receives a new URL under `public/generated/visuals/refresh-ID/`; the former image is retained. A generated candidate and its image hash are journaled before the visual metadata is switched. Failure, including a provider response that merely preserved the old cover, cannot count as a completed refresh.

The workflow checkpoints each successful image and its metadata to Git. `data/visual_refresh/results/ID.json` makes completed targets reusable without another model call; the same request resumes interrupted candidates. Source, style, metadata and image hashes are checked on resume. Each item has at most three campaign attempts, and a provider failure stops the batch. A failed workflow keeps a recovery artifact and does not deploy. A successful batch can be partial; the result counts distinguish it from the complete campaign. Source poems, dreams, age and memory are never edited by this command.

## Verification

```bash
npm run typecheck
npm run test:visuals
npm run test:visual-references
npm run test:memory-safety
npm run test:creative-memory
npm run build
```

Regression tests use temporary directories and mocked provider responses. They do not consume API credits or mutate the archive. Reference tests cover pagination, curation/type filters, unsafe URLs, cache/pinning, repeat selection and fallbacks. Provider tests cover structured concepts, actual multipart input, source-cache invalidation, blank output, forced-replacement preservation and transient/billing error distinctions.

## API references

- [OpenAI image edits](https://developers.openai.com/api/reference/resources/images/methods/edit)
- [OpenAI image prompting](https://developers.openai.com/api/docs/guides/image-prompting)
- [Are.na v3 channel contents](https://www.are.na/developers/explore/channel/contents)
