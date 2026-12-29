"use client";

import { useTranslations } from "next-intl";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { TextLink } from "@/components/ui/TextLink";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES, hrPersonPath } from "@/lib/navigation";

import { useMayInvite } from "./invite/invitations";
import type { PersonRecord } from "./person/personData";

/**
 * The saved employee, read again so the receipt names the record and any
 * linked member who still lacks HR access. Linking never grants a role; the
 * administrator grants it on that person's own page.
 */
export function EmployeeSavedReceipt({
  employeeId,
  onDismiss,
}: {
  readonly employeeId: string;
  readonly onDismiss: () => void;
}) {
  const t = useTranslations("Hr.employees");
  const invite = useTranslations("Hr.invite");
  const canInvite = useMayInvite();
  const canGrant = useHrCan(HR_CODES.basicRoles);
  const outcome = useQuery(hrRefs.employee, { employeeId });
  const saved =
    outcome?.ok === true && outcome.value.ok
      ? (outcome.value.employee as PersonRecord)
      : null;
  // Linked members who still need the role this link depends on.
  const missing: {
    key: string;
    name: string;
    text: string;
    action?: string;
    /** Whose page has the switch, when the reader may open it. */
    personId: string | undefined;
  }[] = [];
  if (saved?.linkedSelfAccess === false && saved.linkedName)
    missing.push({
      key: "self",
      name: saved.linkedName,
      text: t("accessMissingSelf", { name: saved.linkedName }),
      personId: saved.id,
    });
  if (saved && saved.status === "ACTIVE" && !saved.linkedName)
    missing.push({
      key: "account",
      name: saved.displayName,
      text: t("noAccountYet", { name: saved.displayName }),
      personId: canInvite ? saved.id : undefined,
      action: invite("invite"),
    });
  if (saved?.supervisorReviewAccess === false && saved.supervisorName)
    missing.push({
      key: "review",
      name: saved.supervisorName,
      text: t("accessMissingReview", { name: saved.supervisorName }),
      personId: saved.supervisorEmployeeId,
    });
  return (
    <div className="space-y-3" data-testid="hr-employee-saved">
      <Notice
        tone="success"
        title={t("savedTitle")}
        {...(saved === null
          ? {}
          : { body: `${saved.displayName} · ${saved.code}` })}
        action={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {saved === null ? null : (
              // What the short form left out is added there.
              <TextLink href={hrPersonPath(saved.id)}>
                {t("openPerson", { name: saved.displayName })}
              </TextLink>
            )}
            <Button type="button" variant="outline" onClick={onDismiss}>
              {t("dismiss")}
            </Button>
          </span>
        }
      />
      {missing.length === 0 ? null : (
        <Notice
          layout="panel"
          tone="warning"
          title={t("accessMissingTitle")}
          testId="hr-employee-access-missing"
        >
          <ul className="space-y-3 text-sm">
            {missing.map((entry) => (
              <li key={entry.key} className="space-y-1">
                <p className="text-text">{entry.text}</p>
                {canGrant && entry.personId !== undefined ? (
                  <TextLink href={hrPersonPath(entry.personId, "access")}>
                    {entry.action ?? t("grantAccess", { name: entry.name })}
                  </TextLink>
                ) : null}
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}
