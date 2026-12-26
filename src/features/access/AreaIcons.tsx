import {
  Banknote,
  FileWarning,
  FingerprintPattern,
  KeyRound,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  reachOf,
  type SensitiveArea,
  type Workplaces,
} from "../../../convex/model/authorization/sensitiveAreas";

/** One picture per area, the same on every tab. */
export const AREA_ICONS: Readonly<Record<SensitiveArea, LucideIcon>> = {
  salaries: Banknote,
  private: FingerprintPattern,
  warnings: FileWarning,
  access: KeyRound,
};

/**
 * What a role, or all of somebody's roles, opens of the four areas. For a
 * person, their workplaces count: payroll refuses somebody who has only some.
 */
export function AreaIcons({
  codes,
  workplaces,
}: {
  readonly codes: Iterable<string>;
  readonly workplaces?: Workplaces;
}) {
  const t = useTranslations("Access.who");
  const areas = [...reachOf(codes, workplaces)];
  if (areas.length === 0) return null;
  return (
    <span className="flex gap-1.5">
      {areas.map(([area, reach]) => {
        const Icon = AREA_ICONS[area];
        const name =
          reach === "all"
            ? t(`areas.${area}`)
            : `${t(`areas.${area}`)} (${t(`partly.${reach}`)})`;
        return (
          <span key={area} role="img" aria-label={name} title={name}>
            <Icon aria-hidden="true" className="size-4 text-muted" />
          </span>
        );
      })}
    </span>
  );
}
