"use client";

export type StorageViewMode = "plan" | "3d";

export function StorageViewModeToggle({
  value,
  onChange,
  label,
  planLabel,
  threeDLabel,
}: {
  readonly value: StorageViewMode;
  readonly onChange: (value: StorageViewMode) => void;
  readonly label: string;
  readonly planLabel: string;
  readonly threeDLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-lg border border-border bg-background p-0.5"
    >
      <button
        type="button"
        aria-label={planLabel}
        title={planLabel}
        aria-pressed={value === "plan"}
        onClick={() => onChange("plan")}
        className="min-h-12 rounded-md px-3 text-xs font-medium text-muted transition-colors hover:text-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-accent-surface aria-pressed:text-link motion-reduce:transition-none"
      >
        2D
      </button>
      <button
        type="button"
        aria-label={threeDLabel}
        title={threeDLabel}
        aria-pressed={value === "3d"}
        onClick={() => onChange("3d")}
        className="min-h-12 rounded-md px-3 text-xs font-medium text-muted transition-colors hover:text-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-accent-surface aria-pressed:text-link motion-reduce:transition-none"
      >
        3D
      </button>
    </div>
  );
}
