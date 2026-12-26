"use client";

import { useMutation } from "convex/react";
import { Check, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { hrRefs } from "@/lib/convex/hrApi";

import { WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import type { ItemOf } from "./items";
import { PersonSelect, type Person } from "./PersonSelect";

/**
 * HR hands the step a request waits at to another person. The reader is not
 * among them: the server refuses taking a decision over.
 */
export function MoveForm({
  item,
  label,
  onMoved,
  onClose,
}: {
  readonly item: Pick<ItemOf<"REQUEST">, "id" | "version">;
  readonly label: string;
  readonly onMoved: (name: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("Hr.approvals");
  const form = useTranslations("Hr.form");
  const id = useId();
  const reassign = useMutation(hrRefs.reassignRequest);
  const write = useHrWrite(`request-move:${item.id}`, undefined, item.version);
  const [person, setPerson] = useState<Person | null>(null);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const reasonReady = reason.trim().length >= 3;
  const ready = person !== null && reasonReady;
  const draft = useDraftGuard(
    write.state.kind !== "SAVED" && (person !== null || reason.trim() !== ""),
    onClose,
    write.pending,
  );
  const settle = (state: { readonly kind: string }) => {
    if (state.kind !== "SAVED" || person === null) return;
    draft.settle();
    onMoved(person.displayName);
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (write.locked) return;
    setTried(true);
    if (!ready) return;
    settle(
      await write.submit((requestId) =>
        reassign({
          requestId,
          id: item.id,
          userId: person.userId as Parameters<typeof reassign>[0]["userId"],
          reason: reason.trim(),
          expectedVersion: item.version,
        }),
      ),
    );
  };
  return (
    <form
      noValidate
      aria-label={label}
      onSubmit={(event) => void send(event)}
      className="space-y-2"
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-[1_1_12rem]">
          <PersonSelect
            id={`${id}-person`}
            label={t("move.who")}
            surface={`move-${item.id}`}
            value={person}
            onChange={setPerson}
            disabled={write.locked}
            invalid={tried && person === null}
            describedBy={tried && person === null ? `${id}-who` : undefined}
          />
        </div>
        <Input
          aria-label={t("reason")}
          aria-required="true"
          aria-invalid={(tried && !reasonReady) || undefined}
          aria-describedby={tried && !reasonReady ? `${id}-why` : undefined}
          placeholder={t("reasonHint")}
          value={reason}
          maxLength={300}
          disabled={write.locked}
          onChange={(event) => setReason(event.target.value)}
          className="flex-[1_1_12rem]"
        />
        <div className="ml-auto flex gap-1">
          <IconButton
            label={form("cancel")}
            disabled={write.locked}
            onClick={onClose}
          >
            <X />
          </IconButton>
          <IconButton
            type="submit"
            label={t("move.save")}
            pending={write.pending}
            keepFocusWhilePending
            aria-disabled={!ready || undefined}
          >
            <Check className={ready ? "text-success" : undefined} />
          </IconButton>
        </div>
      </div>
      {tried && person === null ? (
        <p id={`${id}-who`} role="alert" className="text-sm text-danger">
          {t("people.missing")}
        </p>
      ) : null}
      {tried && !reasonReady ? (
        <p id={`${id}-why`} role="alert" className="text-sm text-danger">
          {form("reasonRequired")}
        </p>
      ) : null}
      <WriteFeedback
        state={write.state}
        saved={null}
        onRetry={() => void write.retry().then(settle)}
      />
    </form>
  );
}
