/**
 * Background colours for the initials avatar.
 *
 * A fixed palette rather than a random hex: an arbitrary colour lands on white
 * text often enough to be unreadable, and there is no UI to fix a bad draw.
 * Every entry here clears WCAG AA against white at the ~600-700 lightness these
 * sit at, and each is distinguishable from the others at 20px.
 *
 * Order is not meaningful, but the values are: they are stored on the user row,
 * so removing one leaves existing users pointing at a colour no longer in the
 * list. Add freely, replace with care.
 */
export const AVATAR_COLORS = [
  '#B4436C', // rose
  '#C2410C', // orange
  '#A16207', // amber
  '#4D7C0F', // lime
  '#15803D', // green
  '#0F766E', // teal
  '#0369A1', // sky
  '#4338CA', // indigo
  '#7E22CE', // purple
  '#BE185D', // pink
] as const;

export type AvatarColor = (typeof AVATAR_COLORS)[number];

/**
 * The colour a new account gets. Random rather than derived from the user id,
 * so two accounts created together do not have to be told apart by a hash.
 */
export function randomAvatarColor(): AvatarColor {
  return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
}
