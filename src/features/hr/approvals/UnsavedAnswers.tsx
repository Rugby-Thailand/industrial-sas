"use client";

import { X } from "lucide-react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { Link } from "@/i18n/navigation";
import { ROUTES } from "@/lib/navigation";

import { forgetUnsaved, useUnsavedAnswers } from "./lateRefusals";

/** Says on any HR page that an answer given a moment ago was not saved. */
export function UnsavedAnswers() {
  const unsaved = useUnsavedAnswers(useHrAccess().identityKey ?? "anonymous");
  const last = unsaved.at(-1);
  if (last === undefined) return null;
  return (
    <div className="pb-3">
      <Notice
        tone="danger"
        role="alert"
        title={last.title}
        body={unsaved.map(({ what }) => what).join(", ")}
        action={
          <span className="flex items-center gap-1">
            <Button asChild variant="ghost" className="text-link">
              <Link href={ROUTES.hrApprovals} onClick={forgetUnsaved}>
                {last.open}
              </Link>
            </Button>
            <IconButton label={last.close} onClick={forgetUnsaved}>
              <X aria-hidden="true" />
            </IconButton>
          </span>
        }
      />
    </div>
  );
}
