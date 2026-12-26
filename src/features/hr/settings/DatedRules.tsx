"use client";

import { Undo2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { TextLink } from "@/components/ui/TextLink";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { settingsPath } from "@/lib/hrSettingsSections";

import { rulesOn } from "../../../../convex/model/hr/workRuleConfig";
import { WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { Loaded } from "./Loaded";
import {
  firstOfNextMonth,
  inUse,
  nextDifferent,
  sameValue,
  undoOf,
  type RuleField,
  type RuleVersion,
} from "./ruleVersions";
import { SaveBar } from "./SaveBar";
import { useSettingsWords } from "./useSettingsWords";

interface Props<Draft> {
  readonly field: RuleField<Draft>;
  /** The values in one line, for the days they start on. */
  readonly say: (draft: Draft) => string;
  readonly children: (form: {
    readonly draft: Draft;
    readonly disabled: boolean;
    readonly change: (next: Draft) => void;
  }) => ReactNode;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A page for part of the company's dated rules. The change starts on a day,
 * the first of next month unless another is chosen; days before it keep the
 * rules they had.
 */
export function DatedRules<Draft>(props: Props<Draft>) {
  const outcome = useQuery(hrRefs.workRules, {});
  return (
    <Loaded<{
      readonly ok: true;
      readonly today: string;
      readonly items: readonly RuleVersion[];
    }>
      outcome={outcome}
    >
      {({ today, items }) => (
        <DatedRulesForm {...props} today={today} versions={items} />
      )}
    </Loaded>
  );
}

function DatedRulesForm<Draft>({
  field,
  say,
  children,
  today,
  versions,
}: Props<Draft> & {
  readonly today: string;
  readonly versions: readonly RuleVersion[];
}) {
  const { t, date: dateText } = useSettingsWords();
  const id = useId();
  const [from, setFrom] = useState(() => firstOfNextMonth(today));
  // The version is the one on screen when the change began; null after a
  // refusal said it was old, so the next try uses the newest.
  const [edit, setEdit] = useState<{
    readonly draft: Draft;
    readonly version: number | null;
  } | null>(null);
  const [asking, setAsking] = useState(false);
  const versionAt = (date: string) =>
    versions.find((version) => version.effectiveFrom === date);
  const dated = versionAt(from);
  const base = rulesOn(versions, from);
  const saved = field.read(base);
  const draft = edit?.draft ?? saved;
  const rules = field.write(base, draft);
  const expectedVersion = edit?.version ?? dated?.version ?? 0;

  const save = useMutation(hrRefs.saveWorkRules);
  const write = useHrWrite(
    `work-rules:${field.name}`,
    undefined,
    expectedVersion,
  );
  const dirty = edit !== null && !sameValue(edit.draft, saved);
  useDraftGuard(
    dirty,
    () => {
      setEdit(null);
      setAsking(false);
    },
    write.pending,
  );

  const past = DATE.test(from) && from < today;
  const problem = !DATE.test(from) ? (
    t("dateMissing")
  ) : rules === null ? (
    <>
      {t("lateFirst")}{" "}
      <TextLink href={settingsPath("late")}>{t("row.late")}</TextLink>
    </>
  ) : base !== null && !dirty ? (
    t("unchanged")
  ) : undefined;
  const later =
    problem === undefined
      ? nextDifferent(versions, from, field, draft)
      : undefined;
  const note = asking
    ? t("pastQuestion", { date: dateText(from) })
    : later !== undefined
      ? t("until", {
          date: dateText(later.effectiveFrom),
          value: say(field.read(later.rules)),
        })
      : base === null
        ? t("startNote")
        : undefined;

  const done = (state: HrWriteState<unknown>) => {
    if (state.kind === "SAVED") {
      setEdit(null);
      setAsking(false);
    } else if (state.kind === "REFUSED" && state.code === "WORK_RULES_STALE")
      setEdit((current) =>
        current === null ? null : { ...current, version: null },
      );
  };
  const submit = () => {
    if (problem !== undefined || write.locked || rules === null) return;
    if (past && !asking) {
      setAsking(true);
      return;
    }
    void write
      .submit((requestId) =>
        save({
          requestId,
          effectiveFrom: from,
          expectedVersion,
          rules,
          ...(dated?.status === "ACTIVE" && dated.reason !== undefined
            ? { reason: dated.reason }
            : {}),
          ...(past ? { confirmRetroactive: true } : {}),
        } as never),
      )
      .then(done);
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="max-w-3xl space-y-6"
    >
      {children({
        draft,
        disabled: write.locked,
        change: (next) => {
          if (write.state.kind !== "IDLE") write.reset();
          setAsking(false);
          setEdit({
            draft: next,
            version: edit === null ? (dated?.version ?? 0) : edit.version,
          });
        },
      })}
      <Coming field={field} say={say} versions={versions} today={today} />
      <SaveBar
        state={write.state}
        onRetry={() => void write.retry().then(done)}
        note={note}
        problem={problem}
        locked={write.locked}
        label={asking ? t("pastSave") : undefined}
        onCancel={asking ? () => setAsking(false) : undefined}
        start={
          asking ? undefined : (
            <div className="flex min-w-0 items-center gap-2">
              <label
                htmlFor={`${id}-from`}
                className="text-xs leading-5 whitespace-nowrap text-muted"
              >
                {t("from")}
              </label>
              <Input
                id={`${id}-from`}
                type="date"
                required
                value={from}
                disabled={write.locked}
                className="w-auto min-w-0 px-2"
                onChange={(event) => {
                  const next = event.target.value;
                  setFrom(next);
                  setAsking(false);
                  if (edit !== null)
                    setEdit({
                      ...edit,
                      version: versionAt(next)?.version ?? 0,
                    });
                }}
              />
            </div>
          )
        }
      />
    </form>
  );
}

/** Now and the days ahead on which this rule changes; nothing without one. */
function Coming<Draft>({
  field,
  say,
  versions,
  today,
}: Pick<Props<Draft>, "field" | "say"> & {
  readonly versions: readonly RuleVersion[];
  readonly today: string;
}) {
  const { t, date: dateText } = useSettingsWords();
  const now = rulesOn(versions, today);
  const ahead = inUse(versions).filter(
    (version) => version.effectiveFrom > today,
  );
  const changes = ahead.filter((version, index) => {
    const before = index === 0 ? now : ahead[index - 1]!.rules;
    return (
      before === null ||
      !sameValue(field.read(before), field.read(version.rules))
    );
  });
  if (changes.length === 0) return null;
  return (
    <section aria-label={t("coming")}>
      <RowList flush>
        <ListRow
          title={now === null ? t("notOn") : say(field.read(now))}
          facts={t("now")}
        />
        {changes.map((version) => (
          <ComingRow
            key={version.id}
            field={field}
            versions={versions}
            version={version}
            title={say(field.read(version.rules))}
            facts={t("inUseFrom", { date: dateText(version.effectiveFrom) })}
          />
        ))}
      </RowList>
    </section>
  );
}

function ComingRow<Draft>({
  field,
  versions,
  version,
  title,
  facts,
}: {
  readonly field: RuleField<Draft>;
  readonly versions: readonly RuleVersion[];
  readonly version: RuleVersion;
  readonly title: string;
  readonly facts: string;
}) {
  const { t } = useSettingsWords();
  const save = useMutation(hrRefs.saveWorkRules);
  const remove = useMutation(hrRefs.voidWorkRules);
  const undo = undoOf(versions, version, field);
  const saving = useHrWrite(
    `work-rules:undo:${field.name}:${version.effectiveFrom}`,
    undefined,
    version.version,
  );
  const removing = useHrWrite(
    `work-rules-void:${version.id}`,
    undefined,
    version.version,
  );
  const locked = saving.locked || removing.locked;
  useDraftGuard(false, () => undefined, saving.pending || removing.pending);
  const run = () => {
    if (undo === null || locked) return;
    if (undo.kind === "VOID")
      void removing.submit((requestId) =>
        remove({
          requestId,
          versionId: version.id,
          expectedVersion: version.version,
        } as never),
      );
    else
      void saving.submit((requestId) =>
        save({
          requestId,
          effectiveFrom: version.effectiveFrom,
          expectedVersion: version.version,
          rules: undo.rules,
          ...(version.reason === undefined ? {} : { reason: version.reason }),
        } as never),
      );
  };
  return (
    <ListRow
      title={title}
      facts={facts}
      actions={
        undo === null ? undefined : (
          <IconButton
            label={t("undoChange", { change: title })}
            disabled={locked}
            pending={saving.pending || removing.pending}
            onClick={run}
          >
            <Undo2 aria-hidden="true" />
          </IconButton>
        )
      }
      footer={
        <>
          <WriteFeedback
            state={saving.state}
            onRetry={() => void saving.retry()}
          />
          <WriteFeedback
            state={removing.state}
            onRetry={() => void removing.retry()}
          />
        </>
      }
    />
  );
}
