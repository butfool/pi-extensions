import { stripVTControlCharacters } from "node:util";

export function displayText(value: string): string {
  return stripVTControlCharacters(value)
    .replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}
