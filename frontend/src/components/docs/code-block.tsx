"use client";

import { useState } from "react";
import { CheckIcon, ClipboardIcon } from "@heroicons/react/24/outline";

/**
 * Code surfaces stay dark in both themes — a terminal that turns white reads as
 * a quote, not a terminal. Borders are hard-coded against the dark fill for the
 * same reason: the themed `border` token would fight it in light mode.
 */
const SURFACE = "bg-[#0b0b0e]";
const HAIRLINE = "border-white/10";

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      onClick={handleCopy}
      aria-label={copied ? "Copied" : "Copy to clipboard"}
      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-100"
    >
      {copied ? (
        <>
          <CheckIcon aria-hidden="true" className="size-3 text-emerald-400" />
          Copied
        </>
      ) : (
        <>
          <ClipboardIcon aria-hidden="true" className="size-3" />
          Copy
        </>
      )}
    </button>
  );
}

export function CommandBlock({
  command,
  label,
}: {
  command: string;
  label?: string;
}) {
  return (
    <div className={`my-3 overflow-hidden rounded-lg border ${HAIRLINE} ${SURFACE}`}>
      <div
        className={`flex items-center justify-between border-b ${HAIRLINE} px-3 py-1.5`}
      >
        <span className="font-mono text-[11px] text-zinc-500">
          {label ?? "terminal"}
        </span>
        <CopyButton value={command} />
      </div>
      <pre className="overflow-x-auto whitespace-pre px-3 py-2.5 font-mono text-[13px] leading-relaxed text-zinc-100">
        <code>{command}</code>
      </pre>
    </div>
  );
}

export type TerminalLine =
  /** Something the user types. Rendered with a prompt marker. */
  | { kind: "input"; text: string }
  /** Plain agent output. */
  | { kind: "output"; text: string }
  /** A successful result worth catching the eye. */
  | { kind: "success"; text: string }
  /** Secondary detail — paths, counts, timings. */
  | { kind: "muted"; text: string }
  /** Vertical breathing room between exchanges. */
  | { kind: "blank" };

const lineStyles: Record<Exclude<TerminalLine["kind"], "blank">, string> = {
  input: "text-zinc-100",
  output: "text-zinc-300",
  success: "text-emerald-400",
  muted: "text-zinc-500",
};

/**
 * A framed transcript of a real run. Used where showing the exchange explains
 * more than prose does — the hero, and the tail of the install flow.
 */
export function TerminalBlock({
  title,
  lines,
  className = "",
}: {
  title?: string;
  lines: TerminalLine[];
  className?: string;
}) {
  return (
    <div
      className={`overflow-hidden rounded-xl border ${HAIRLINE} ${SURFACE} shadow-xl shadow-black/20 ${className}`}
    >
      <div
        className={`flex items-center gap-2 border-b ${HAIRLINE} px-3.5 py-2.5`}
      >
        <span className="flex gap-1.5" aria-hidden="true">
          <span className="size-2.5 rounded-full bg-[#ff5f57]" />
          <span className="size-2.5 rounded-full bg-[#febc2e]" />
          <span className="size-2.5 rounded-full bg-[#28c840]" />
        </span>
        {title && (
          <span className="ml-1.5 font-mono text-[11px] text-zinc-500">
            {title}
          </span>
        )}
      </div>
      <div className="overflow-x-auto px-4 py-3.5">
        <pre className="font-mono text-[12.5px] leading-[1.75] md:text-[13px]">
          <code>
            {lines.map((line, index) => {
              if (line.kind === "blank") {
                return <div key={index} className="h-3" aria-hidden="true" />;
              }
              return (
                <div key={index} className={lineStyles[line.kind]}>
                  {line.kind === "input" && (
                    <span className="select-none text-accent">{"> "}</span>
                  )}
                  {line.text}
                </div>
              );
            })}
          </code>
        </pre>
      </div>
    </div>
  );
}
