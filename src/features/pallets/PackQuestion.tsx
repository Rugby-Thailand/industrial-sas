"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";

/** One question in place of the large button. The first answer is the usual one. */
export function PackQuestion({
  title,
  text,
  picture,
  answers,
  busy,
  onBack,
}: {
  readonly title: string;
  readonly text: string;
  /** What it is about, where a look says it faster. */
  readonly picture?: ReactNode;
  readonly answers: readonly {
    readonly label: string;
    readonly onChoose: () => void;
  }[];
  readonly busy: boolean;
  readonly onBack: () => void;
}) {
  const t = useTranslations("PalletsFloor.pack");
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // Read out as it comes. No answer has the focus, so Enter chooses nothing.
  useEffect(() => heading.current?.focus(), []);
  return (
    <section
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      className="grid gap-2"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2
            ref={heading}
            id={`${id}-title`}
            tabIndex={-1}
            className="text-lg leading-6 font-semibold text-text outline-none"
          >
            {title}
          </h2>
          <p id={`${id}-text`} className="text-sm leading-5 text-muted">
            {text}
          </p>
        </div>
        <IconButton label={t("back")} disabled={busy} onClick={onBack}>
          <X aria-hidden="true" />
        </IconButton>
      </div>
      {picture}
      {answers.map(({ label, onChoose }, index) => (
        <Button
          key={label}
          variant={index ? "outline" : "default"}
          className="h-12 text-base whitespace-normal"
          disabled={busy}
          onClick={onChoose}
        >
          {label}
        </Button>
      ))}
    </section>
  );
}
