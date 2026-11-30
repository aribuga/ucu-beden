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

Poem visuals are abstract by design. The prompt should use:

- mood sentence,
- dominant mood,
- selected memory residue that is safe to surface visually,
- source digest cues related to esthetic tone, rhythm, attention, and sentence movement.

Poem visuals should not literally illustrate the poem line by line. Direct home/place/walk surfaces such as room, couch, bed, table, window, rug, street, park, apartment, route, or neighborhood should not become the main motif. They may be translated into atmosphere, pressure, rhythm, fatigue, attention shift, or associative texture.

Generated images must stay text-free. Poem titles, poem lines, captions, handwriting, labels, logos, watermarks, UI text, fake alphabets, and glyph-like marks are explicitly excluded from visual prompts and negative prompts.

Use one recognizable silhouette, one secondary form and broad color transitions. Keep a quiet region and a readable contrast between the forms.

Dream visuals can be stranger and more symbolic, but still avoid raw source text and direct reuse of poem surfaces.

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

For an explicitly reviewed published text, supply `--reviewed` with one kind and the same start and end date. This also accepts a surface warning when the language check passed. Backfill reuses the stored visual brief and makes no text generation calls.

Scheduled morning and night workflows limit historical backfill to four attempts per run to avoid an unexpected cost burst.

For a reviewed archive release, include `[publish-only]` in the merge commit message. The main push then builds and deploys the committed files without generating text or requesting more images.
