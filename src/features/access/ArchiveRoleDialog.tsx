"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";

import { api } from "../../../convex/_generated/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";

import type { Role } from "./accessData";
import { roleLabel } from "./roleLabel";
import { useAccessWrite } from "./useAccessWrite";

/** Asks once, with how many people hold the role (E2.1). */
export function ArchiveRoleDialog({
  role,
  open,
  onClose,
  onDone,
}: {
  readonly role: Role;
  readonly open: boolean;
  readonly onClose: () => void;
  /** Runs once the dialog has given up its own Back. */
  readonly onDone: () => void;
}) {
  const t = useTranslations("Access");
  const archive = useAccessWrite(
    api.authorization.roles.archiveRole,
    "archive",
  );
  const completion = useRef<DialogCompletionHandle>(null);
  const close = () => {
    archive.setError("");
    onClose();
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      completionRef={completion}
      tone="destructive"
      title={t("roles.archiveTitle")}
      description={t("roles.archiveDescription", {
        name: roleLabel(role, t),
        count: role.memberCount,
      })}
      cancelLabel={t("roles.cancel")}
      closeLabel={t("roles.close")}
      confirmLabel={t("roles.archiveConfirm")}
      pendingLabel={t("roles.archivePending")}
      pending={archive.busy}
      error={archive.error || null}
      onConfirm={() => {
        if (archive.busy) return;
        void archive.send({ roleId: role._id }, () =>
          archive.complete(() =>
            completion.current?.complete(() => {
              close();
              onDone();
            }),
          ),
        );
      }}
      testId="access-archive-role-dialog"
    />
  );
}
