"use client";

import { Circle, CircleCheck, Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Spinner } from "@/components/ui/spinner";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { cn } from "@/lib/utils";

import { OPTIONAL_LEAVE_TYPES } from "../../../../convex/model/hr/policy";
import { WriteFeedback } from "../HrShared";
import { ASK_KINDS, KIND_ICON, type AskKind } from "../parts/requestKinds";
import { useHrWrite } from "../useHrWrite";
import { Loaded } from "./Loaded";
import { useSettingsWords } from "./useSettingsWords";

/** What `requestSettings.save` replaces; a switch sends all of it back. */
const FIELDS = [
  "name",
  "nameEn",
  "abbreviation",
  "minAdvanceDays",
  "maxBackdateDays",
  "minMinutes",
  "maxPerDay",
  "maxPerWeek",
  "maxPerMonth",
  "gender",
  "reasonRequired",
  "attachmentRequired",
  "payPercent",
] as const;

type Setting = {
  readonly key: string;
  readonly enabled: boolean;
  readonly version: number;
  readonly name?: string;
  readonly nameEn?: string;
} & Readonly<Record<string, unknown>>;

/** What staff can ask for, as the same pictures they see. */
export function RequestTypes() {
  const { t } = useSettingsWords();
  const outcome = useQuery(hrRefs.requestTypes, {});
  return (
    <Loaded<{ readonly ok: true; readonly items: readonly Setting[] }>
      outcome={outcome}
    >
      {({ items }) => {
        const setting = (key: string) => items.find((item) => item.key === key);
        return (
          <div className="max-w-3xl space-y-6">
            <div className="space-y-2">
              <ul
                aria-label={t("row.requests")}
                className="grid grid-cols-3 gap-x-2 gap-y-1 sm:grid-cols-5"
              >
                {ASK_KINDS.map((kind) => {
                  const row = setting(kind);
                  return (
                    <li key={kind} className="min-w-0">
                      {row === undefined ? (
                        <AlwaysOn kind={kind} />
                      ) : (
                        <KindSwitch kind={kind} setting={row} />
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs leading-5 text-muted">{t("typesHint")}</p>
            </div>
            <section aria-label={t("moreLeave")}>
              <h2 className="flex items-center gap-2 pb-1 text-sm leading-6 font-semibold text-text">
                <KIND_ICON.LEAVE aria-hidden="true" className="size-4" />
                {t("moreLeave")}
              </h2>
              <RowList flush>
                {OPTIONAL_LEAVE_TYPES.map((type) => {
                  const row = setting(`LEAVE:${type}`);
                  return row === undefined ? null : (
                    <LeaveSwitch key={type} type={type} setting={row} />
                  );
                })}
              </RowList>
            </section>
          </div>
        );
      }}
    </Loaded>
  );
}

function useSwitch(setting: Setting) {
  const save = useMutation(hrRefs.saveRequestSetting);
  const write = useHrWrite(
    `request-setting:${setting.key}`,
    undefined,
    setting.version,
  );
  usePendingGuard(write.pending);
  const toggle = () =>
    void write.submit((requestId) =>
      save({
        requestId,
        key: setting.key,
        ...Object.fromEntries(
          FIELDS.filter((field) => setting[field] !== undefined).map(
            (field) => [field, setting[field]],
          ),
        ),
        enabled: !setting.enabled,
        expectedVersion: setting.version,
      } as never),
    );
  // A switch shows its own result; only what went wrong needs words.
  const feedback =
    write.state.kind === "SAVED" || write.state.kind === "PENDING" ? null : (
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    );
  return { write, toggle, feedback };
}

const TILE =
  "flex w-full flex-col items-center gap-1 rounded-md px-1 py-3 text-center";

function Tile({
  kind,
  on,
  children,
}: {
  readonly kind: AskKind;
  readonly on: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useSettingsWords();
  const Icon = KIND_ICON[kind];
  return (
    <>
      <Icon
        aria-hidden="true"
        className={cn("size-6", on ? "text-text" : "text-muted/60")}
      />
      <span
        className={cn("text-xs leading-5", on ? "text-text" : "text-muted")}
      >
        {t(`kind.${kind}`)}
      </span>
      <span className="flex h-4 items-center [&_svg]:size-4">{children}</span>
    </>
  );
}

/** Leave and time fix stay on: the law and the time sheet need them. */
function AlwaysOn({ kind }: { readonly kind: AskKind }) {
  const { t } = useSettingsWords();
  return (
    <div className={TILE}>
      <Tile kind={kind} on>
        <Lock aria-hidden="true" className="text-muted" />
        <span className="sr-only">{t("alwaysOn")}</span>
      </Tile>
    </div>
  );
}

function KindSwitch({
  kind,
  setting,
}: {
  readonly kind: AskKind;
  readonly setting: Setting;
}) {
  const { write, toggle, feedback } = useSwitch(setting);
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={setting.enabled}
        aria-busy={write.pending || undefined}
        disabled={write.locked}
        onClick={toggle}
        className={cn(
          TILE,
          "cursor-pointer focus-ring hover:bg-raised disabled:cursor-not-allowed",
        )}
      >
        <Tile kind={kind} on={setting.enabled}>
          {write.pending ? (
            <Spinner aria-hidden="true" />
          ) : setting.enabled ? (
            <CircleCheck aria-hidden="true" className="text-success" />
          ) : (
            <Circle aria-hidden="true" className="text-muted" />
          )}
        </Tile>
      </button>
      {feedback}
    </>
  );
}

function LeaveSwitch({
  type,
  setting,
}: {
  readonly type: (typeof OPTIONAL_LEAVE_TYPES)[number];
  readonly setting: Setting;
}) {
  const { locale } = useSettingsWords();
  const leave = useTranslations("Hr.leave.types");
  const { write, toggle, feedback } = useSwitch(setting);
  const name =
    (locale === "th" ? setting.name : (setting.nameEn ?? setting.name)) ??
    leave(type);
  return (
    <ListRow
      title={<span className="font-normal">{name}</span>}
      actions={
        <AnimatedToggle
          checked={setting.enabled}
          disabled={write.locked}
          label={name}
          onChange={toggle}
        />
      }
      footer={feedback}
    />
  );
}
