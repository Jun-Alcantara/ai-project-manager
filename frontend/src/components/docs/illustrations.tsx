/**
 * Hand-drawn SVG artwork for the docs site.
 *
 * These are components rather than files in /public so they can paint from the
 * theme tokens (--surface, --border, --accent …) and follow light/dark without
 * shipping two copies of every asset. Terminal surfaces are the exception: they
 * stay dark in both themes, matching the code blocks elsewhere on the page.
 */

const MONO = "var(--font-geist-mono), ui-monospace, monospace";
const SANS = "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif";

/* -------------------------------------------------------------------------- */
/*  The co-working floor                                                       */
/* -------------------------------------------------------------------------- */

/**
 * One seated silhouette. The head sits above the monitor line (y=290) and the
 * shoulders disappear behind it, which is what reads as "sitting at a desk".
 */
function Figure({ x, fill }: { x: number; fill: string }) {
  return (
    <g fill={fill}>
      <circle cx={x} cy={266} r={19} opacity={0.9} />
      <path
        d={`M${x - 40},352 C${x - 40},318 ${x - 22},302 ${x},302 C${x + 22},302 ${x + 40},318 ${x + 40},352 Z`}
        opacity={0.75}
      />
    </g>
  );
}

/** A monitor seen from behind, standing on the desk in front of a figure. */
function MonitorBack({ x }: { x: number }) {
  return (
    <g>
      <rect
        x={x - 68}
        y={290}
        width={136}
        height={52}
        rx={7}
        fill="var(--surface)"
        stroke="var(--border)"
        strokeWidth={2}
      />
      <rect
        x={x - 10}
        y={312}
        width={20}
        height={4}
        rx={2}
        fill="var(--border)"
      />
      <rect x={x - 7} y={342} width={14} height={10} fill="var(--border)" />
    </g>
  );
}

/** A sticky note on the wall board. */
function BoardCard({
  x,
  y,
  highlight = false,
}: {
  x: number;
  y: number;
  highlight?: boolean;
}) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={142}
        height={36}
        rx={6}
        fill={highlight ? "var(--accent-soft)" : "var(--surface-secondary)"}
        stroke={highlight ? "var(--accent)" : "var(--border)"}
        strokeWidth={highlight ? 2 : 1.5}
      />
      <rect
        x={x + 10}
        y={y + 10}
        width={highlight ? 46 : 34}
        height={6}
        rx={3}
        fill="var(--accent)"
        opacity={highlight ? 0.9 : 0.45}
      />
      <rect
        x={x + 10}
        y={y + 22}
        width={96}
        height={5}
        rx={2.5}
        fill="var(--muted)"
        opacity={0.4}
      />
    </g>
  );
}

export function CoworkingIllustration({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 1200 480"
      role="img"
      aria-labelledby="coworking-title"
      className={className}
      preserveAspectRatio="xMidYMax meet"
    >
      <title id="coworking-title">
        A co-working floor: four people at a shared desk, with the team&apos;s
        kanban board on the wall behind them.
      </title>

      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--warning)" stopOpacity="0.12" />
        </linearGradient>
        <linearGradient id="lampGlow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--warning)" stopOpacity="0.3" />
          <stop offset="100%" stopColor="var(--warning)" stopOpacity="0" />
        </linearGradient>
        <clipPath id="paneLeft">
          <rect x="70" y="70" width="200" height="160" rx="6" />
        </clipPath>
        <clipPath id="paneRight">
          <rect x="930" y="70" width="200" height="160" rx="6" />
        </clipPath>
      </defs>

      {/* Room shell */}
      <rect x="0" y="0" width="1200" height="392" fill="var(--surface-secondary)" />
      <rect x="0" y="392" width="1200" height="88" fill="var(--surface-tertiary)" />
      <line
        x1="0"
        y1="392"
        x2="1200"
        y2="392"
        stroke="var(--border)"
        strokeWidth="2"
      />

      {/* Windows */}
      {[
        { x: 70, clip: "url(#paneLeft)" },
        { x: 930, clip: "url(#paneRight)" },
      ].map((pane) => (
        <g key={pane.x}>
          <rect
            x={pane.x}
            y={70}
            width={200}
            height={160}
            rx={6}
            fill="url(#sky)"
          />
          <g clipPath={pane.clip} fill="var(--muted)" opacity="0.25">
            <rect x={pane.x + 12} y={168} width={34} height={62} />
            <rect x={pane.x + 54} y={140} width={26} height={90} />
            <rect x={pane.x + 88} y={182} width={40} height={48} />
            <rect x={pane.x + 136} y={152} width={30} height={78} />
            <rect x={pane.x + 172} y={192} width={26} height={38} />
          </g>
          <rect
            x={pane.x}
            y={70}
            width={200}
            height={160}
            rx={6}
            fill="none"
            stroke="var(--border)"
            strokeWidth="3"
          />
          <line
            x1={pane.x + 100}
            y1={70}
            x2={pane.x + 100}
            y2={230}
            stroke="var(--border)"
            strokeWidth="2"
          />
          <line
            x1={pane.x}
            y1={150}
            x2={pane.x + 200}
            y2={150}
            stroke="var(--border)"
            strokeWidth="2"
          />
        </g>
      ))}

      {/* Pendant lamps — hung in the gaps so the cones miss the windows */}
      {[310, 890].map((x) => (
        <g key={x}>
          <line
            x1={x}
            y1={0}
            x2={x}
            y2={34}
            stroke="var(--border)"
            strokeWidth="2"
          />
          <path
            d={`M${x - 24},62 L${x - 9},34 L${x + 9},34 L${x + 24},62 Z`}
            fill="var(--muted)"
            opacity="0.5"
          />
          <path
            d={`M${x - 24},62 L${x - 40},248 L${x + 40},248 L${x + 24},62 Z`}
            fill="url(#lampGlow)"
          />
        </g>
      ))}

      {/* The team's board, on the wall */}
      <rect
        x="350"
        y="44"
        width="500"
        height="200"
        rx="12"
        fill="var(--surface)"
        stroke="var(--border)"
        strokeWidth="2"
      />
      <rect
        x="372"
        y="62"
        width="118"
        height="9"
        rx="4.5"
        fill="var(--muted)"
        opacity="0.45"
      />
      <circle cx="820" cy="66" r="5" fill="var(--success)" opacity="0.7" />
      {[372, 538, 704].map((cx, column) => (
        <g key={cx}>
          <rect
            x={cx}
            y={88}
            width={72}
            height={8}
            rx={4}
            fill="var(--muted)"
            opacity="0.4"
          />
          {[0, 1, 2].slice(0, 3 - column).map((row) => (
            <BoardCard
              key={row}
              x={cx}
              y={106 + row * 45}
              highlight={column === 1 && row === 0}
            />
          ))}
        </g>
      ))}

      {/* People, each behind their own monitor */}
      <Figure x={250} fill="var(--accent)" />
      <Figure x={470} fill="var(--muted)" />
      <Figure x={730} fill="var(--success)" />
      <Figure x={950} fill="var(--warning)" />

      {/* Desk */}
      <MonitorBack x={250} />
      <MonitorBack x={470} />
      <MonitorBack x={730} />
      <MonitorBack x={950} />
      <rect
        x="60"
        y="352"
        width="1080"
        height="14"
        rx="5"
        fill="var(--surface)"
        stroke="var(--border)"
        strokeWidth="2"
      />
      {[150, 1050].map((x) => (
        <rect
          key={x}
          x={x}
          y={366}
          width="8"
          height="64"
          rx="3"
          fill="var(--border)"
        />
      ))}

      {/* Desk clutter */}
      <g>
        {/* Mug */}
        <rect
          x="150"
          y="330"
          width="24"
          height="22"
          rx="4"
          fill="var(--danger)"
          opacity="0.7"
        />
        <path
          d="M174,336 a7,7 0 0 1 0,12"
          fill="none"
          stroke="var(--danger)"
          strokeWidth="3"
          opacity="0.7"
        />
        {/* Laptop, lid open */}
        <path
          d="M1020,352 L1032,306 L1086,306 L1074,352 Z"
          fill="var(--surface)"
          stroke="var(--border)"
          strokeWidth="2"
        />
        {/* Potted plant */}
        <path
          d="M1096,352 l6,-26 h28 l6,26 Z"
          fill="var(--warning)"
          opacity="0.55"
        />
        <path
          d="M1116,326 C1116,300 1100,296 1094,282 C1114,286 1120,300 1120,314 C1124,298 1136,290 1148,288 C1140,302 1130,312 1120,326 Z"
          fill="var(--success)"
          opacity="0.65"
        />
      </g>

      {/* Floor shadows */}
      <ellipse cx="600" cy="434" rx="470" ry="10" fill="var(--border)" opacity="0.5" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*  Agents collaborating around one ticket                                     */
/* -------------------------------------------------------------------------- */

type TerminalProps = {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  lines: { width: number; accent?: boolean }[];
};

function TerminalWindow({ x, y, width, height, label, lines }: TerminalProps) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={12}
        fill="#0b0b0e"
        stroke="rgba(255,255,255,0.12)"
        strokeWidth={1.5}
      />
      <line
        x1={x}
        y1={y + 32}
        x2={x + width}
        y2={y + 32}
        stroke="rgba(255,255,255,0.12)"
        strokeWidth={1.5}
      />
      <circle cx={x + 18} cy={y + 16} r={4} fill="#ff5f57" />
      <circle cx={x + 32} cy={y + 16} r={4} fill="#febc2e" />
      <circle cx={x + 46} cy={y + 16} r={4} fill="#28c840" />
      <text
        x={x + 62}
        y={y + 20}
        fontFamily={MONO}
        fontSize="11"
        fill="#71717a"
      >
        {label}
      </text>
      {lines.map((line, index) => (
        <rect
          key={index}
          x={x + 18}
          y={y + 50 + index * 18}
          width={line.width}
          height={7}
          rx={3.5}
          fill={line.accent ? "var(--accent)" : "#3f3f46"}
          opacity={line.accent ? 0.85 : 1}
        />
      ))}
    </g>
  );
}

export function AgentsCollaboratingIllustration({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 1200 560"
      role="img"
      aria-labelledby="agents-title"
      className={className}
    >
      <title id="agents-title">
        Three agents on separate machines working from one shared ticket,
        APRAS-041.
      </title>

      <defs>
        <marker
          id="arrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L10,5 L0,10 Z" fill="var(--accent)" opacity="0.6" />
        </marker>
        <radialGradient id="cardGlow">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.16" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="600" cy="286" rx="330" ry="220" fill="url(#cardGlow)" />

      {/* Connectors. Double-ended: every machine both reads and writes the card. */}
      <g
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2"
        strokeDasharray="7 7"
        opacity="0.55"
        markerStart="url(#arrow)"
        markerEnd="url(#arrow)"
      >
        <path d="M300,190 C380,190 400,236 430,254" />
        <path d="M900,190 C820,190 800,236 770,254" />
        <path d="M600,452 C600,420 600,404 600,382" />
      </g>

      {/* The shared ticket */}
      <rect
        x="430"
        y="196"
        width="340"
        height="176"
        rx="16"
        fill="var(--surface)"
        stroke="var(--accent)"
        strokeWidth="2.5"
      />
      <rect x="452" y="220" width="92" height="22" rx="11" fill="var(--accent)" />
      <text
        x="498"
        y="235"
        textAnchor="middle"
        fontFamily={MONO}
        fontSize="12"
        fontWeight="600"
        fill="var(--accent-foreground)"
      >
        APRAS-041
      </text>
      <text
        x="452"
        y="278"
        fontFamily={SANS}
        fontSize="17"
        fontWeight="600"
        fill="var(--foreground)"
      >
        Rate-limit the public API
      </text>
      <text x="452" y="304" fontFamily={SANS} fontSize="12.5" fill="var(--muted)">
        9 acceptance criteria · 0 open questions
      </text>
      <rect
        x="452"
        y="322"
        width="228"
        height="26"
        rx="8"
        fill="var(--surface-secondary)"
        stroke="var(--border)"
        strokeWidth="1.5"
      />
      <text x="466" y="339" fontFamily={MONO} fontSize="11" fill="var(--muted)">
        feature/apras-041-rate-limit
      </text>
      <circle cx="700" cy="335" r="5" fill="var(--success)" />

      {/* The machines */}
      <TerminalWindow
        x={60}
        y={80}
        width={240}
        height={150}
        label="you"
        lines={[
          { width: 150, accent: true },
          { width: 108 },
          { width: 176 },
          { width: 92 },
        ]}
      />
      <TerminalWindow
        x={900}
        y={80}
        width={240}
        height={150}
        label="teammate"
        lines={[
          { width: 132, accent: true },
          { width: 176 },
          { width: 96 },
          { width: 148 },
        ]}
      />
      <TerminalWindow
        x={480}
        y={452}
        width={240}
        height={92}
        label="another repo"
        lines={[{ width: 158, accent: true }, { width: 108 }]}
      />

      {/* Who is behind each machine */}
      {[
        { x: 180, y: 258, fill: "var(--accent)", label: "Your agent" },
        { x: 1020, y: 258, fill: "var(--success)", label: "Their agent" },
      ].map((seat) => (
        <g key={seat.label}>
          <circle cx={seat.x} cy={seat.y} r={13} fill={seat.fill} opacity={0.9} />
          <path
            d={`M${seat.x - 22},${seat.y + 34} C${seat.x - 22},${seat.y + 16} ${seat.x - 12},${seat.y + 8} ${seat.x},${seat.y + 8} C${seat.x + 12},${seat.y + 8} ${seat.x + 22},${seat.y + 16} ${seat.x + 22},${seat.y + 34} Z`}
            fill={seat.fill}
            opacity={0.55}
          />
          <text
            x={seat.x}
            y={seat.y + 58}
            textAnchor="middle"
            fontFamily={SANS}
            fontSize="13"
            fill="var(--muted)"
          >
            {seat.label}
          </text>
        </g>
      ))}
    </svg>
  );
}
