"use client";

import { useMutation } from "convex/react";
import { BellRing } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { IconButton } from "@/components/ui/IconButton";
import { hrRefs } from "@/lib/convex/hrApi";

import { WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import type { TeamLine } from "./types";

/** Tells somebody who is not in yet, in the app, once a day. */
export function useRemind({ person, day }: TeamLine, onDone: () => void) {
  const t = useTranslations("Hr.team");
  const remind = useMutation(hrRefs.teamRemind);
  const write = useHrWrite(`team-remind:${person.employeeId}:${day.date}`);
  const settle = (result: { readonly kind: string }) => {
    if (result.kind === "SAVED") onDone();
  };
  const send = () =>
    void write
      .submit((requestId) =>
        remind({
          requestId,
          employeeId: person.employeeId,
          businessDate: day.date,
        }),
      )
      .then(settle);
  const button: ReactNode =
    write.state.kind === "SAVED" ? null : (
      <IconButton
        label={t("remind", { name: person.name })}
        pending={write.pending}
        keepFocusWhilePending
        className="min-h-8"
        disabled={write.locked && !write.pending}
        onClick={send}
      >
        <BellRing className="text-link" />
      </IconButton>
    );
  const feedback: ReactNode =
    write.state.kind === "IDLE" ||
    write.state.kind === "PENDING" ||
    write.state.kind === "SAVED" ? null : (
      <WriteFeedback
        state={write.state}
        onRetry={() => void write.retry().then(settle)}
      />
    );
  return { button, feedback };
}
