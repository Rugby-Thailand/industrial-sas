"use client";

import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { Sign } from "@/components/signs/Sign";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  SIGN_KINDS,
  type NextChoice,
  type NextSign,
} from "../../../convex/model/stock/nextSigns";

const kindOf = (next: NextChoice) =>
  next === "READY" ? ("ready" as const) : SIGN_KINDS[next];

/** A button makes its pictures small unless their size is said. */
const IN_BUTTON: Partial<Record<number, string>> = {
  24: "[&>svg]:size-6!",
  48: "[&>svg]:size-12!",
};

/** The wall's sign for what comes next; the words beside it say its name. */
export function NextMark({
  next,
  size,
  black,
}: {
  readonly next: NextChoice;
  readonly size: number;
  readonly black?: boolean;
}) {
  return (
    <Sign
      kind={kindOf(next)}
      size={size}
      black={black ?? false}
      decorative
      {...(IN_BUTTON[size] ? { className: IN_BUTTON[size] } : {})}
    />
  );
}

export function useSignName() {
  const t = useTranslations("Signs");
  return useCallback((next: NextChoice) => t(`names.${kindOf(next)}`), [t]);
}

/** The small way in: the sign a pallet has now, to change it. */
export function NextButton({
  next,
  disabled,
  onOpen,
}: {
  readonly next: NextChoice;
  readonly disabled?: boolean;
  readonly onOpen: () => void;
}) {
  const t = useTranslations("PalletsFloor.next");
  const name = useSignName();
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={disabled}
      aria-label={t("change", { sign: name(next) })}
      onClick={onOpen}
    >
      <NextMark next={next} size={24} />
      {name(next)}
      <Pencil aria-hidden="true" />
    </Button>
  );
}

/** One big button for each machine that is in use, and one for ready. */
export function NextChoices({
  signs,
  chosen,
  disabled,
  onChoose,
}: {
  readonly signs: readonly NextSign[];
  /** The one that is set now, when the buttons show a setting. */
  readonly chosen?: NextChoice;
  readonly disabled?: boolean;
  readonly onChoose: (next: NextChoice) => void;
}) {
  const name = useSignName();
  return (
    <div className="flex w-full flex-wrap justify-center gap-2">
      {[...signs, "READY" as const].map((next) => (
        <Button
          key={next}
          variant="ghost"
          aria-pressed={chosen === undefined ? undefined : chosen === next}
          className={cn(
            "h-auto min-w-24 flex-col gap-1 border-2 border-transparent py-2",
            chosen === next && "border-text",
          )}
          disabled={disabled}
          onClick={() => onChoose(next)}
        >
          <NextMark next={next} size={48} />
          {name(next)}
        </Button>
      ))}
    </div>
  );
}

/** "What is next?", in place of what the screen showed. */
export function NextQuestion({
  children,
  ...choices
}: Parameters<typeof NextChoices>[0] & { readonly children?: ReactNode }) {
  const t = useTranslations("PalletsFloor.next");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="grid justify-items-center gap-4">
      <h2
        ref={heading}
        tabIndex={-1}
        className="text-center text-2xl font-semibold outline-none"
      >
        {t("title")}
      </h2>
      <NextChoices {...choices} />
      {children}
    </section>
  );
}
