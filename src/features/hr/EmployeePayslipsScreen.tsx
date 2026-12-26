"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@/lib/convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";

import { formatBusinessDate } from "./format";
import {
  Facts,
  HrGate,
  HrInlineError,
  HrQueryState,
  useHrBack,
} from "./HrShared";
import {
  downloadPrivatePayslip,
  PayslipAccessError,
  requirePayslipOutcome,
} from "./payslipClient";
import { useFreshAccess, type FreshClient } from "./useFreshAccess";
import { HrStackFirst, useHrCursorStack } from "./HrPagedList";

type List = Extract<RefValue<typeof hrRefs.payslips>, { ok: true }>;
type Metadata = List["items"][number];
type Detail = {
  readonly gross: number;
  readonly deductions: number;
  readonly net: number;
};

export function HrPayslipsScreen({ rowId }: { readonly rowId?: string }) {
  const t = useTranslations("Hr.payslips");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} helpText={t("summary")} {...back} />
      <HrGate code={HR_CODES.self}>
        {rowId ? <ExactPayslip rowId={rowId} /> : <PayslipList />}
      </HrGate>
    </>
  );
}
function ExactPayslip({ rowId }: { readonly rowId: string }) {
  const outcome = useQuery(hrRefs.payslipMetadata, { rowId });
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        outcome?.ok ? (
          outcome.value.ok ? (
            <PayslipCard row={outcome.value.item} policy={outcome.value} />
          ) : (
            <PayslipGate code={outcome.value.code} />
          )
        ) : null
      }
    </HrQueryState>
  );
}
function PayslipList() {
  const t = useTranslations("Hr.payslips");
  const [cursors, , nav] = useHrCursorStack("payslips");
  const cursor = cursors.at(-1);
  const outcome = useQuery(hrRefs.payslips, cursor ? { cursor } : {});
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        outcome?.ok ? (
          outcome.value.ok ? (
            <div className="space-y-4">
              {outcome.value.items.length ? (
                <ul className="space-y-3">
                  {outcome.value.items.map((row) => (
                    <li key={row.id}>
                      {outcome.value.ok ? (
                        <PayslipCard row={row} policy={outcome.value} />
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title={t("empty")} />
              )}
              <div className="flex flex-wrap gap-3">
                <HrStackFirst nav={nav} guard={guardedNavigate} />
                <Button
                  variant="outline"
                  disabled={!nav.canPrevious}
                  onClick={() => guardedNavigate(() => nav.previous())}
                >
                  {t("previous")}
                </Button>
                <Button
                  variant="outline"
                  disabled={outcome.value.isDone}
                  onClick={() => {
                    if (outcome.value.ok) {
                      const next = outcome.value.continueCursor;
                      guardedNavigate(() => nav.next(next));
                    }
                  }}
                >
                  {t("next")}
                </Button>
              </div>
            </div>
          ) : (
            <PayslipGate code={outcome.value.code} />
          )
        ) : null
      }
    </HrQueryState>
  );
}
function PayslipGate({ code }: { readonly code: string }) {
  const t = useTranslations("Hr.payslips");
  return code === "POLICY_NOT_ACTIVE" ||
    code === "PAYSLIP_CAPABILITY_UNAVAILABLE" ? (
    <Notice tone="warning" title={t("gate")} body={t("gateHint")} />
  ) : (
    <HrInlineError code={code} />
  );
}
function PayslipCard({
  row,
  policy,
}: {
  readonly row: Metadata;
  readonly policy: Pick<
    List,
    | "verificationMinutes"
    | "policyVersionId"
    | "capabilityAvailable"
    | "policyChangesAt"
  >;
}) {
  const t = useTranslations("Hr.payslips");
  const locale = useLocale();
  const environment = useAppEnvironment();
  return (
    <Panel className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-text">
            {formatBusinessDate(row.from, locale)} –{" "}
            {formatBusinessDate(row.to, locale)}
          </h2>
          <p className="text-sm text-muted">
            {t("paymentDate")}: {formatBusinessDate(row.paymentDate, locale)}
          </p>
        </div>
        <StatusBadge
          tone={row.superseded ? "muted" : "neutral"}
          label={
            row.superseded
              ? t("superseded")
              : t("version", { version: row.version })
          }
        />
      </div>
      {row.superseded ? null : environment.identityConfigured &&
        environment.convexUrl &&
        policy.capabilityAvailable ? (
        <SensitiveStatement row={row} policy={policy} />
      ) : (
        <Notice tone="warning" title={t("gate")} body={t("gateHint")} />
      )}
    </Panel>
  );
}

/** Amounts open through `useFreshAccess`, outside the live query cache. */
function SensitiveStatement({
  row,
  policy,
}: {
  readonly row: Metadata;
  readonly policy: Pick<
    List,
    | "verificationMinutes"
    | "policyVersionId"
    | "capabilityAvailable"
    | "policyChangesAt"
  >;
}) {
  const auth = useAuth();
  const access = useHrAccess();
  const scope = `${access.identityKey ?? ""}:${auth.sessionId ?? ""}:${String(auth.isSignedIn)}:${policy.policyVersionId}:${row.id}:${row.version}`;
  return <SensitiveStatementBody key={scope} row={row} scope={scope} />;
}
/** The company profile's employer identity returned with a statement document. */
interface PayslipEmployer {
  readonly name: string;
  readonly taxId: string;
  /** Address line, sub-district, district, province and postcode, in order. */
  readonly address: string;
  readonly addressEn?: string | undefined;
}
function payslipEmployer(value: unknown): PayslipEmployer | null {
  const employer = value as Record<string, unknown> | null | undefined;
  const parts = [
    "address",
    "subDistrict",
    "district",
    "province",
    "postcode",
  ].map((key) => employer?.[key]);
  return typeof employer?.name === "string" &&
    typeof employer.taxId === "string" &&
    parts.every((part) => typeof part === "string")
    ? {
        name: employer.name,
        taxId: employer.taxId,
        address: (parts as string[])
          .map((part) => part.trim())
          .filter(Boolean)
          .join(" "),
        ...(typeof employer.addressEn === "string" &&
        employer.addressEn.trim() !== ""
          ? { addressEn: employer.addressEn.trim() }
          : {}),
      }
    : null;
}

function SensitiveStatementBody({
  row,
  scope,
}: {
  readonly row: Metadata;
  readonly scope: string;
}) {
  const t = useTranslations("Hr.payslips");
  const locale = useLocale();
  const {
    shown: exposed,
    pending,
    error,
    ready,
    hide,
    run,
  } = useFreshAccess<Detail>(scope);
  // The same download keeps its request until the server answers it.
  const ticketIntent = useRef<string | null>(null);
  useEffect(() => () => void (ticketIntent.current = null), []);
  const employerHeading = useId();
  // The employer issuing the last downloaded statement (not sensitive).
  const [employer, setEmployer] = useState<{
    scope: string;
    value: PayslipEmployer;
  } | null>(null);
  // Time can advance past a scheduled policy boundary without a reactive DB write.
  const metadataOf = async ({ http }: FreshClient) => {
    const metadata = requirePayslipOutcome(
      await http.query(hrRefs.payslipMetadata, { rowId: row.id }),
    );
    if (!metadata.ok) throw new PayslipAccessError(metadata.code);
    if (!metadata.capabilityAvailable)
      throw new PayslipAccessError("PAYSLIP_CAPABILITY_UNAVAILABLE");
    return metadata;
  };
  const reveal = () =>
    run(
      async (client) => {
        const metadata = await metadataOf(client);
        const detail = await client.ask(
          hrRefs.payslipDetail,
          { rowId: row.id },
          { minutes: metadata.verificationMinutes },
        );
        if (
          typeof detail.gross !== "number" ||
          typeof detail.deductions !== "number" ||
          typeof detail.net !== "number" ||
          typeof detail.expiresAt !== "number" ||
          typeof detail.policyVersionId !== "string"
        )
          throw new PayslipAccessError("FAILED");
        if (detail.policyVersionId !== metadata.policyVersionId)
          throw new PayslipAccessError("PAYSLIP_POLICY_CHANGED");
        return {
          value: {
            gross: detail.gross,
            deductions: detail.deductions,
            net: detail.net,
          },
          until: Math.min(
            detail.expiresAt,
            metadata.policyChangesAt ?? Infinity,
          ),
        };
      },
      (shown) => shown,
    );
  const download = async () => {
    const requestId = (ticketIntent.current ??= crypto.randomUUID());
    const outcome = await run(
      async (client) => {
        const metadata = await metadataOf(client);
        const minutes = metadata.verificationMinutes;
        const ticket = await client.ask(
          hrRefs.payslipTicket,
          { rowId: row.id },
          { requestId, minutes },
        );
        const document = await client.ask(
          hrRefs.payslipDocument,
          { ticketId: ticket.documentId },
          { requestId: `${requestId}_document`, minutes },
        );
        if (
          typeof document.base64 !== "string" ||
          typeof document.sha256 !== "string" ||
          typeof document.expiresAt !== "number" ||
          typeof document.fileName !== "string"
        )
          throw new PayslipAccessError("FAILED");
        if (document.policyVersionId !== metadata.policyVersionId)
          throw new PayslipAccessError("PAYSLIP_POLICY_CHANGED");
        return {
          document: {
            base64: document.base64,
            sha256: document.sha256,
            expiresAt: document.expiresAt,
            fileName: document.fileName,
          },
          employer: payslipEmployer(document.employer),
        };
      },
      async ({ document, employer }, isCurrent) => {
        await downloadPrivatePayslip(document, isCurrent);
        ticketIntent.current = null;
        if (isCurrent() && employer !== null)
          setEmployer({ scope, value: employer });
        return null;
      },
    );
    // Only a refused download ends that download's retry identity.
    if (outcome === "REFUSED") ticketIntent.current = null;
  };
  const money = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "THB",
  });
  return (
    <div className="space-y-4">
      {exposed ? (
        <>
          <Facts
            items={[
              {
                label: t("gross"),
                value: money.format(exposed.value.gross / 100),
              },
              {
                label: t("deductions"),
                value: money.format(exposed.value.deductions / 100),
              },
              { label: t("net"), value: money.format(exposed.value.net / 100) },
            ]}
          />
          <p className="text-xs text-muted">{t("expiry")}</p>
        </>
      ) : (
        <p className="font-medium text-muted" data-testid="hr-payslip-masked">
          {t("masked")}
        </p>
      )}
      {employer?.scope === scope ? (
        <section aria-labelledby={employerHeading} className="space-y-2">
          <h3 id={employerHeading} className="text-sm font-semibold text-text">
            {t("employer")}
          </h3>
          <Facts
            dense
            items={[
              { label: t("employerName"), value: employer.value.name },
              { label: t("employerTaxId"), value: employer.value.taxId },
              {
                label: t("employerAddress"),
                value:
                  employer.value.addressEn === undefined ? (
                    employer.value.address
                  ) : (
                    <>
                      <span className="block">{employer.value.address}</span>
                      <span className="block">{employer.value.addressEn}</span>
                    </>
                  ),
              },
            ]}
          />
        </section>
      ) : null}
      {error ? (
        <Notice
          tone="warning"
          role="alert"
          title={t(
            error === "PAYSLIP_SOURCE_INTEGRITY_FAILED"
              ? "integrity"
              : error === "PAYSLIP_TICKET_EXPIRED" ||
                  error === "REVERIFICATION_REQUIRED" ||
                  error === "EXPIRED" ||
                  error === "PAYSLIP_POLICY_CHANGED"
                ? "expired"
                : "failed",
          )}
        />
      ) : null}
      <div className="flex flex-wrap gap-3">
        {exposed ? (
          <Button variant="outline" onClick={hide}>
            {t("hide")}
          </Button>
        ) : (
          <Button disabled={pending || !ready} onClick={() => void reveal()}>
            {pending ? t("pending") : t("reveal")}
          </Button>
        )}
        <Button
          variant="outline"
          disabled={pending || !ready}
          onClick={() => void download()}
        >
          {t("download")}
        </Button>
      </div>
    </div>
  );
}
