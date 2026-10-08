/**
 * Colours for board tags, and the one rule that keeps them readable.
 *
 * A tag stores only its background. Anything drawn on top — the label, a
 * remove button — is derived from that here rather than stored alongside it,
 * so a colour the user types by hand is as safe as one they picked from the
 * swatches below.
 */

/**
 * The swatches offered when naming a tag. Deliberately a starting point, not a
 * closed set: the stored value is a hex string, so a board that wants its own
 * colour can type one and nothing here has to know about it.
 *
 * Mid-tone rather than pastel. These are read at chip size against both a
 * white and a near-black page, and a pale fill disappears into the light one.
 */
export const TAG_COLORS = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#84cc16",
  "#10b981",
  "#14b8a6",
  "#06b6d4",
  "#3b82f6",
  "#6366f1",
  "#7c3aed",
  "#d946ef",
  "#ec4899",
  "#64748b",
  "#78716c",
] as const;

/** What a new tag starts as, so the dialog never opens on an empty swatch. */
export const DEFAULT_TAG_COLOR = TAG_COLORS[9];

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

/**
 * Perceived lightness of a hex colour, 0 (black) to 1 (white).
 *
 * sRGB is gamma-encoded, so the channels are linearised before they are
 * weighted — averaging the raw bytes instead would call a saturated blue and a
 * saturated yellow equally light, and put white text on the yellow.
 */
function luminance(hex: string): number {
  const channel = (byte: number) => {
    const v = byte / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const r = channel(parseInt(hex.slice(1, 3), 16));
  const g = channel(parseInt(hex.slice(3, 5), 16));
  const b = channel(parseInt(hex.slice(5, 7), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Black or white, whichever reads better on the given background.
 *
 * The threshold is 0.45 rather than the midpoint: white text on a mid-tone
 * holds up better than black does, so the handover belongs slightly into the
 * light half. An unparseable colour falls back to white, matching the neutral
 * fill `chipStyle` uses for the same case.
 */
export function readableTextColor(background: string): string {
  if (!isHexColor(background)) return "#ffffff";
  return luminance(background) > 0.45 ? "#111827" : "#ffffff";
}

/**
 * The inline style for a tag chip. Inline rather than a Tailwind class because
 * the colour is data — it comes from the database, and no build step can know
 * the set of values in advance.
 */
export function chipStyle(color: string): {
  backgroundColor: string;
  color: string;
} {
  const background = isHexColor(color) ? color : "#64748b";
  return { backgroundColor: background, color: readableTextColor(background) };
}
