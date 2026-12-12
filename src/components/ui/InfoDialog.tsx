"use client";

import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { IconButton } from "./IconButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

/**
 * An ⓘ that opens reference text in the shared Back-aware dialog, titled with
 * what it explains. `compact` draws a 32 px icon for a card header; its tap
 * area stays 48 px, so leave 16 px to the next control.
 */
export function InfoDialog({
  label,
  title,
  compact = false,
  children,
}: {
  /** The ⓘ's accessible name, such as "About this page". */
  readonly label: string;
  readonly title: string;
  readonly compact?: boolean;
  /** Plain text becomes one paragraph. */
  readonly children: ReactNode;
}) {
  const t = useTranslations("App");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <IconButton
          variant="ghost"
          label={label}
          className={cn(
            "text-muted",
            compact &&
              "relative size-8 min-h-8! min-w-8! rounded-lg after:absolute after:-inset-2",
          )}
        >
          <Info aria-hidden="true" className="size-4" />
        </IconButton>
      </DialogTrigger>
      <DialogContent className="max-w-lg" closeLabel={t("close")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription asChild>
            <div className="mt-3 space-y-2 leading-relaxed">
              {typeof children === "string" ? <p>{children}</p> : children}
            </div>
          </DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
