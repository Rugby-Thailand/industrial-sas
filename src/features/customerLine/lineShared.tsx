"use client";

import { SectionCard } from "@/components/ui/SectionCard";
import { CopyButton } from "@/components/ui/CopyButton";
import { useQuery } from "@/lib/convex/react";
import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { Input } from "@/components/ui/input";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import {
  customerLineRefs,
  type LineConnectionState,
  type LineContactState,
  type LineGroupState,
  type LineProviderDeparture,
  type LineQuestionState,
  type LineViewer,
} from "./lineApi";

export function useLineViewer(): {
  readonly loading: boolean;
  readonly deniedRequestId: string | null;
  readonly viewer: LineViewer | null;
} {
  const outcome = useQuery(customerLineRefs.viewer, {});
  if (outcome === undefined) {
    return { loading: true, deniedRequestId: null, viewer: null };
  }
  if (!outcome.ok) {
    return {
      loading: false,
      deniedRequestId: outcome.denial.requestId,
      viewer: null,
    };
  }
  return { loading: false, deniedRequestId: null, viewer: outcome.value };
}

const GROUP_STATE_TONE: Readonly<Record<LineGroupState, BadgeTone>> = {
  pending: "warning",
  active: "success",
  paused: "warning",
  disconnected: "muted",
};

export function GroupStateBadge({
  state,
  ignored = false,
}: {
  readonly state: LineGroupState;
  readonly ignored?: boolean;
}) {
  const t = useTranslations("CustomerLine");
  return (
    <StatusBadge
      tone={GROUP_STATE_TONE[state]}
      label={t(ignored ? "groupState.ignored" : `groupState.${state}`)}
    />
  );
}

const DEPARTURE_TONE: Readonly<Record<LineProviderDeparture, BadgeTone>> = {
  pending: "pending",
  left: "muted",
  failed: "danger",
};

export function ProviderDepartureBadge({
  departure,
}: {
  readonly departure: LineProviderDeparture;
}) {
  const t = useTranslations("CustomerLine");
  return (
    <StatusBadge
      tone={DEPARTURE_TONE[departure]}
      label={t(`providerDeparture.${departure}`)}
    />
  );
}

const QUESTION_STATE_TONE: Readonly<Record<LineQuestionState, BadgeTone>> = {
  open: "accent",
  queued: "pending",
  accepted: "success",
  failed: "danger",
  unknown: "warning",
  canceled: "muted",
};

export function QuestionStateBadge({
  state,
}: {
  readonly state: LineQuestionState;
}) {
  const t = useTranslations("CustomerLine");
  return (
    <StatusBadge
      tone={QUESTION_STATE_TONE[state]}
      label={t(`questionState.${state}`)}
    />
  );
}

const CONTACT_STATE_TONE: Readonly<Record<LineContactState, BadgeTone>> = {
  observed: "neutral",
  verified: "success",
  revoked: "danger",
  left: "muted",
};

export function ContactStateBadge({
  state,
}: {
  readonly state: LineContactState;
}) {
  const t = useTranslations("CustomerLine");
  return (
    <StatusBadge
      tone={CONTACT_STATE_TONE[state]}
      label={t(`contactState.${state}`)}
    />
  );
}

const CONNECTION_STATE_TONE: Readonly<Record<LineConnectionState, BadgeTone>> =
  {
    setup: "warning",
    active: "success",
    disconnected: "muted",
  };

export function ConnectionStateBadge({
  state,
}: {
  readonly state: LineConnectionState;
}) {
  const t = useTranslations("CustomerLine");
  return (
    <StatusBadge
      tone={CONNECTION_STATE_TONE[state]}
      label={t(`connectionState.${state}`)}
    />
  );
}

/** The LINE add-friend page for a LINE account's ID. */
export const lineProfileUrl = (basicId: string) =>
  `https://line.me/R/ti/p/${encodeURIComponent(basicId)}`;

export function InviteInstructions({
  basicId,
  showExpanded = false,
}: {
  readonly basicId: string;
  readonly showExpanded?: boolean;
}) {
  const t = useTranslations("CustomerLine");
  const fieldId = useId();
  const idRef = useRef<HTMLInputElement>(null);
  // Open by default so the steps are visible; staff may still fold them.
  const [open, setOpen] = useState(true);
  const profileUrl = lineProfileUrl(basicId);

  const content = (
    <div className="space-y-2.5" data-testid="line-invite-instructions">
      <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed text-muted">
        <li>{t("inviteStepFriend", { basicId })}</li>
        <li>{t("inviteStepInvite", { basicId })}</li>
        <li>{t("inviteStepReview")}</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant="outline">
          <a href={profileUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" className="size-4" />
            {t("openBotInLine")}
          </a>
        </Button>
        <label htmlFor={fieldId} className="sr-only">
          {t("inviteLabel")}
        </label>
        <Input
          readOnly
          ref={idRef}
          id={fieldId}
          value={basicId}
          className="w-44 max-w-full font-mono"
        />
        <CopyButton
          text={basicId}
          label={t("copyInvite")}
          source={idRef}
          testId="copy-invite-button"
        />
      </div>
    </div>
  );

  if (showExpanded) {
    return (
      <SectionCard title={t("inviteTitle")} className="space-y-2">
        {content}
      </SectionCard>
    );
  }

  return (
    <Disclosure
      label={t("inviteTitle")}
      open={open}
      onToggle={setOpen}
      testId="line-invite-collapsible"
    >
      {content}
    </Disclosure>
  );
}
