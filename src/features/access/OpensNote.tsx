import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";

import type { newlyOpened } from "../../../convex/model/authorization/sensitiveAreas";
import { keepWords } from "@/features/hr";

/**
 * What a change is about to open, said before it is saved, and whether a
 * second administrator must agree. Nothing when it opens nothing.
 */
export function OpensNote({
  opened,
  secondAdmin,
}: {
  readonly opened: ReturnType<typeof newlyOpened>;
  readonly secondAdmin: boolean;
}) {
  const t = useTranslations("Access.opens");
  const lines = [...opened, ...(secondAdmin ? (["secondAdmin"] as const) : [])];
  return (
    <div role="status" data-testid="access-opens-note">
      {lines.length === 0 ? null : (
        <p className="flex gap-2 text-sm leading-6 text-text">
          <UserPlus
            aria-hidden="true"
            className="mt-1 size-4 shrink-0 text-warning"
          />
          <span>
            {lines.map((line) => (
              <span key={line} className="block">
                {keepWords(t(line))}
              </span>
            ))}
          </span>
        </p>
      )}
    </div>
  );
}
