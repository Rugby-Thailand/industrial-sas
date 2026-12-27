"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { CodeCameraButton } from "@/features/finishedGoods";
import { cn } from "@/lib/utils";

/** What a code did: a sentence, and whether it was refused. */
export interface ScanAnswer {
  readonly text: string;
  readonly refused?: boolean;
}

/**
 * Reads the label of a spot or a pallet: typed, from a hand scanner, or with
 * the camera. The field stays ready for the next one.
 */
export function ScanField({
  label,
  placeholder,
  hint,
  onCode,
  keepOpen = false,
  disabled = false,
}: {
  readonly label: string;
  readonly placeholder?: string;
  /** Said to the picture of the camera. Left out: the page has its own. */
  readonly hint?: string;
  readonly onCode: (code: string) => ScanAnswer | void;
  /** The camera reads one label after the other. */
  readonly keepOpen?: boolean;
  readonly disabled?: boolean;
}) {
  const t = useTranslations("StockMap");
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [answer, setAnswer] = useState<ScanAnswer | null>(null);
  function read(value: string) {
    const text = value.trim();
    if (!text) return undefined;
    const next = onCode(text) ?? null;
    setAnswer(next);
    // A refused code stays, so it can be corrected.
    setCode(next?.refused ? text : "");
    return next?.text;
  }
  return (
    <div className="space-y-1">
      <FormField
        id={id}
        // Said in the empty field, where it takes no line of its own.
        srOnlyLabel
        label={label}
        error={answer?.refused ? answer.text : undefined}
      >
        {(control) => (
          <div className="relative">
            <Input
              {...control}
              ref={input}
              value={code}
              disabled={disabled}
              placeholder={placeholder ?? label}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="done"
              maxLength={500}
              className={cn("min-h-9 py-1", hint && "pr-11")}
              onChange={(event) => {
                setCode(event.target.value);
                setAnswer(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !code.trim()) return;
                // A scan must not save the form around it.
                event.preventDefault();
                read(code);
                input.current?.select();
              }}
            />
            {hint ? (
              <div className="absolute inset-y-0 right-0.5 flex items-center [--button-height:2.25rem]">
                <CodeCameraButton
                  label={t("scanWithCamera")}
                  hint={hint}
                  onCode={read}
                  keepOpen={keepOpen}
                  disabled={disabled}
                />
              </div>
            ) : null}
          </div>
        )}
      </FormField>
      <p role="status" className="text-xs leading-4 text-success empty:hidden">
        {answer && !answer.refused ? answer.text : null}
      </p>
    </div>
  );
}
