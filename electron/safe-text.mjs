const HAS_CONTROL_CHAR = /\p{Cc}/u;
const CONTROL_CHARS = /\p{Cc}/gu;
const CONTROL_CHAR_RUN = /\p{Cc}+/gu;

export function hasControlChars(value) {
  return HAS_CONTROL_CHAR.test(value);
}

export function hasControlCharsExceptNewline(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x0a) continue;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

export function isSafeText(value, max) {
  return typeof value === "string" && value.length > 0 && value.length <= max && !HAS_CONTROL_CHAR.test(value);
}

export function stripControlChars(value, replacement = "") {
  return value.replace(CONTROL_CHARS, replacement);
}

export function replaceControlRuns(value, replacement = " ") {
  return value.replace(CONTROL_CHAR_RUN, replacement);
}
