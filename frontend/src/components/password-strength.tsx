"use client";

import { ProgressBar } from "@heroui/react";

type StrengthLevel = 0 | 1 | 2 | 3 | 4;

function getStrength(password: string): { level: StrengthLevel; checks: boolean[] } {
  const checks = [
    password.length >= 8,
    /[A-Z]/.test(password),
    /[0-9]/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ];
  const count = checks.filter(Boolean).length;
  return { level: count as StrengthLevel, checks };
}

const checkLabels = [
  "At least 8 characters",
  "One uppercase letter",
  "One number",
  "One symbol",
];

const strengthLabel: Record<StrengthLevel, string> = {
  0: "Too weak",
  1: "Weak",
  2: "Fair",
  3: "Good",
  4: "Strong",
};

const strengthColor: Record<StrengthLevel, string> = {
  0: "text-danger",
  1: "text-danger",
  2: "text-warning",
  3: "text-success",
  4: "text-success",
};

export function PasswordStrengthIndicator({ password }: { password: string }) {
  if (!password) return null;

  const { level, checks } = getStrength(password);
  const value = (level / 4) * 100;

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <ProgressBar value={value} aria-label="Password strength" className="flex-1">
          <ProgressBar.Track>
            <ProgressBar.Fill />
          </ProgressBar.Track>
        </ProgressBar>
        <span className={`text-xs font-medium ${strengthColor[level]}`}>
          {strengthLabel[level]}
        </span>
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {checks.map((ok, i) => (
          <li key={i} className={ok ? "text-success" : ""}>
            {ok ? "✓" : "○"} {checkLabels[i]}
          </li>
        ))}
      </ul>
    </div>
  );
}
