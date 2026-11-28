"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { resolveLineWebhookUrl } from "@/features/customerLine/lineApi";
import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useDispatchOrigin } from "@/hooks/useDispatchOrigin";
import { Link, useRouter } from "@/i18n/navigation";
import { failureCodeOf } from "@/lib/convex/ledgerState";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQueryParams } from "@/lib/deepLink";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";

import {
  ASSISTANT_ENABLED,
  ASSISTANT_ROOT,
  REQUEST_TAB,
  lineChatHref,
} from "./assistantRoutes";
import { useAssistantIdentity } from "./AssistantIdentityGuard";
import { issueLeaveGrant } from "./leavePrefill";

const REF = /^[a-zA-Z0-9_-]{22}$/;
const HANDOFF_ROUTES = {
  LEAVE: `${ROUTES.hrLeave}?new=1`,
  PERSONAL_LEAVE: `${ROUTES.hrLeave}?new=1`,
  CORRECTION: ROUTES.hrTime,
  REQUESTS: REQUEST_TAB.leave,
  TASKS: ASSISTANT_ROOT.tasks,
  TODAY: ROUTES.hrToday,
} as const;

function safeLinkRedirect(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (
      url.origin !== "https://access.line.me" ||
      url.username ||
      url.password ||
      url.hash ||
      url.pathname !== "/dialog/bot/accountLink" ||
      !url.searchParams.get("linkToken") ||
      !url.searchParams.get("nonce")
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function HrLineScreen() {
  const t = useTranslations("Hr.line");
  const params = useQueryParams();
  const ref = params.get("ref");
  const link = params.get("link");
  const invalid =
    (ref !== null && !REF.test(ref)) ||
    (link !== null && !REF.test(link)) ||
    (ref !== null && link !== null);
  const admin = useHrCan(HR_CODES.admin);
  const self = useHrCan(HR_CODES.self);
  const access = useHrAccess();
  const identity = useAssistantIdentity();
  return (
    <>
      <PageHeader title={t("title")} backFallbackHref={ROUTES.hrProfile} />
      <div className="max-w-2xl space-y-5">
        {!ASSISTANT_ENABLED || invalid ? (
          <LineUnavailable />
        ) : access.status === "LOADING" ||
          (access.status === "READY" && !identity) ? (
          <p role="status">{t("checking")}</p>
        ) : ref ? (
          self ? (
            <LineHandoff key={`${access.identityKey}:${ref}`} refId={ref} />
          ) : (
            <LineUnavailable />
          )
        ) : link ? (
          self ? (
            <LineAccount key={`${access.identityKey}:${link}`} link={link} />
          ) : (
            <LineUnavailable />
          )
        ) : (
          <>
            {self ? <LineAccount key={`self:${access.identityKey}`} /> : null}
            {admin ? <LineAdmin key={`admin:${access.identityKey}`} /> : null}
            {!self && !admin ? <LineUnavailable /> : null}
          </>
        )}
      </div>
    </>
  );
}

function LineUnavailable() {
  const t = useTranslations("Hr.line");
  return (
    <Notice
      tone="neutral"
      title={t("unavailable")}
      body={t("unavailableHint")}
      action={
        <Button asChild variant="outline">
          <Link href={ROUTES.hrToday}>{t("today")}</Link>
        </Button>
      }
    />
  );
}

/** Capture immediately changing Clerk actor as well as the last settled Convex
 * employee. Late results from a sign-out or company switch are ignored. */
function useLineActor() {
  const identity = useAssistantIdentity()?.identity;
  return {
    actor: identity,
    identity,
    captureOrigin: useDispatchOrigin(identity),
  };
}

function LineHandoff({ refId }: { readonly refId: string }) {
  const t = useTranslations("Hr.line");
  const router = useRouter();
  const locale = useLocale();
  const resolve = useMutation(hrRefs.resolveLineHandoff);
  const { actor, identity, captureOrigin } = useLineActor();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!actor || !identity) return;
    let stopped = false;
    const isCurrent = captureOrigin();
    const stillHere = () => !stopped && isCurrent();
    void resolve({ ref: refId })
      .then((response) => {
        if (!stillHere()) return;
        if (!response.ok || !response.value.ok) {
          setUnavailable(true);
          return;
        }
        const handoff = response.value;
        const destination = HANDOFF_ROUTES[handoff.target];
        if (!destination) {
          setUnavailable(true);
          return;
        }
        guardedNavigate(
          () => {
            if (!stillHere()) return;
            const startsLeave =
              handoff.target === "LEAVE" || handoff.target === "PERSONAL_LEAVE";
            const prefill =
              handoff.fixedType === "PERSONAL"
                ? { type: "PERSONAL" as const }
                : {};
            const target = startsLeave
              ? `${destination}&g=${issueLeaveGrant(identity, locale, prefill, handoff.handoffId)}`
              : destination;
            router.replace(target);
          },
          {
            isValid: stillHere,
            onCancel: () => {
              if (stillHere()) setUnavailable(true);
            },
          },
        );
      })
      .catch(() => {
        if (stillHere()) setUnavailable(true);
      });
    return () => {
      stopped = true;
    };
  }, [actor, captureOrigin, identity, locale, refId, resolve, router]);
  if (unavailable) return <LineUnavailable />;
  return (
    <p role="status" className="text-sm text-muted">
      {t("checking")}
    </p>
  );
}

function LineAccount({ link }: { readonly link?: string }) {
  const t = useTranslations("Hr.line");
  const context = useQuery(
    hrRefs.lineContext,
    link === undefined ? {} : { link },
  );
  const confirm = useMutation(hrRefs.confirmLineLink);
  const unlink = useMutation(hrRefs.unlinkLine);
  const { actor, captureOrigin } = useLineActor();
  const [pending, setPending] = useState(false);
  const [replacementConsent, setReplacementConsent] = useState<string>();
  const [unlinkConfirmed, setUnlinkConfirmed] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const { settle } = usePendingGuard(pending);

  const preview =
    context?.ok && context.value.link?.ok ? context.value.link : undefined;
  const replace =
    preview?.replacementRef != null &&
    replacementConsent === preview.replacementRef;

  async function changeBinding(kind: "link" | "unlink") {
    if (
      !actor ||
      busy.current ||
      (kind === "link" &&
        (!link || !preview || (preview.replacesOther && !replace)))
    )
      return;
    const stillHere = captureOrigin();
    busy.current = true;
    setPending(true);
    setFailed(false);
    try {
      if (kind === "link" && link) {
        const response = await confirm({
          link,
          replace,
          ...(replace ? { replacementRef: replacementConsent } : {}),
        });
        if (!stillHere()) return;
        const href =
          response.ok && response.value.ok
            ? safeLinkRedirect(response.value.redirectUrl)
            : undefined;
        if (href) {
          // The LINE redirect is a full document navigation. Release this
          // write's unload guard before assigning the validated provider URL.
          settle(() => {
            if (stillHere()) window.location.assign(href);
          });
        } else {
          setReplacementConsent(undefined);
          setFailed(true);
        }
      } else {
        const response = await unlink({});
        if (!stillHere()) return;
        if (!response.ok) setFailed(true);
        setUnlinkConfirmed(false);
      }
    } catch {
      if (stillHere()) setFailed(true);
    } finally {
      busy.current = false;
      if (stillHere()) setPending(false);
    }
  }

  if (context === undefined) return <p role="status">{t("checking")}</p>;
  if (!context.ok || (link && !context.value.link?.ok))
    return <LineUnavailable />;
  const account = context.value;
  const start = link && account.link?.ok ? account.link : undefined;
  const chat = lineChatHref(account.basicId);
  return (
    <Panel className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{t(start ? "confirmTitle" : "title")}</h2>
        {start ? null : (
          <StatusBadge
            tone={account.status === "linked" ? "success" : "muted"}
            label={t(`status.${account.status}`)}
          />
        )}
      </div>
      {start ? (
        <div className="space-y-3">
          <p className="text-sm text-muted">{t("confirmHint")}</p>
          <p className="text-sm font-semibold">
            {start.employeeName} · {start.organizationName}
          </p>
          {start.replacesOther ? (
            <CheckboxField
              label={t("replace")}
              checked={replace}
              disabled={pending}
              onChange={(event) =>
                setReplacementConsent(
                  event.target.checked ? start.replacementRef : undefined,
                )
              }
            />
          ) : null}
          <Button
            type="button"
            disabled={pending || (start.replacesOther && !replace)}
            onClick={() => void changeBinding("link")}
          >
            {t("confirm")}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            {t(account.available ? "about" : "notConfigured")}
          </p>
          {chat && account.available ? (
            <Button asChild variant="outline">
              <a href={chat} rel="noreferrer">
                {t("openChat")}
              </a>
            </Button>
          ) : null}
          {account.status === "linked" ? (
            <div className="space-y-2 border-t border-border pt-3">
              <CheckboxField
                label={t("unlinkConsent")}
                checked={unlinkConfirmed}
                disabled={pending}
                onChange={(event) => setUnlinkConfirmed(event.target.checked)}
              />
              <Button
                variant="outline"
                type="button"
                disabled={pending || !unlinkConfirmed}
                onClick={() => void changeBinding("unlink")}
              >
                {t("unlink")}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {failed ? (
        <p role="alert" className="text-sm text-danger">
          {t("changeFailed")}
        </p>
      ) : null}
    </Panel>
  );
}

function LineAdmin() {
  const t = useTranslations("Hr.line");
  const admin = useQuery(hrRefs.lineAdminStatus, {});
  const connect = useAction(hrRefs.connectLine);
  const setEnabled = useMutation(hrRefs.setLineEnabled);
  const disconnect = useMutation(hrRefs.disconnectLine);
  const remove = useAction(hrRefs.removeLine);
  const { actor, captureOrigin } = useLineActor();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const busy = useRef(false);
  const secret = useRef<HTMLInputElement>(null);
  const token = useRef<HTMLInputElement>(null);
  usePendingGuard(pending);

  async function change(
    kind: "connect" | "enable" | "disable" | "disconnect" | "remove",
  ) {
    if (!actor || busy.current) return;
    const stillHere = captureOrigin();
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      const response =
        kind === "connect"
          ? await connect({
              channelSecret: secret.current?.value.trim() ?? "",
              accessToken: token.current?.value.trim() ?? "",
            })
          : kind === "disconnect"
            ? await disconnect({})
            : kind === "remove"
              ? await remove({})
              : await setEnabled({ enabled: kind === "enable" });
      if (stillHere() && !response.ok) setError("UNKNOWN");
    } catch (failure) {
      if (stillHere()) setError(failureCodeOf(failure) ?? "UNKNOWN");
    } finally {
      busy.current = false;
      if (stillHere()) {
        setPending(false);
        setConfirmed(false);
        if (secret.current) secret.current.value = "";
        if (token.current) token.current.value = "";
      }
    }
  }

  if (admin === undefined) return <p role="status">{t("checking")}</p>;
  if (!admin.ok) return <LineUnavailable />;
  const connection = admin.value.connection;
  return (
    <Panel className="space-y-4">
      <h2 className="font-semibold">{t("adminTitle")}</h2>
      <p className="text-sm text-muted">{t("adminHint")}</p>
      {connection ? (
        <div className="space-y-3">
          <p className="font-medium">
            {connection.name} · {connection.basicId}
          </p>
          {connection.state === "active" ? (
            <>
              <p className="bg-surface-alt rounded-lg p-3 text-sm break-all">
                {t("webhook")}
                <br />
                <code>{resolveLineWebhookUrl(connection.webhookPath)}</code>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    void change(connection.enabled ? "disable" : "enable")
                  }
                >
                  {t(connection.enabled ? "disable" : "enable")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => void change("disconnect")}
                >
                  {t("disconnect")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <CheckboxField
                label={t("removeConsent")}
                checked={confirmed}
                disabled={pending}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={pending || !confirmed}
                onClick={() => void change("remove")}
              >
                {t("remove")}
              </Button>
            </>
          )}
        </div>
      ) : null}
      {connection?.state !== "active" ? (
        <form
          className="space-y-3"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            void change("connect");
          }}
        >
          <FormField id="hr-line-secret" label={t("channelSecret")} required>
            {(field) => (
              <Input
                {...field}
                ref={secret}
                type="password"
                autoComplete="new-password"
                disabled={pending}
                maxLength={128}
              />
            )}
          </FormField>
          <FormField id="hr-line-token" label={t("accessToken")} required>
            {(field) => (
              <Input
                {...field}
                ref={token}
                type="password"
                autoComplete="new-password"
                disabled={pending}
                maxLength={2500}
              />
            )}
          </FormField>
          <Button type="submit" disabled={pending}>
            {t("connect")}
          </Button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {t(error === "LINE_OA_IN_USE" ? "claimed" : "changeFailed")}
        </p>
      ) : null}
    </Panel>
  );
}
