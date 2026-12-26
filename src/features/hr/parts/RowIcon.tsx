import type { LucideIcon } from "lucide-react";

/** An icon as wide as the picture of a person, so every row's words align. */
export function RowIcon({ icon: Icon }: { readonly icon: LucideIcon }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-8 shrink-0 place-items-center text-muted"
    >
      <Icon className="size-5" />
    </span>
  );
}
