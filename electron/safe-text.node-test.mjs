import assert from "node:assert/strict";
import test from "node:test";
import { hasControlChars, hasControlCharsExceptNewline, isSafeText, replaceControlRuns, stripControlChars } from "./safe-text.mjs";

test("detects, strips, and collapses control characters", () => {
  assert.equal(hasControlChars("Sales desk"), false);
  assert.equal(hasControlChars("Sales\u0007desk"), true);
  assert.equal(hasControlChars("Sales\u007fdesk"), true);
  assert.equal(stripControlChars("a\u0000b\u001fc", " "), "a b c");
  assert.equal(replaceControlRuns("a\u0000\u0007b", " "), "a b");
});

test("enforces single-line safeText bounds and newline-only release notes policy", () => {
  assert.equal(isSafeText("hello", 10), true);
  assert.equal(isSafeText("", 10), false);
  assert.equal(isSafeText("123456", 5), false);
  assert.equal(isSafeText("hi\nthere", 20), false);
  assert.equal(hasControlCharsExceptNewline("line 1\nline 2"), false);
  assert.equal(hasControlCharsExceptNewline("tab\there"), true);
  assert.equal(hasControlCharsExceptNewline("cr\rhere"), true);
});
