"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import { cn } from "@/lib/utils";

import { keepWords } from "../parts/keepWords";
import type { FormKind } from "./draft";
import { KIND_ICON } from "./look";

/** What can be asked for: a picture and a word each, as radio buttons. */
export function KindPicker({
  kinds,
  value,
  disabled,
  onChange,
}: {
  readonly kinds: readonly FormKind[];
  readonly value: FormKind;
  readonly disabled: boolean;
  readonly onChange: (kind: FormKind) => void;
}) {
  const t = useTranslations("Hr.requestForm");
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={t("kind")}
      className="grid grid-cols-5 gap-x-0.5 gap-y-1 pt-1 sm:grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))]"
    >
      {kinds.map((kind) => {
        const Icon = KIND_ICON[kind];
        const [first, second] = t(`kinds.${kind}`).split("|");
        return (
          <label
            key={kind}
            className={cn(
              "flex min-h-touch cursor-pointer flex-col items-center gap-1 rounded-md px-0.5 py-1.5 text-center text-xs leading-[1.55] text-muted transition-colors hover:text-text",
              "has-checked:font-semibold has-checked:text-link has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed forced-colors:has-checked:outline-2",
              disabled && kind !== value && "text-muted/55",
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={kind}
              checked={kind === value}
              disabled={disabled}
              onChange={() => onChange(kind)}
            />
            <Icon aria-hidden="true" className="size-6 shrink-0" />
            <span>
              {keepWords(first ?? "")}
              {second === undefined ? null : (
                <>
                  <wbr />
                  <span className="inline-block">{keepWords(second)}</span>
                </>
              )}
            </span>
          </label>
        );
      })}
    </div>
  );
}
