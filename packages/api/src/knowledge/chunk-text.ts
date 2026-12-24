import { cutTitle } from "../common/text/cut-title.js";
import type { PassageDraft } from "./knowledge-types.js";

export const MAX_PASSAGE_CHARACTERS = 1_200;

export interface TextSection {
  heading: string;
  text: string;
}

/** A stretch of text that is kept whole, and what joins it to the one before. */
interface Unit {
  text: string;
  separator: string;
}

/**
 * Cuts sections into passages of at most `maxCharacters`: at paragraph ends, in a longer paragraph at sentence and
 * line ends, and in a longer sentence between words. A passage that occurs twice is returned once. Titles and headings
 * are cut to 200 characters.
 */
export function chunkText(
  input: { pageTitle: string; pageUrl?: string; sections: TextSection[] },
  maxCharacters = MAX_PASSAGE_CHARACTERS,
): PassageDraft[] {
  const { pageUrl } = input;
  const pageTitle = cutTitle(input.pageTitle);
  const passages = new Map<string, PassageDraft>();
  for (const { heading: fullHeading, text } of input.sections) {
    const heading = cutTitle(fullHeading);
    for (const content of pack(splitIntoUnits(text, maxCharacters), maxCharacters)) {
      passages.set(JSON.stringify([heading, content]), { pageTitle, pageUrl, heading, content });
    }
  }
  return [...passages.values()];
}

/** Plain text in which a line starting with `#` is a heading. */
export function sectionsFromPlainText(text: string): TextSection[] {
  const sections: Array<{ heading: string; lines: string[] }> = [{ heading: "", lines: [] }];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("#")) sections.push({ heading: line.replace(/^#+/, "").trim(), lines: [] });
    else sections.at(-1)!.lines.push(line);
  }
  return sections
    .map(({ heading, lines }) => ({ heading, text: lines.join("\n").trim() }))
    .filter((section) => section.heading || section.text);
}

function splitIntoUnits(text: string, maxCharacters: number): Unit[] {
  const units: Unit[] = [];
  for (const paragraph of text.split(/\n\s*\n/)) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    if (trimmed.length <= maxCharacters) {
      units.push({ text: trimmed, separator: "\n\n" });
      continue;
    }
    // The captured separators are kept, so that a list stays a list.
    const parts = trimmed.split(/(\s*\n\s*|(?<=[.!?])\s+)/);
    for (let index = 0; index < parts.length; index += 2) {
      const separator = index === 0 ? "\n\n" : parts[index - 1].includes("\n") ? "\n" : " ";
      cutBetweenWords(parts[index], maxCharacters).forEach((piece, position) => {
        units.push({ text: piece, separator: position === 0 ? separator : " " });
      });
    }
  }
  return units;
}

function cutBetweenWords(sentence: string, maxCharacters: number): string[] {
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > maxCharacters) {
    const space = rest.lastIndexOf(" ", maxCharacters);
    const end = space > 0 ? space : maxCharacters;
    pieces.push(rest.slice(0, end).trimEnd());
    rest = rest.slice(end).trimStart();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

function pack(units: Unit[], maxCharacters: number): string[] {
  const contents: string[] = [];
  let current = "";
  for (const { text, separator } of units) {
    const joined = current ? `${current}${separator}${text}` : text;
    if (joined.length <= maxCharacters) {
      current = joined;
      continue;
    }
    contents.push(current);
    current = text;
  }
  if (current) contents.push(current);
  return contents;
}
