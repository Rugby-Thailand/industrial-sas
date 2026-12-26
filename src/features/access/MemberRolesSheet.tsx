"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import {
  CODE,
  SENSITIVE_PERMISSION_CODES,
} from "../../../convex/model/authorization/featureRegistry";
import { newlyOpened } from "../../../convex/model/authorization/sensitiveAreas";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";

import {
  memberWorkplaces,
  valueOf,
  type Member,
  type OpenedPerson,
  type Role,
} from "./accessData";
import { AreaIcons } from "./AreaIcons";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { OpensNote } from "./OpensNote";
import { changedTo, difference, laidOver, type OwnChanges } from "./ownChanges";
import { roleHint, roleLabel } from "./roleLabel";
import { ReadDenied } from "./ReadDenied";
import { SingleAdminPhrase } from "./SingleAdminPhrase";
import { useAccessWrite } from "./useAccessWrite";
import { useSignedInQuery } from "./useSignedInQuery";

const PAYROLL_CODES: ReadonlySet<string> = new Set(
  Object.values(CODE.hrPayroll),
);

/**
 * The roles of one person, opened from the people behind an area and from
 * the list of everybody. It reads the person itself, so anybody can be
 * opened wherever they are in the list. Nobody changes their own roles.
 */
export function MemberRolesSheet({
  person,
  roles,
  singleAdminOrg,
  canManage,
  onClose,
  onAsked,
}: {
  /** The person whose roles are open; null keeps the sheet closed. */
  readonly person: OpenedPerson | null;
  readonly roles: readonly Role[];
  readonly singleAdminOrg: boolean;
  readonly canManage: boolean;
  readonly onClose: () => void;
  /** The change now waits for a second administrator. */
  readonly onAsked: () => void;
}) {
  const t = useTranslations("Access");
  const completion = useRef<SheetCompletionHandle>(null);
  const assign = useAccessWrite(
    api.authorization.roles.assignMemberRoles,
    "member-roles",
  );
  const outcome = useSignedInQuery(
    api.authorization.members.member,
    person === null ? "skip" : { membershipId: person.membershipId },
  );
  // Until the answer is there, what the list knew of them.
  const member = outcome === undefined ? person?.row : valueOf(outcome)?.member;
  const close = () => {
    assign.setError("");
    onClose();
  };
  return (
    <Sheet
      open={person !== null}
      onOpenChange={(next) => {
        if (!next && !assign.busy) close();
      }}
      backPending={assign.busy}
      completionRef={completion}
    >
      <SheetContent
        side="right"
        closeLabel={t("roles.close")}
        className="gap-0 data-[side=right]:w-full sm:data-[side=right]:max-w-md"
        data-testid="access-member-roles-sheet"
      >
        {member ? (
          <MemberRoles
            key={member.membershipId}
            member={member}
            roles={roles}
            singleAdminOrg={singleAdminOrg}
            canManage={canManage && !member.isSelf}
            busy={assign.busy}
            error={assign.error}
            onCancel={close}
            onSave={(roleIds, confirmSingleAdmin) => {
              if (assign.busy) return;
              void assign.send(
                {
                  membershipId: member.membershipId,
                  roleIds,
                  fromRoleIds: member.roleIds,
                  ...(confirmSingleAdmin ? { confirmSingleAdmin } : {}),
                },
                (value) => {
                  if (value.status === "PENDING_APPROVAL") onAsked();
                  assign.complete(() => completion.current?.complete(close));
                },
              );
            }}
          />
        ) : person ? (
          <>
            <SheetHeader className="border-b border-border pr-14">
              <SheetTitle>{person.displayName}</SheetTitle>
              <SheetDescription className="sr-only">
                {t("tabs.members")}
              </SheetDescription>
            </SheetHeader>
            <div className="p-4">
              {outcome?.ok === false ? (
                <ReadDenied outcome={outcome} />
              ) : (
                <Notice
                  tone="neutral"
                  title={t(
                    outcome === undefined ? "common.loading" : "members.gone",
                  )}
                />
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function MemberRoles({
  member,
  roles,
  singleAdminOrg,
  canManage,
  busy,
  error,
  onCancel,
  onSave,
}: {
  readonly member: Member;
  readonly roles: readonly Role[];
  readonly singleAdminOrg: boolean;
  readonly canManage: boolean;
  readonly busy: boolean;
  readonly error: string;
  readonly onCancel: () => void;
  readonly onSave: (roleIds: string[], confirmSingleAdmin: boolean) => void;
}) {
  const t = useTranslations("Access");
  const [own, setOwn] = useState<OwnChanges | null>(null);
  const [phrase, setPhrase] = useState("");
  const held = new Set<string>(member.roleIds);
  const roleById = new Map<string, Role>(roles.map((role) => [role._id, role]));
  // Another administrator may change or archive one meanwhile: one's own
  // changes lie over what is there now.
  const chosen = laidOver(own, member.roleIds).filter(
    (id) => roleById.get(id)?.status === "ACTIVE",
  );
  const waiting = new Set<string>(member.pendingRoleIds);
  const shown = roles.filter(
    (role) => role.status === "ACTIVE" && (canManage || held.has(role._id)),
  );
  const codesOf = (ids: Iterable<string>) =>
    [...ids].flatMap((id) => {
      const role = roleById.get(id);
      return role?.status === "ACTIVE" ? role.permissionCodes : [];
    });
  const sensitive = codesOf(chosen.filter((id) => !held.has(id))).some((code) =>
    SENSITIVE_PERMISSION_CODES.has(code),
  );
  // Payroll covers every workplace, so it refuses a member who has only some.
  const payrollNeedsEveryWorkplace =
    member.scopeMode !== "ORG_WIDE" &&
    codesOf(chosen).some((code) => PAYROLL_CODES.has(code));
  const typesPhrase = singleAdminOrg && sensitive;
  const asks = !singleAdminOrg && sensitive;
  const changed =
    chosen.length !== held.size || chosen.some((id) => !held.has(id));
  // While a save is under way the list may already show one's own change.
  const others =
    changed && own !== null && !busy
      ? difference(own.start, member.roleIds)
      : null;
  const labels = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const role = roleById.get(id);
      return role === undefined ? [] : [roleLabel(role, t)];
    });

  return (
    <>
      <SheetHeader className="border-b border-border pr-14">
        <SheetTitle>{member.displayName}</SheetTitle>
        <SheetDescription>
          {member.isSelf ? t("members.selfRoles") : <Workplaces of={member} />}
        </SheetDescription>
      </SheetHeader>
      <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto px-4">
        {shown.map((role) => {
          const label = roleLabel(role, t);
          return (
            <li key={role._id}>
              <label className="flex min-h-touch cursor-pointer items-center gap-3 py-2 has-disabled:cursor-default">
                {canManage ? (
                  <CheckboxControl
                    checked={chosen.includes(role._id)}
                    disabled={busy}
                    aria-label={label}
                    onChange={() =>
                      setOwn(
                        changedTo(
                          own,
                          member.roleIds,
                          chosen.includes(role._id)
                            ? chosen.filter((id) => id !== role._id)
                            : [...chosen, role._id],
                        ),
                      )
                    }
                  />
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-6 font-medium text-text">
                    {label}
                  </span>
                  <span className="block text-xs leading-5 text-muted empty:hidden">
                    {waiting.has(role._id)
                      ? t("levels.waiting")
                      : roleHint(role, t)}
                  </span>
                </span>
                <AreaIcons codes={role.permissionCodes} />
              </label>
            </li>
          );
        })}
        {shown.length === 0 ? (
          <li className="py-3 text-sm leading-6 text-muted">
            {t("members.noRoles")}
          </li>
        ) : null}
      </ul>
      {canManage ? (
        <div className="space-y-3 border-t border-border px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {others === null ? null : (
            <ChangedMeanwhile
              what="member"
              added={labels(others.added)}
              removed={labels(others.removed)}
            />
          )}
          {payrollNeedsEveryWorkplace ? (
            <Notice
              tone="warning"
              title={t("members.payrollScope")}
              testId="access-member-payroll-scope"
            />
          ) : null}
          <OpensNote
            opened={newlyOpened(
              codesOf(held),
              codesOf(chosen),
              memberWorkplaces(member),
            )}
            secondAdmin={asks}
          />
          {typesPhrase ? (
            <SingleAdminPhrase
              id="member-single-admin-confirm"
              value={phrase}
              disabled={busy}
              onChange={setPhrase}
            />
          ) : null}
          <ErrorNotice message={error || null} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onCancel}
            >
              {t("roles.cancel")}
            </Button>
            <Button
              type="button"
              pending={busy}
              pendingLabel={t(asks ? "roles.asking" : "roles.savingChanges")}
              disabled={
                busy ||
                !changed ||
                (typesPhrase &&
                  phrase.trim() !== t("roles.singleAdminConfirmPhrase"))
              }
              onClick={() => onSave(chosen, typesPhrase)}
              data-testid="access-member-save-roles"
            >
              {t(asks ? "roles.ask" : "roles.save")}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Where somebody's roles count: every workplace, some, or none yet. */
function Workplaces({ of: member }: { readonly of: Member }) {
  const t = useTranslations("Access.members");
  if (member.scopeMode === "ORG_WIDE") return t("scopeOrgWide");
  if (member.warehouses.length === 0) return t("scopeNone");
  return member.warehouses
    .map(({ code, name }) => `${code} ${name}`)
    .join(" · ");
}
