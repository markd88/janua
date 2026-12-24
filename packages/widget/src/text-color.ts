const WHITE = "#FFFFFF";
const DARK = "#151D2E";

/** The text colour that is easier to read on `color`, a `#RRGGBB`: white, or the widget's dark text. */
export function textColorOn(color: string): typeof WHITE | typeof DARK {
  return contrast(color, DARK) > contrast(color, WHITE) ? DARK : WHITE;
}

/** The contrast ratio of WCAG 2, from 1 to 21. */
function contrast(a: string, b: string): number {
  const luminances = [relativeLuminance(a), relativeLuminance(b)];
  return (Math.max(...luminances) + 0.05) / (Math.min(...luminances) + 0.05);
}

function relativeLuminance(color: string): number {
  const channel = (start: number) => {
    const value = parseInt(color.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
