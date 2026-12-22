import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { fieldControlClassName } from "./input";

/** Input's look for longer text; it grows with what is typed. */
export function Textarea({
  className,
  rows = 2,
  ...props
}: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      rows={rows}
      className={cn(
        fieldControlClassName,
        "block field-sizing-content max-h-80 resize-y",
        className,
      )}
      {...props}
    />
  );
}
