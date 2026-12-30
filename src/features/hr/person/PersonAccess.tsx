"use client";

import { KeyRound, UserRound, UsersRound, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { TextLink } from "@/components/ui/TextLink";
import { useCan } from "@/hooks/useCan";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";

import { InviteToApp } from "../invite/InviteToApp";
import { HrInlineError, HrQueryState, WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import { answer, type PersonRecord } from "./personData";

type BasicRole = "HR_EMPLOYEE" | "HR_SUPERVISOR";
interface Account {
  readonly userId: string;
  readonly isSelf: boolean;
  readonly roles: readonly string[];
}

/**
 * The two basic roles as switches. Neither follows from the job details:
 * somebody gives them. Every other role is given on the Access page.
 */
export function PersonAccess({ person }: { readonly person: PersonRecord }) {
  const t = useTranslations("Hr.person.access");
  const canOpenAccess = useCan("accessAdministration", "read");
  const outcome = useQuery(hrRefs.employeeAccess, { employeeId: person.id });
  const access = answer<{
    provisioned: boolean;
    account: Account | null;
  }>(outcome);
  const { reports } = person;
  return (
    <div data-testid="hr-person-access">
      <HrQueryState outcome={outcome}>
        {() => {
          if (access === undefined) return <HrInlineError code="NOT_FOUND" />;
          const { account, provisioned } = access;
          const why = !provisioned
            ? t("notSetUp")
            : account === null
              ? t("noAccount")
              : account.isSelf
                ? t("self")
                : null;
          const note =
            why === null ? null : (
              <p className="pt-2 text-sm leading-6 text-muted">{why}</p>
            );
          return (
            <>
              {provisioned && account === null ? (
                <InviteToApp employeeId={person.id}>{note}</InviteToApp>
              ) : (
                <ul className="divide-y divide-border">
                  <RoleSwitch
                    grants="HR_EMPLOYEE"
                    icon={UserRound}
                    about={t("about.HR_EMPLOYEE")}
                    account={account}
                    locked={why !== null}
                  />
                  <RoleSwitch
                    grants="HR_SUPERVISOR"
                    icon={UsersRound}
                    about={
                      reports === undefined || reports.count === 0
                        ? t("noTeam")
                        : t("about.HR_SUPERVISOR", { count: reports.count })
                    }
                    account={account}
                    locked={why !== null}
                  />
                </ul>
              )}
              {account === null && provisioned ? null : note}
            </>
          );
        }}
      </HrQueryState>
      {canOpenAccess ? (
        <TextLink href={ROUTES.access} className="mt-2 gap-2">
          <KeyRound aria-hidden="true" className="size-4 shrink-0" />
          {t("otherRoles")}
        </TextLink>
      ) : null}
    </div>
  );
}

function RoleSwitch({
  grants: role,
  icon: Icon,
  about,
  account,
  locked,
}: {
  readonly grants: BasicRole;
  readonly icon: LucideIcon;
  readonly about: string;
  readonly account: Account | null;
  readonly locked: boolean;
}) {
  const t = useTranslations("Hr.person.access");
  const id = useId();
  const set = useMutation(hrRefs.setMemberAccess);
  const userId = account?.userId ?? "";
  const write = useHrWrite(`access:${userId}:${role}`);
  usePendingGuard(write.pending);
  const label = t(`role.${role}`);
  return (
    <li className="py-2">
      <div className="flex min-h-11 items-center gap-3">
        <Icon aria-hidden="true" className="size-[18px] shrink-0 text-muted" />
        <div className="min-w-0 flex-1" id={id}>
          <p className="text-sm leading-6 font-medium text-text">{label}</p>
          <p className="text-xs leading-5 text-muted">{about}</p>
        </div>
        <AnimatedToggle
          label={label}
          checked={account?.roles.includes(role) ?? false}
          disabled={locked || write.locked}
          onChange={(granted) =>
            void write.submit((requestId) =>
              set({ requestId, userId: userId as never, role, granted }),
            )
          }
        />
      </div>
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </li>
  );
}
