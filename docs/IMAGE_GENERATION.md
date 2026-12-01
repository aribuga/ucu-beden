# OpenAI Image Generation

UCU BEDEN keeps deterministic visual metadata for every poem and dream. When `OPENAI_API_KEY` is available, `src/lib/openaiImageProvider.ts` also requests a real image from the OpenAI Images API.

## Environment

```txt
OPENAI_API_KEY=
OPENAI_IMAGE_MODEL=gpt-image-2.6-flare
OPENAI_IMAGE_SIZE=768x960
OPENAI_IMAGE_QUALITY=low
OPENAI_IMAGE_FORMAT=webp
OPENAI_IMAGE_DELAY_MS=1200
```

The default API request and final WebP are both 768×960. Sharp softens the image at 240×300, restores its portrait dimensions, then applies fine monochrome grain.

## Prompt Shape

Poem and dream image prompts are built separately from text-generation prompts.

A poem supplies rhythm and an emotional change between its opening and ending. A dream supplies the relationship between the feeling within the dream and the feeling on waking. The Images generation endpoint receives a text-only JSON request. The prompt combines the published work in its original Turkish, an instruction specific to the poem or dream, and a shared English airbrush style prompt. Each work supplies the subject, palette, lighting and composition. The shared prompt describes sprayed pigment, soft edges and fine grain in a 4:5 frame. Portraits, photographic settings and lettering are excluded.

## Files And Metadata

Generated images are written to:

```txt
public/generated/visuals/YYYY-MM-DD-poem.webp
public/generated/visuals/YYYY-MM-DD-dream.webp
```

Their metadata remains under `data/visuals/`. It records `image_path`, provider, model, API size, final size, quality, format, prompt hash, fallback state, and a short error when needed.

If the API key is missing or image generation fails, poem and dream generation continue. The metadata fallback remains visible and the workflow logs `fallback kept`.

## Historical Backfill

```bash
npm run backfill:visuals
npm run backfill:visuals -- --from=2026-06-01
npm run backfill:visuals -- --images-only
npm run backfill:visuals -- --dry-run --kind=dream --limit=2
npm run backfill:visuals -- --reviewed --dry-run --kind=poem --from=2026-11-28 --to=2026-11-28
```

Automatic backfill selects OpenAI text with passing surface and language validation. Default behavior preserves existing real images and generates only missing/fallback records. `--images-only` skips records without metadata, `--from` limits dates, `--limit` caps the number of records attempted, and `--delay-ms` controls the pause between requests.

For an explicitly reviewed published text, supply `--reviewed` with one kind and the same start and end date. This also accepts a surface warning when the language check passed. Backfill uses the published text and makes no text generation calls.

Scheduled morning and night workflows limit historical backfill to four attempts per run to avoid an unexpected cost burst.

For a reviewed archive release, include `[publish-only]` in the merge commit message. The main push then builds and deploys the committed files without generating text or requesting more images.
