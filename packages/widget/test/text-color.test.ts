import { describe, expect, it } from "vitest";
import { textColorOn } from "../src/text-color.js";

const WHITE = "#FFFFFF";
const DARK = "#151D2E";

// Written apart from the code under test, after the WCAG definition.
function contrast(a: string, b: string): number {
  const luminance = (color: string) => {
    const [red, green, blue] = [1, 3, 5].map((start) => {
      const channel = parseInt(color.slice(start, start + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

describe("textColorOn", () => {
  it.each(["#232B3B", "#000000", "#232b3b"])("is white on %s", (color) => {
    expect(textColorOn(color)).toBe(WHITE);
  });

  it.each(["#FFFFFF", "#FFD400", "#ffd400"])("is dark on %s", (color) => {
    expect(textColorOn(color)).toBe(DARK);
  });

  it.each([
    ...["#FF0000", "#00FF00", "#0000FF", "#FFFF00", "#00FFFF", "#FF00FF", "#808080", "#C0C0C0", "#800000", "#008000"],
    ...["#000080", "#E91E63", "#FF9800", "#4F46E5", "#0EA5E9", "#10B981", "#F5F0E6", "#1A1A1A", "#7C5CFF", "#B45309"],
  ])("gives the more legible text on %s", (color) => {
    const chosen = textColorOn(color);
    const other = chosen === WHITE ? DARK : WHITE;
    expect(contrast(color, chosen)).toBeGreaterThanOrEqual(contrast(color, other));
    // The two are equally legible at about 4.1:1, so no colour does worse than that.
    expect(contrast(color, chosen)).toBeGreaterThan(4.1);
  });

  it("has a contrast of at least 4.5:1 on very light and very dark colours", () => {
    for (const color of ["#FFFFFF", "#FFFDE7", "#F5F0E6", "#FFD400", "#000000", "#1A1A1A", "#000080", "#232B3B"]) {
      expect(contrast(color, textColorOn(color))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
