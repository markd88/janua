/**
 * `text` as searches compare it: without regard to case, in every alphabet, and to how an accent is stored, as part of
 * its letter or as a character after it. The Greek Σ has two small forms, which count as the same letter.
 */
export function toSearchText(text: string): string {
  return text.toLowerCase().normalize("NFC").replaceAll("ς", "σ");
}
