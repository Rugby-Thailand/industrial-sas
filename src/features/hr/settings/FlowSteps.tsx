"use client";

import { ArrowUp, Plus, Trash2, X } from "lucide-react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import {
  SelectControl,
  type SelectControlOption,
} from "@/components/ui/SelectControl";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES } from "@/lib/navigation";

import {
  MAX_FLOW_STEPS,
  MAX_STEP_APPROVERS,
  type HrFlowKind,
} from "../../../../convex/model/hr/requests";
import { orgItems, type MasterRow } from "../HrOrgShared";
import {
  needsApproval,
  stepFrom,
  stepValue,
  type FlowNode,
} from "./approvalFlow";
import { useSettingsWords } from "./useSettingsWords";

/**
 * Steps the table has no column for: up to six, in order. Every change goes
 * straight to the table's own draft, so closing this loses nothing and Save
 * stays in one place.
 */
export function FlowSteps({
  kind,
  title,
  nodes,
  disabled,
  onChange,
  onClose,
}: {
  readonly kind: HrFlowKind;
  readonly title: string;
  readonly nodes: readonly FlowNode[];
  readonly disabled: boolean;
  readonly onChange: (nodes: readonly FlowNode[]) => void;
  readonly onClose: () => void;
}) {
  const { t } = useSettingsWords();
  const { permissions } = useHrAccess();
  const readsPeople = permissions.includes(HR_CODES.peopleRead);
  const levels = orgItems<MasterRow>(useQuery(hrRefs.levelOptions, {})) ?? [];
  const positions =
    orgItems<MasterRow>(useQuery(hrRefs.positionOptions, {})) ?? [];
  const people = useQuery(
    hrRefs.memberOptions,
    readsPeople ? {} : "skip",
  ) as unknown as
    | {
        readonly ok?: boolean;
        readonly value?: {
          readonly items?: readonly {
            readonly userId: string;
            readonly displayName: string;
          }[];
        };
      }
    | undefined;
  const members = people?.ok === true ? (people.value?.items ?? []) : [];

  const options: SelectControlOption[] = [
    ...(["SUPERVISOR", "DEPARTMENT_MANAGER", "HR"] as const).map((type) => ({
      value: type,
      label: t(`step.${type}`),
    })),
    ...levels.map((level) => ({
      value: `LEVEL:${level.id}`,
      label: t("step.level", { name: level.name }),
    })),
    ...positions.map((position) => ({
      value: `POSITION:${position.id}`,
      label: t("step.position", { name: position.name }),
    })),
    ...(readsPeople ? [{ value: "USERS", label: t("step.USERS") }] : []),
  ];
  const replace = (index: number, node: FlowNode) =>
    onChange(nodes.map((item, at) => (at === index ? node : item)));
  const last = needsApproval(kind) && nodes.length === 1;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent closeLabel={t("close")} size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <ol className="space-y-3">
            {nodes.map((node, index) => {
              const value = stepValue(node);
              return (
                <li key={index} className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="w-4 shrink-0 text-center text-sm text-muted tabular-nums"
                    >
                      {index + 1}
                    </span>
                    <SelectControl
                      className="min-w-0 flex-1"
                      label={t("stepNumber", { step: index + 1 })}
                      value={value}
                      // A level or position that was switched off keeps its
                      // place in the steps until somebody changes it.
                      options={
                        options.some((option) => option.value === value)
                          ? options
                          : [
                              ...options,
                              {
                                value,
                                label: t(
                                  node.type === "USERS"
                                    ? "step.USERS"
                                    : "step.gone",
                                ),
                              },
                            ]
                      }
                      placeholder={t("step.choose")}
                      emptyLabel={t("step.choose")}
                      disabled={disabled}
                      onValueChange={(next) => {
                        if (next !== value) replace(index, stepFrom(next));
                      }}
                    />
                    <IconButton
                      label={t("stepUp", { step: index + 1 })}
                      disabled={disabled || index === 0}
                      onClick={() =>
                        onChange(
                          nodes.map((item, at) =>
                            at === index - 1
                              ? node
                              : at === index
                                ? nodes[index - 1]!
                                : item,
                          ),
                        )
                      }
                    >
                      <ArrowUp aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label={t("stepRemove", { step: index + 1 })}
                      disabled={disabled || last}
                      onClick={() =>
                        onChange(nodes.filter((_, at) => at !== index))
                      }
                    >
                      <Trash2 aria-hidden="true" />
                    </IconButton>
                  </div>
                  {node.type === "USERS" ? (
                    <People
                      userIds={node.userIds}
                      members={members}
                      disabled={disabled || !readsPeople}
                      onChange={(userIds) =>
                        replace(index, { type: "USERS", userIds })
                      }
                    />
                  ) : null}
                </li>
              );
            })}
          </ol>
          {nodes.length === 0 ? (
            <p className="text-sm leading-6 text-text">{t("noSteps")}</p>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            disabled={disabled || nodes.length >= MAX_FLOW_STEPS}
            onClick={() => onChange([...nodes, { type: "HR" }])}
          >
            <Plus aria-hidden="true" />
            {t("stepAdd")}
          </Button>
          <p className="text-xs leading-5 text-muted">
            {t(needsApproval(kind) ? "stepsNeeded" : "stepsHint")}
          </p>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button">{t("done")}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Named people for one step; the first to answer decides. */
function People({
  userIds,
  members,
  disabled,
  onChange,
}: {
  readonly userIds: readonly string[];
  readonly members: readonly {
    readonly userId: string;
    readonly displayName: string;
  }[];
  readonly disabled: boolean;
  readonly onChange: (userIds: readonly string[]) => void;
}) {
  const { t } = useSettingsWords();
  const nameOf = (userId: string) =>
    members.find((member) => member.userId === userId)?.displayName;
  const unnamed = userIds.filter((userId) => nameOf(userId) === undefined);
  return (
    <div className="space-y-1 pl-6">
      <ul>
        {userIds.map((userId) => {
          const name = nameOf(userId);
          return name === undefined ? null : (
            <li key={userId} className="flex items-center gap-1 text-sm">
              <span className="min-w-0 flex-1 leading-6 wrap-anywhere">
                {name}
              </span>
              <IconButton
                label={t("personRemove", { name })}
                disabled={disabled}
                onClick={() => onChange(userIds.filter((id) => id !== userId))}
              >
                <X aria-hidden="true" />
              </IconButton>
            </li>
          );
        })}
      </ul>
      {unnamed.length === 0 ? null : (
        <p className="text-sm leading-6 text-muted">
          {t("peopleHidden", { count: unnamed.length })}
        </p>
      )}
      {disabled || userIds.length >= MAX_STEP_APPROVERS ? null : (
        <SelectControl
          label={t("personAdd")}
          value=""
          placeholder={t("personAdd")}
          emptyLabel={t("personAdd")}
          options={members
            .filter((member) => !userIds.includes(member.userId))
            .map((member) => ({
              value: member.userId,
              label: member.displayName,
            }))}
          onValueChange={(userId) => {
            if (userId !== "") onChange([...userIds, userId]);
          }}
        />
      )}
    </div>
  );
}
