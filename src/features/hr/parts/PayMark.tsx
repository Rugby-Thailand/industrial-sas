import { CircleAlert, CircleCheck } from "lucide-react";

/** “✓ จ่ายแล้ว”: whether the money of a row arrived, beside its amount. */
export function PayMark({
  paid,
  label,
}: {
  readonly paid: boolean;
  readonly label: string;
}) {
  const Icon = paid ? CircleCheck : CircleAlert;
  return (
    <span className="flex items-center gap-1 text-[0.8125rem] leading-5 text-muted">
      <Icon
        aria-hidden="true"
        className={
          paid ? "size-4 shrink-0 text-success" : "size-4 shrink-0 text-warning"
        }
      />
      {label}
    </span>
  );
}
