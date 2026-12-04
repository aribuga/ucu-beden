import { listFiles, readTextFile, storagePaths } from "./fileStorage";

function words(text: string): string[] {
  return text.normalize("NFKC").toLocaleLowerCase("tr").match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Private validator input. These lines must never be included in creative prompts. */
export async function readGeneticLines(): Promise<string[]> {
  const files = await listFiles(storagePaths.poemsInput, ".txt");
  const texts = await Promise.all(files.map(readTextFile));
  return [...new Set(texts.flatMap((text) => text.split(/\r?\n/u))
    .map((line) => line.trim()).filter((line) => words(line).length >= 2))];
}

export function geneticCopyMatches(text: string, geneticLines: string[]): string[] {
  const fullText = " " + words(text).join(" ") + " ";
  const outputLines = new Set(text.split(/\r?\n/u).map((line) => words(line).join(" ")));
  return geneticLines.flatMap((line, index) => {
    const tokens = words(line);
    const normalized = tokens.join(" ");
    // Short everyday phrases are only copying when they occupy a complete line.
    // Longer full source lines are caught even if the model changes line breaks.
    const copied = tokens.length >= 4
      ? fullText.includes(" " + normalized + " ")
      : tokens.length >= 2 && outputLines.has(normalized);
    return copied ? ["genetic_line_" + (index + 1)] : [];
  }).slice(0, 12);
}
