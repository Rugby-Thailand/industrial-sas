"use client";

import { KeyRound } from "lucide-react";

import { ListRow, RowList } from "@/components/ui/ListRow";
import { useCan } from "@/hooks/useCan";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";

import { HrQueryState } from "../HrShared";
import { RangeControl } from "./RangeControl";
import { SaveBar } from "./SaveBar";
import { useSettingsWords } from "./useSettingsWords";
import { useVersionedDraft } from "./useVersionedDraft";

/** The company's ages, notice and leavers; a save replaces all of it. */
interface PeoplePolicy {
  readonly probationDays: number;
  readonly maleRetirementAge: number;
  readonly femaleRetirementAge: number;
  readonly socialSecurityAge: number;
  readonly noticeDays: number;
  readonly leaverAccessDays: number;
  readonly leaverAccessFrom: string | null;
  readonly version: number;
}

const DAYS = Array.from({ length: 31 }, (_, day) => day);

/** How long after somebody's last day their HR access closes by itself. */
export function LeaverRules() {
  const outcome = useQuery(hrRefs.peoplePolicy, {}) as
    | undefined
    | { readonly ok: false; readonly requestId: string }
    | { readonly ok: true; readonly value: PeoplePolicy };
  return (
    <HrQueryState outcome={outcome}>
      {() => (outcome?.ok ? <LeaverForm policy={outcome.value} /> : null)}
    </HrQueryState>
  );
}

function LeaverForm({ policy }: { readonly policy: PeoplePolicy }) {
  const { t } = useSettingsWords();
  const mayOpenAccess = useCan("accessAdministration", "read");
  const { version, leaverAccessDays, leaverAccessFrom, ...others } = policy;
  const save = useMutation(hrRefs.savePeoplePolicy);
  const { draft, dirty, write, change, submit, retry } = useVersionedDraft({
    intent: "people-policy",
    saved: { days: leaverAccessDays },
    version,
    stale: "VERSION_CONFLICT",
  });
  return (
    <form
      noValidate
      className="max-w-3xl space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit((requestId, expectedVersion) =>
          save({
            requestId,
            expectedVersion,
            ...others,
            leaverAccessDays: draft.days,
            // Who left before leaving ended access by itself; kept as it was.
            ...(leaverAccessFrom === null ? {} : { leaverAccessFrom }),
          } as never),
        );
      }}
    >
      <RangeControl
        label={t("leavers.after")}
        steps={DAYS}
        value={draft.days}
        format={(days) =>
          days === 0 ? t("leavers.sameDay") : t("leavers.days", { count: days })
        }
        disabled={write.locked}
        onChange={(days) => change({ days })}
      />
      <RowList flush>
        <ListRow
          leading={
            <KeyRound
              aria-hidden="true"
              className="size-5 shrink-0 text-muted"
            />
          }
          title={<span className="font-normal">{t("leavers.others")}</span>}
          {...(mayOpenAccess ? { href: ROUTES.access } : {})}
        />
      </RowList>
      <SaveBar
        state={write.state}
        onRetry={retry}
        problem={dirty ? undefined : t("unchanged")}
        locked={write.locked}
      />
    </form>
  );
}
