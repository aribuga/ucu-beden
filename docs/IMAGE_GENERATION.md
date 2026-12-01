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

The default API request and final WebP are both 768×960. Sharp fits the returned image to the final portrait size, preserving the contrast between soft shading and a few sharply defined details.

## Prompt Shape

Poem and dream image prompts are built separately from text-generation prompts.

A text model first reads the complete published Turkish poem or dream. For a poem it follows rhythm and emotional shifts. For a dream it follows the feeling that lingers on waking. It returns one or two short English sentences about the feeling. The image prompt contains only this reading and the shared English airbrush style in a 4:5 frame. The image edits endpoint also receives one WebP board of twelve close-cropped edge, shading and highlight samples. The style uses these for paint handling and asks the model to draw the subject, palette and composition from the feeling. The original literary text is sent only to the reading model. If the reading fails, the image request is skipped.

## Files And Metadata

Generated images are written to:

```txt
public/generated/visuals/YYYY-MM-DD-poem.webp
public/generated/visuals/YYYY-MM-DD-dream.webp
```

Their metadata remains under `data/visuals/`. It records `image_path`, provider, model, API size, final size, quality, format, prompt hash, fallback state, and a short error when needed. A completed reading is saved with a hash of its source so an image retry can reuse it.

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

For an explicitly reviewed published text, supply `--reviewed` with one kind and the same start and end date. This also accepts a surface warning when the language check passed. Backfill reads the published text to extract its feeling when a matching reading is missing. A dry run makes no provider calls.

Scheduled morning and night workflows limit historical backfill to four attempts per run to avoid an unexpected cost burst.

For a reviewed archive release, include `[publish-only]` in the merge commit message. The main push then builds and deploys the committed files without generating text or requesting more images.
