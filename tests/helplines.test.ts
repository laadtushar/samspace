import { describe, expect, it } from "vitest";
import { VANDREVALA, withCurrentHelplines } from "@/lib/helplines";
import { fillDeep, rateValues } from "@/lib/tokens";

describe("a retired helpline number", () => {
  it("is replaced however it was typed", () => {
    for (const old of ["1860-2662-345", "1860 2662 345", "18602662345", "1860\u00a02662\u00a0345"]) {
      expect(withCurrentHelplines(`Call ${old} now`), old).toBe(
        `Call ${VANDREVALA.number} now`
      );
    }
  });

  it("stays a dialable link", () => {
    expect(withCurrentHelplines("[call](tel:1860-2662-345)")).toBe(
      "[call](tel:+919999666555)"
    );
  });

  it("is replaced on the way to a reader, in stored content of any shape", () => {
    const stored = {
      content: "Vandrevala 1860-2662-345, fees {{rate.range}}",
      helplines: [{ number: "1860-2662-345" }],
    };
    expect(fillDeep(stored, rateValues(["₹800", "₹1000"]))).toEqual({
      content: `Vandrevala ${VANDREVALA.number}, fees ₹800–₹1000`,
      helplines: [{ number: VANDREVALA.number }],
    });
  });

  it("leaves other numbers alone", () => {
    const text = "iCall 9152987821, or +91 9999 666 555, order 1860266";
    expect(withCurrentHelplines(text)).toBe(text);
  });
});
