/**
 * The Claude sunburst mark, drawn as spokes so it inherits `currentColor` and
 * stays legible at the 12px the comment byline uses.
 *
 * Hand-drawn approximation — drop the official SVG in here if you get one.
 */
export function ClaudeIcon({ className }: { className?: string }) {
  // Irregular spoke lengths are what make the mark read as Claude's rather
  // than as a generic asterisk.
  const spokes = [
    { angle: 0, length: 6.4 },
    { angle: 32, length: 5.1 },
    { angle: 64, length: 6.6 },
    { angle: 96, length: 5.3 },
    { angle: 128, length: 6.3 },
    { angle: 160, length: 5.0 },
    { angle: 192, length: 6.5 },
    { angle: 224, length: 5.2 },
    { angle: 256, length: 6.2 },
    { angle: 288, length: 5.4 },
    { angle: 320, length: 6.6 },
  ];

  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {spokes.map(({ angle, length }) => {
        const radians = (angle * Math.PI) / 180;
        return (
          <line
            key={angle}
            x1={8}
            y1={8}
            x2={8 + Math.cos(radians) * length}
            y2={8 + Math.sin(radians) * length}
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}
