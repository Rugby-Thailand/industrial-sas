"use client";

import { ArrowRight, IdCard, Undo2, UsersRound } from "lucide-react";
import { useId, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { IconButton } from "@/components/ui/IconButton";
import { SelectControl } from "@/components/ui/SelectControl";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { guardedNavigate } from "@/lib/navigationGuard";
import { cn } from "@/lib/utils";

import {
  flowChoice,
  type FlowChoice,
} from "../../../../convex/model/hr/flowChoice";
import type { HrFlowKind } from "../../../../convex/model/hr/requests";
import { orgItems, type MasterRow } from "../HrOrgShared";
import { HrQueryState, WriteFeedback } from "../HrShared";
import { ASK_KINDS, KIND_ICON } from "../parts/requestKinds";
import { useHrWrite } from "../useHrWrite";
import {
  ALL_DEPARTMENTS,
  nodesOf,
  savedSteps,
  type FlowNode,
  type FlowRow,
} from "./approvalFlow";
import { FlowSteps } from "./FlowSteps";
import { sameValue } from "./ruleVersions";
import { SaveBar } from "./SaveBar";
import { useSettingsWords } from "./useSettingsWords";

/** Every kind with steps of its own; a time fix is decided in the day review. */
const KINDS = ASK_KINDS.filter((kind) => kind !== "TIME_FIX");
const CHOICES: readonly FlowChoice[] = ["LEAD", "HR", "LEAD_HR"];
/** More departments than this do not fit a strip of tabs. */
const MOST_TABS = 6;

type Flows =
  | undefined
  | { readonly ok: false; readonly requestId: string }
  | { readonly ok: true; readonly value: readonly FlowRow[] };

/** Who decides each kind of request: for everybody, or for one department. */
export function ApprovalSteps() {
  const { t } = useSettingsWords();
  const id = useId();
  const [department, setDepartment] = useState(ALL_DEPARTMENTS);
  const departments =
    orgItems<MasterRow>(useQuery(hrRefs.departmentOptions, {})) ?? [];
  const tabs = [
    { value: ALL_DEPARTMENTS, label: t("allDepartments") },
    ...departments.map(({ id: value, name }) => ({ value, label: name })),
  ];
  // Unsaved steps belong to one department, so leaving it asks first.
  const open = (value: string) => guardedNavigate(() => setDepartment(value));
  const table = <FlowTable key={department} departmentKey={department} />;
  return (
    // A gap, because the strip of tabs sets its own margins.
    <div className="flex max-w-3xl flex-col gap-4">
      {departments.length === 0 ? (
        table
      ) : tabs.length > MOST_TABS ? (
        <>
          <SelectControl
            className="max-w-sm"
            label={t("department")}
            value={department}
            options={tabs}
            placeholder={t("department")}
            emptyLabel={t("department")}
            onValueChange={open}
          />
          {table}
        </>
      ) : (
        <>
          <TabList
            id={id}
            label={t("department")}
            tabs={tabs}
            value={department}
            onValueChange={open}
            onePanel
            low
          />
          <div {...tabPanelProps(id, department, { shared: true })}>
            {table}
          </div>
        </>
      )}
    </div>
  );
}

/** One kind's saved steps, with the write that belongs to its row. */
function useFlow(kind: HrFlowKind, departmentKey: string) {
  return {
    outcome: useQuery(hrRefs.approvalFlows, { kind }) as Flows,
    write: useHrWrite(`approval-flow:${kind}:${departmentKey}`),
  };
}

interface Draft {
  /** Null follows everybody again. */
  readonly nodes: readonly FlowNode[] | null;
  /** The version on screen when the change began; null uses the newest. */
  readonly version: number | null;
}

function FlowTable({ departmentKey }: { readonly departmentKey: string }) {
  const { t } = useSettingsWords();
  const id = useId();
  const flows: Readonly<
    Record<(typeof KINDS)[number], ReturnType<typeof useFlow>>
  > = {
    LEAVE: useFlow("LEAVE", departmentKey),
    OVERTIME: useFlow("OVERTIME", departmentKey),
    OFFSITE: useFlow("OFFSITE", departmentKey),
    SHIFT_SWAP: useFlow("SHIFT_SWAP", departmentKey),
    SHIFT_CHANGE: useFlow("SHIFT_CHANGE", departmentKey),
    HOLIDAY_CHANGE: useFlow("HOLIDAY_CHANGE", departmentKey),
    EXPENSE: useFlow("EXPENSE", departmentKey),
    ADVANCE: useFlow("ADVANCE", departmentKey),
  };
  const save = useMutation(hrRefs.saveApprovalFlow);
  const [drafts, setDrafts] = useState<
    Partial<Record<(typeof KINDS)[number], Draft>>
  >({});
  const [editing, setEditing] = useState<(typeof KINDS)[number] | null>(null);
  const [saved, setSaved] = useState(false);
  const all = departmentKey === ALL_DEPARTMENTS;

  const rows = KINDS.map((kind) => {
    const { outcome, write } = flows[kind];
    const now = savedSteps(
      outcome?.ok === true ? outcome.value : [],
      departmentKey,
    );
    const draft = drafts[kind];
    const own = draft === undefined ? now.own : draft.nodes;
    return {
      kind,
      write,
      row: now.row,
      own,
      shown: own ?? now.general,
      changed: draft !== undefined && !sameValue(draft.nodes, now.own),
      expectedVersion: draft?.version ?? now.row?.version ?? 0,
    };
  });
  const changed = rows.filter((row) => row.changed);
  const pending = rows.some((row) => row.write.pending);
  const locked = rows.some((row) => row.write.locked);
  useDraftGuard(changed.length > 0, () => setDrafts({}), pending);

  const set = (
    { kind, row, write }: (typeof rows)[number],
    nodes: readonly FlowNode[] | null,
  ) => {
    setSaved(false);
    if (write.state.kind !== "IDLE") write.reset();
    setDrafts((current) => ({
      ...current,
      [kind]: {
        nodes,
        version:
          current[kind] === undefined
            ? (row?.version ?? 0)
            : current[kind].version,
      },
    }));
  };
  const settle = (
    kind: (typeof KINDS)[number],
    state: (typeof rows)[number]["write"]["state"],
  ) => {
    if (state.kind === "SAVED") setDrafts(({ [kind]: _done, ...rest }) => rest);
    else if (state.kind === "REFUSED" && state.code === "VERSION_CONFLICT")
      setDrafts((current) =>
        current[kind] === undefined
          ? current
          : { ...current, [kind]: { ...current[kind], version: null } },
      );
    return state.kind === "SAVED";
  };
  const submit = async () => {
    if (problem !== undefined || locked) return;
    const results = await Promise.all(
      changed.map(async ({ kind, write, row, own, expectedVersion }) =>
        settle(
          kind,
          await write.submit((requestId) =>
            save({
              requestId,
              kind,
              ...(all ? {} : { departmentId: departmentKey }),
              // Following everybody again keeps the old steps, switched off.
              nodes: own ?? row?.nodes ?? [],
              active: own !== null,
              expectedVersion,
            } as never),
          ),
        ),
      ),
    );
    setSaved(results.every(Boolean));
  };

  const problem =
    changed.length === 0
      ? t("unchanged")
      : changed.some(({ shown }) =>
            shown.some(
              (node) => node.type === "USERS" && node.userIds.length === 0,
            ),
          )
        ? t("peopleMissing")
        : undefined;
  const waiting = Object.values(flows).find(({ outcome }) => !outcome?.ok);
  if (waiting !== undefined)
    return <HrQueryState outcome={waiting.outcome}>{() => null}</HrQueryState>;
  const edited = rows.find((row) => row.kind === editing);

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Table scroll={false} className="table-fixed">
        <TableHeader className="bg-transparent">
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className="h-auto w-[38%] p-0">
              <span className="sr-only">{t("request")}</span>
            </TableHead>
            {CHOICES.map((choice) => (
              <TableHead
                key={choice}
                scope="col"
                wrap
                className="h-auto px-0.5 pt-0 pb-2 text-center align-bottom leading-5 font-medium text-muted"
              >
                <span
                  aria-hidden="true"
                  className="mb-0.5 flex items-center justify-center gap-0.5 [&_svg]:size-4"
                >
                  {choice === "HR" ? null : <UsersRound />}
                  {choice === "LEAD_HR" ? (
                    <ArrowRight className="size-3!" />
                  ) : null}
                  {choice === "LEAD" ? null : <IdCard />}
                </span>
                {t(`choice.${choice}`)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const { kind, write, own, shown } = row;
            const Icon = KIND_ICON[kind];
            const choice = flowChoice(shown);
            const follows = own === null;
            const failed =
              write.state.kind !== "IDLE" &&
              write.state.kind !== "PENDING" &&
              write.state.kind !== "SAVED";
            return (
              <TableRow key={kind} className="hover:bg-transparent">
                <TableHead
                  scope="row"
                  wrap
                  className="h-auto p-0 text-sm font-normal"
                >
                  <span className="flex items-center">
                    <button
                      type="button"
                      onClick={() => setEditing(kind)}
                      aria-label={t("ownSteps", { request: t(`kind.${kind}`) })}
                      className="flex min-h-touch min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left focus-ring hover:bg-raised"
                    >
                      <Icon
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted"
                      />
                      <span className="min-w-0 leading-5 text-text">
                        {t(`kind.${kind}`)}
                        {choice === "CUSTOM" ? (
                          <span className="block text-xs leading-5 text-link">
                            {shown.length === 0
                              ? t("atOnce")
                              : t("choice.CUSTOM")}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    {all || follows ? null : (
                      <IconButton
                        label={t("followAll", { request: t(`kind.${kind}`) })}
                        disabled={write.locked}
                        onClick={() => set(row, null)}
                      >
                        <Undo2 aria-hidden="true" />
                      </IconButton>
                    )}
                  </span>
                  {failed ? (
                    <WriteFeedback
                      state={write.state}
                      onRetry={() =>
                        void write.retry().then((state) => settle(kind, state))
                      }
                    />
                  ) : null}
                </TableHead>
                {CHOICES.map((option) => (
                  <TableCell key={option} className="h-auto p-0">
                    <label className="flex min-h-touch cursor-pointer items-center justify-center rounded-md hover:bg-raised has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed">
                      <input
                        type="radio"
                        name={`${id}-${kind}`}
                        className="sr-only"
                        checked={choice === option}
                        disabled={write.locked}
                        aria-label={
                          follows && choice === option
                            ? t("cellFollows", {
                                request: t(`kind.${kind}`),
                                choice: t(`choice.${option}`),
                              })
                            : t("cell", {
                                request: t(`kind.${kind}`),
                                choice: t(`choice.${option}`),
                              })
                        }
                        // The pale answer is not this department's own, so a
                        // tap on it still has something to do.
                        onClick={() => {
                          if (follows) set(row, nodesOf(option));
                        }}
                        onChange={() => set(row, nodesOf(option))}
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-5 items-center justify-center rounded-full border-2",
                          choice === option
                            ? follows
                              ? "border-border-strong/50"
                              : "border-primary"
                            : "border-border-strong/60",
                        )}
                      >
                        {choice === option ? (
                          <span
                            className={cn(
                              "size-2.5 rounded-full",
                              follows ? "bg-border-strong/50" : "bg-primary",
                            )}
                          />
                        ) : null}
                      </span>
                    </label>
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <p className="border-t border-border pt-2 text-xs leading-5 text-muted">
        {all ? t("tapName") : `${t("pale")} ${t("tapName")}`}
      </p>
      <SaveBar
        state={
          pending
            ? { kind: "PENDING" }
            : saved
              ? { kind: "SAVED", value: {} }
              : { kind: "IDLE" }
        }
        onRetry={() => undefined}
        note={t(all ? "newOnly" : "departmentOnly")}
        problem={problem}
        locked={locked}
      />
      {edited === undefined ? null : (
        <FlowSteps
          kind={edited.kind}
          title={t(`kind.${edited.kind}`)}
          nodes={edited.shown}
          disabled={edited.write.locked}
          onChange={(nodes) => set(edited, nodes)}
          onClose={() => setEditing(null)}
        />
      )}
    </form>
  );
}
