import type { ReactNode } from "react";
import { SectionHeader } from "@/components/ui/SectionHeader";

/** The icon, title and optional help that head each HR settings panel. */
export function SettingsHeading({
  id,
  icon,
  title,
  description,
  action,
}: {
  readonly id: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 border-b border-border pb-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-surface text-link">
        {icon}
      </span>
      <SectionHeader
        className="min-h-10 min-w-0 flex-1"
        id={id}
        title={title}
        helpText={description}
        actions={action}
      />
    </div>
  );
}
