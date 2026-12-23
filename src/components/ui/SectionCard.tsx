import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Panel, type PanelProps } from "./Panel";
import { SectionHeader } from "./SectionHeader";

type HeaderProps = ComponentProps<typeof SectionHeader>;

/**
 * A titled card: the frame, a 16 px heading and the content under it. The
 * heading names the section, so callers wire no ids. For a card whose first
 * row is not a title, use Panel.
 */
export function SectionCard({
  title,
  icon,
  helpText,
  meta,
  actions,
  level,
  headingId,
  children,
  className,
  ...panel
}: Omit<
  PanelProps<"section">,
  "as" | "title" | "children" | "aria-label" | "aria-labelledby"
> &
  Pick<
    HeaderProps,
    "title" | "icon" | "helpText" | "meta" | "actions" | "level"
  > & {
    /** Only when something outside the card points at its heading. */
    readonly headingId?: string;
    readonly children?: ReactNode;
  }) {
  const ownId = useId();
  const id = headingId ?? ownId;
  return (
    <Panel
      {...panel}
      aria-labelledby={id}
      className={cn("space-y-3", className)}
    >
      <SectionHeader
        id={id}
        title={title}
        {...(icon === undefined ? {} : { icon })}
        helpText={helpText}
        meta={meta}
        actions={actions}
        {...(level === undefined ? {} : { level })}
      />
      {children}
    </Panel>
  );
}
