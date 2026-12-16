import { describe, expect, it } from "vitest";
import { hasControlChars, hasControlCharsExceptLines, replaceControlAndBidiRuns, stripControlAndBidiChars, stripControlChars } from "./control-chars.ts";

describe("control-chars", () => {
  it("detects and strips ASCII and C1 control characters", () => {
    expect(hasControlChars("plain text")).toBe(false);
    expect(hasControlChars("bad\u0007bell")).toBe(true);
    expect(stripControlChars("a\u0000b\u001fc\u007fd")).toBe("abcd");
  });

  it("allows tab, CR, and LF while rejecting other control characters in multiline text", () => {
    expect(hasControlCharsExceptLines("line 1\n\tline 2\r\n")).toBe(false);
    expect(hasControlCharsExceptLines("bad\u0007bell")).toBe(true);
    expect(hasControlCharsExceptLines("bad\u007fdel")).toBe(true);
    expect(hasControlCharsExceptLines("bad\u0085nel")).toBe(true);
  });

  it("strips and collapses bidi override characters alongside control characters", () => {
    expect(stripControlAndBidiChars("hi\u202eworld\u2066!")).toBe("hiworld!");
    expect(replaceControlAndBidiRuns("a\u0000\u202eb", " ")).toBe("a b");
  });
});
