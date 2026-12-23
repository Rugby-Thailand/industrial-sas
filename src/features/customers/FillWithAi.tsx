"use client";

import { Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { FormField } from "@/components/ui/FormField";
import { ErrorNotice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_SETUP_TEXT,
  type SetupProposal,
} from "../../../convex/model/customers/setupAi";
import { useSetupProposal } from "./useSetupProposal";

/**
 * The paste box of a site or contact form. Its form owns it: pasted text that
 * was not used yet is unsaved work, and the fields stay locked while AI reads
 * so an answer never lands on top of typing or races Save.
 */
export function useFillWithAi({
  customerId,
  target,
  onFill,
}: {
  readonly customerId: Id<"customers">;
  readonly target: "SITE" | "CONTACT";
  /** Fills the form; false when the text named nothing it has a field for. */
  readonly onFill: (proposal: SetupProposal) => boolean;
}) {
  const proposal = useSetupProposal(customerId);
  const [text, setText] = useState("");
  const [result, setResult] = useState<"filled" | "nothing">();
  return {
    target,
    text,
    result,
    asking: proposal.asking,
    error: proposal.error,
    dirty: text.trim() !== "" && result !== "filled",
    type: (next: string) => {
      setText(next);
      setResult(undefined);
    },
    read: async () => {
      setResult(undefined);
      const answer = await proposal.ask(target, { text });
      if (answer) setResult(onFill(answer) ? "filled" : "nothing");
    },
    discard: () => {
      proposal.cancel();
      setText("");
      setResult(undefined);
    },
  };
}

/**
 * A paste box at the top of a site or contact form. AI fills the fields under
 * it; the person checks them and saves the form as usual.
 */
export function FillWithAi({
  fill,
}: {
  readonly fill: ReturnType<typeof useFillWithAi>;
}) {
  const t = useTranslations("CustomerProfile.assist");
  const id = useId();
  return (
    <Disclosure label={t("fill")} icon={Sparkles} contentClassName="space-y-3">
      <FormField id={id} label={t("fillText")} hint={t("fillHint")}>
        {(field) => (
          <Textarea
            {...field}
            rows={3}
            autoComplete="off"
            maxLength={MAX_SETUP_TEXT}
            placeholder={t(
              fill.target === "SITE" ? "siteExample" : "contactExample",
            )}
            disabled={fill.asking}
            value={fill.text}
            onChange={(event) => fill.type(event.target.value)}
          />
        )}
      </FormField>
      <ErrorNotice
        message={
          fill.result === "nothing"
            ? t("errors.UNSUPPORTED")
            : (fill.error ?? null)
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          pending={fill.asking}
          pendingLabel={t("reading")}
          disabled={!fill.text.trim()}
          onClick={() => void fill.read()}
        >
          {t("fillAction")}
        </Button>
        <span role="status" className="text-xs text-muted">
          {fill.result === "filled" ? t("filled") : ""}
        </span>
      </div>
    </Disclosure>
  );
}
