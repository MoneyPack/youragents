import { describe, expect, it } from "vitest";
import { hasControlChars, replaceControlAndBidiRuns, stripControlAndBidiChars, stripControlChars } from "./control-chars.ts";

describe("control-chars", () => {
  it("detects and strips ASCII and C1 control characters", () => {
    expect(hasControlChars("plain text")).toBe(false);
    expect(hasControlChars("bad\u0007bell")).toBe(true);
    expect(stripControlChars("a\u0000b\u001fc\u007fd")).toBe("abcd");
  });

  it("strips and collapses bidi override characters alongside control characters", () => {
    expect(stripControlAndBidiChars("hi\u202eworld\u2066!")).toBe("hiworld!");
    expect(replaceControlAndBidiRuns("a\u0000\u202eb", " ")).toBe("a b");
  });
});
