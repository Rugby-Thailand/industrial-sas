"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { SelectControl } from "@/components/ui/SelectControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Tag } from "@/components/ui/Tag";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { staffLineRefs, type StaffLineAgent } from "@/lib/convex/staffLineApi";

import { CHAT_AGENTS } from "../../../convex/model/chat/agents";
import { valueOf } from "./staffLineShared";

/** Provider brand names, the same in every language. */
const PROVIDERS = [
  { value: "openrouter", label: "OpenRouter" },
  { value: "openai", label: "OpenAI" },
] as const;

const SAVE_ERRORS = ["MODEL_INVALID", "BUDGET_INVALID", "DENIED"] as const;
const saveErrorKey = (code: string) =>
  (SAVE_ERRORS as readonly string[]).includes(code) ? code : "UNKNOWN";

/**
 * Staff LINE → Agents (5.11, 5.13): each agent's switch, provider, model and
 * monthly budget, with this month's spend, the USD/THB rate it is priced at
 * and the 80% and 100% notices.
 * Everyone with Staff LINE read access sees it; only managers edit.
 */
export function AgentsTab({ canManage }: { readonly canManage: boolean }) {
  const t = useTranslations("StaffLine.agents");
  const common = useTranslations("StaffLine");
  const format = useFormatter();
  const outcome = useQuery(staffLineRefs.agents, {});

  if (outcome === undefined)
    return (
      <LedgerPanelStatus
        state={{ kind: "LOADING" }}
        label={common("loading")}
      />
    );
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
      />
    );
  const { agents, usdThbRate, rateDate } = outcome.value;
  const notices = agents.filter((agent) => agent.state !== "ok");
  const rate = format.number(usdThbRate, { maximumFractionDigits: 4 });
  return (
    <section className="space-y-4" aria-label={t("title")}>
      <SectionHeader title={t("title")} helpText={t("summary")} />
      <p className="text-sm text-muted" data-testid="staff-line-agents-rate">
        {rateDate
          ? t("rate", {
              rate,
              date: format.dateTime(new Date(rateDate), {
                dateStyle: "medium",
                timeZone: "UTC",
              }),
            })
          : t("rateFallback", { rate })}
      </p>
      {notices.map((agent) => (
        <Notice
          key={agent.key}
          tone={agent.state === "reached" ? "danger" : "warning"}
          title={t(
            agent.state === "reached" ? "reachedTitle" : "warningTitle",
            {
              agent: t(`names.${agent.key}`),
            },
          )}
          body={t(agent.state === "reached" ? "reachedBody" : "warningBody")}
          testId={`staff-line-agent-notice-${agent.key}`}
        />
      ))}
      <div className="grid gap-4 lg:grid-cols-2">
        {agents.map((agent) => (
          <AgentCard key={agent.key} agent={agent} canManage={canManage} />
        ))}
      </div>
    </section>
  );
}

function AgentCard({
  agent,
  canManage,
}: {
  readonly agent: StaffLineAgent;
  readonly canManage: boolean;
}) {
  const t = useTranslations("StaffLine.agents");
  const format = useFormatter();
  const baseId = useId();
  const update = useMutation(staffLineRefs.updateAgent);
  const operation = useAsyncOperation({
    scope: `staff-line-agent-${agent.key}`,
    describeError: (code) => t(`errors.${saveErrorKey(code)}`),
    navigation: "write",
  });
  const [enabled, setEnabled] = useState(agent.enabled);
  const [provider, setProvider] = useState<string>(agent.provider);
  const [model, setModel] = useState(agent.model);
  const [budget, setBudget] = useState(String(agent.budgetThb));
  const [saved, setSaved] = useState(false);
  const spec = CHAT_AGENTS[agent.key];
  const baht = (value: number) =>
    format.number(value, { style: "currency", currency: "THB" });
  const percent =
    agent.budgetThb > 0
      ? Math.floor(agent.spentSatang / agent.budgetThb)
      : null;
  const dirty =
    enabled !== agent.enabled ||
    provider !== agent.provider ||
    model !== agent.model ||
    budget !== String(agent.budgetThb);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    void operation.run(
      async () => {
        const result = valueOf(
          await update({
            key: agent.key,
            enabled,
            provider: provider === "openai" ? "openai" : "openrouter",
            model: model.trim(),
            budgetThb: Number(budget),
          }),
        );
        if (!result.saved) throw new Error(result.code);
      },
      () => operation.complete(() => setSaved(true)),
    );
  };

  return (
    <Panel
      appearance="surface"
      className="space-y-3"
      data-testid={`staff-line-agent-${agent.key}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{t(`names.${agent.key}`)}</h3>
        <div className="flex items-center gap-2">
          <Tag tone="neutral">{t(`levels.${spec.level}`)}</Tag>
          <StatusBadge
            tone={agent.enabled ? "success" : "muted"}
            label={t(agent.enabled ? "on" : "off")}
          />
        </div>
      </div>
      <p className="text-sm text-muted">{t(`topics.${agent.key}`)}</p>
      <p
        className="text-sm"
        data-testid={`staff-line-agent-spend-${agent.key}`}
      >
        {t("spend", {
          spent: baht(agent.spentSatang / 100),
          budget: baht(agent.budgetThb),
        })}
        {percent !== null && percent >= 80 ? ` · ${percent}%` : null}
      </p>
      <form className="space-y-3" onSubmit={submit}>
        <CheckboxField
          label={t("enabled")}
          checked={enabled}
          disabled={!canManage || operation.busy}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField id={`${baseId}-provider`} label={t("provider")}>
            {(field) => (
              <SelectControl
                id={field.id}
                value={provider}
                onValueChange={setProvider}
                options={PROVIDERS}
                placeholder={t("provider")}
                emptyLabel={t("provider")}
                disabled={!canManage || operation.busy}
                testId={`staff-line-agent-provider-${agent.key}`}
              />
            )}
          </FormField>
          <FormField id={`${baseId}-model`} label={t("model")}>
            {(field) => (
              <Input
                {...field}
                value={model}
                maxLength={120}
                disabled={!canManage || operation.busy}
                onChange={(event) => setModel(event.target.value)}
              />
            )}
          </FormField>
          <FormField id={`${baseId}-budget`} label={t("budget")}>
            {(field) => (
              <Input
                {...field}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={budget}
                disabled={!canManage || operation.busy}
                onChange={(event) => setBudget(event.target.value)}
              />
            )}
          </FormField>
        </div>
        <ErrorNotice message={operation.error || null} />
        {canManage ? (
          <div className="flex items-center gap-3">
            <Button
              type="submit"
              size="sm"
              disabled={!dirty}
              pending={operation.busy}
              pendingLabel={t("saving")}
            >
              {t("save")}
            </Button>
            {saved && !dirty ? (
              <span role="status" className="text-sm text-muted">
                {t("saved")}
              </span>
            ) : null}
          </div>
        ) : null}
      </form>
    </Panel>
  );
}
