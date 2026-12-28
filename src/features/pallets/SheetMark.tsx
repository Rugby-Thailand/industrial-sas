import { CircleAlert } from "lucide-react";

/** Points at a value of a read sheet that is missing or worth a look. */
export function SheetMark({ text }: { readonly text: string | undefined }) {
  return text ? (
    <p className="flex gap-1 text-xs leading-4 text-warning">
      <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{text}</span>
    </p>
  ) : null;
}
