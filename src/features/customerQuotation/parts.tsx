"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Drawn 36 px high; a tap counts 6 px further. */
export const LOW = "min-h-9 min-w-9 after:-inset-y-1.5";
export const LOW_FIELD = "min-h-9 py-1.5";

/** An action over the whole width of a phone. */
export function Wide({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      {...props}
      className={cn(LOW, "w-full whitespace-normal", className)}
    />
  );
}

/** One thing to do, in place of the page: a phone's Back closes it. */
export function Step({
  title,
  aside,
  onBack,
  children,
}: {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly onBack: () => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations("QuotationPage");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo?.(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="grid gap-4">
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          className={cn(LOW, "-ml-2 px-2")}
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
          {t("back")}
        </Button>
        {aside}
      </div>
      <h2
        ref={heading}
        tabIndex={-1}
        className="text-lg font-semibold outline-none"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}
