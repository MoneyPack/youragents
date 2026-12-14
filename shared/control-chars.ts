const CONTROL_CHARS = /[\p{Cc}]/gu;
const CONTROL_AND_BIDI_CHARS = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;
const CONTROL_AND_BIDI_RUN = /[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu;

export function hasControlChars(text: string): boolean {
  CONTROL_CHARS.lastIndex = 0;
  return CONTROL_CHARS.test(text);
}

export function stripControlChars(text: string, replacement = ""): string {
  return text.replace(CONTROL_CHARS, replacement);
}

export function stripControlAndBidiChars(text: string, replacement = ""): string {
  return text.replace(CONTROL_AND_BIDI_CHARS, replacement);
}

export function replaceControlAndBidiRuns(text: string, replacement = " "): string {
  return text.replace(CONTROL_AND_BIDI_RUN, replacement);
}
