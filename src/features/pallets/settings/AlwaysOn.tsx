import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";

/** What no business can switch off. */
export const ALWAYS_ON = [
  "number",
  "hold",
  "trail",
  "oneTruck",
  "paperOrPallets",
  "oneProduct",
] as const;

/** Rules with a lock; with `reasons` each says why it stays. */
export function AlwaysOn({
  rules,
  reasons = false,
}: {
  readonly rules: readonly (typeof ALWAYS_ON)[number][];
  readonly reasons?: boolean;
}) {
  const t = useTranslations("PalletsOffice.settings.fixed");
  return (
    <ul className="space-y-1.5">
      {rules.map((rule) => (
        <li key={rule} className="flex gap-2 text-sm leading-5">
          <Lock
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted"
          />
          <span className="min-w-0">
            {t(`${rule}.name`)}
            {reasons ? (
              <span className="block text-xs leading-4 text-muted">
                {t(`${rule}.why`)}
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
