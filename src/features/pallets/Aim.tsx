import { MapPin } from "lucide-react";

/** The spot in letters that are read from a step away. */
export function Aim({ code }: { readonly code: string }) {
  return (
    <p className="flex items-center gap-1 text-[clamp(1.75rem,9vw,2.75rem)] leading-tight font-bold tracking-tight wrap-anywhere tabular-nums">
      <MapPin aria-hidden="true" className="size-7 shrink-0" />
      {code}
    </p>
  );
}
