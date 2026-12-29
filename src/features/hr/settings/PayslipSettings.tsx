"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  useDraftGuard,
  usePendingGuard,
} from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import type { PolicyConfig } from "../../../../convex/model/hr/policy";
import { validatePolicy } from "../../../../convex/model/hr/policy";

import { HrInlineError, HrQueryState, WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";

type Policy = RefValue<typeof hrRefs.policyCurrent>;
type ReadyPolicy = Extract<Policy, { ok: true }>;
const FIELDS = ["verificationMinutes", "downloadSeconds"] as const;
const capability = "PAYSLIPS";

/** Payslips: a draft until HR explicitly activates the saved version. */
export function PayslipSettings() {
  const outcome = useQuery(hrRefs.policyCurrent, { capability });
  return (
    <div className="max-w-3xl">
      <HrQueryState outcome={outcome}>
        {() =>
          outcome?.ok ? (
            outcome.value.ok ? (
              <PolicyEditor policy={outcome.value} />
            ) : (
              <HrInlineError code={outcome.value.code} />
            )
          ) : null
        }
      </HrQueryState>
    </div>
  );
}

function PolicyEditor({ policy }: { readonly policy: ReadyPolicy }) {
  const t = useTranslations("Hr.policy");
  const id = useId();
  const save = useMutation(hrRefs.savePolicyDraft);
  const activate = useMutation(hrRefs.activatePolicy);
  const write = useHrWrite(`policy-draft:${capability}`);
  const activating = useHrWrite(`policy-activate:${capability}`);
  const [baseline, setBaseline] = useState(policy.draft);
  const [config, setConfig] = useState<PolicyConfig>(policy.draft.config);
  const [effectiveDate, setDate] = useState(policy.draft.effectiveDate);
  const [coverageConfirmed, setCoverage] = useState(false);
  const [existingBenefitsReviewed, setBenefits] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const dirty =
    JSON.stringify(config) !== JSON.stringify(baseline.config) ||
    effectiveDate !== baseline.effectiveDate;
  const locked = write.locked || activating.locked;
  const reset = () => {
    setConfig(policy.draft.config);
    setDate(policy.draft.effectiveDate);
    setBaseline(policy.draft);
    setInvalid(false);
    write.reset();
  };
  useDraftGuard(dirty, reset, write.pending || activating.pending);
  usePendingGuard(activating.pending);
  const saveDraft = async () => {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) ||
      validatePolicy(config) !== null
    ) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    const snapshot = { config: { ...config }, effectiveDate };
    const result = await write.submit((requestId) =>
      save({
        requestId,
        capability,
        expectedVersion: baseline.version,
        ...snapshot,
      }),
    );
    if (result.kind === "SAVED") {
      activating.reset();
      setBaseline({
        ...baseline,
        ...snapshot,
        version:
          typeof result.value.version === "number"
            ? result.value.version
            : baseline.version + 1,
      });
    }
  };
  return (
    <div className="space-y-5">
      <Notice
        tone={policy.active ? "success" : "warning"}
        title={
          policy.active
            ? t("active", { version: policy.active.version })
            : t("inactive")
        }
      />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void saveDraft();
        }}
        noValidate
        className="space-y-4"
      >
        <fieldset
          disabled={locked}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <FormField id={`${id}-effective`} label={t("effectiveDate")} required>
            {(field) => (
              <Input
                {...field}
                type="date"
                value={effectiveDate}
                onChange={(event) => setDate(event.target.value)}
              />
            )}
          </FormField>
          {FIELDS.map((field) => (
            <FormField
              key={field}
              id={`${id}-${field}`}
              label={t(field)}
              required
            >
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={field === "verificationMinutes" ? 2 : 1}
                  max={field === "verificationMinutes" ? 15 : 60}
                  step={1}
                  value={config[field]}
                  onChange={(event) =>
                    setConfig((previous) => ({
                      ...previous,
                      [field]: Number(event.target.value),
                    }))
                  }
                />
              )}
            </FormField>
          ))}
          <label className="flex min-h-touch items-center gap-3 text-sm">
            <CheckboxControl
              checked={config.requireFileHash}
              onChange={(event) =>
                setConfig((previous) => ({
                  ...previous,
                  requireFileHash: event.target.checked,
                }))
              }
            />
            {t("requireFileHash")}
          </label>
        </fieldset>
        {invalid ? (
          <Notice tone="danger" role="alert" title={t("invalid")} />
        ) : null}
        <WriteFeedback
          state={write.state}
          onRetry={() =>
            void write.retry().then((result) => {
              if (result.kind === "SAVED")
                setBaseline({
                  ...baseline,
                  config: { ...config },
                  effectiveDate,
                  version:
                    typeof result.value.version === "number"
                      ? result.value.version
                      : baseline.version + 1,
                });
            })
          }
        />
        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            disabled={locked || (!dirty && baseline.version > 0)}
          >
            {write.pending ? t("saving") : t("save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={locked || !dirty}
            onClick={reset}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
      <section
        className="space-y-3 border-t border-border pt-4"
        aria-labelledby={`${id}-readiness`}
      >
        <h3 id={`${id}-readiness`} className="font-semibold text-text">
          {t("readiness")}
        </h3>
        {policy.blockers.length ? (
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            {policy.blockers.map((blocker) => (
              <li key={blocker}>
                {t.has(`blockers.${blocker.split(":")[0]}`)
                  ? t(`blockers.${blocker.split(":")[0]}`, {
                      detail: blocker.split(":").slice(1).join(" · "),
                    })
                  : blocker}
              </li>
            ))}
          </ul>
        ) : null}
        {dirty ? (
          <p className="text-sm text-muted">{t("dirtyActivate")}</p>
        ) : baseline.version === 0 ? (
          <p className="text-sm text-muted">{t("policyMissing")}</p>
        ) : null}
        <label className="flex min-h-touch items-start gap-3 text-sm">
          <CheckboxControl
            disabled={locked}
            checked={coverageConfirmed}
            onChange={(event) => setCoverage(event.target.checked)}
          />
          {t("coverageConfirmed")}
        </label>
        <label className="flex min-h-touch items-start gap-3 text-sm">
          <CheckboxControl
            disabled={locked}
            checked={existingBenefitsReviewed}
            onChange={(event) => setBenefits(event.target.checked)}
          />
          {t("benefitsReviewed")}
        </label>
        <Button
          disabled={
            locked ||
            activating.state.kind === "SAVED" ||
            dirty ||
            baseline.version === 0 ||
            !coverageConfirmed ||
            !existingBenefitsReviewed ||
            policy.blockers.length > 0
          }
          onClick={() =>
            void activating.submit((requestId) =>
              activate({
                requestId,
                capability,
                expectedVersion: baseline.version,
                coverageConfirmed,
                existingBenefitsReviewed,
              }),
            )
          }
        >
          {t("activate")}
        </Button>
        <WriteFeedback
          state={activating.state}
          onRetry={() => void activating.retry()}
        />
      </section>
    </div>
  );
}
