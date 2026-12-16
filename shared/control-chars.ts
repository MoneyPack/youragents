const HAS_CONTROL_CHAR = /\p{Cc}/u;
const CONTROL_CHARS = /\p{Cc}/gu;
const CONTROL_AND_BIDI_CHARS = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;
const CONTROL_AND_BIDI_RUN = /[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu;

export function hasControlChars(text: string): boolean {
  return HAS_CONTROL_CHAR.test(text);
}

/** True when `text` contains any control character other than `\t`, `\r`, or `\n`. */
export function hasControlCharsExceptLines(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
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
