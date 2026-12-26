"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { sensitiveCodesAmong } from "../../../convex/model/authorization/featureRegistry";
import { newlyOpened } from "../../../convex/model/authorization/sensitiveAreas";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";

import type { Role } from "./accessData";
import { OpensNote } from "./OpensNote";
import { roleLabel } from "./roleLabel";
import { SingleAdminPhrase } from "./SingleAdminPhrase";
import { useAccessWrite } from "./useAccessWrite";

/** The one role-name dialog: a new empty role, or a copy of `source`. */
export function RoleNameDialog({
  open,
  source,
  singleAdminOrg,
  onClose,
  onDone,
}: {
  readonly open: boolean;
  /** Kept by the caller while closing, so the words stay through the exit. */
  readonly source?: Role | undefined;
  readonly singleAdminOrg: boolean;
  readonly onClose: () => void;
  /** Runs once the dialog has given up its own Back. */
  readonly onDone: (roleId: string) => void;
}) {
  const t = useTranslations("Access");
  const mode = source === undefined ? "create" : "duplicate";
  const suggested =
    source === undefined
      ? ""
      : t("roles.copyName", { name: roleLabel(source, t) });
  const [typed, setTyped] = useState<string>();
  const [description, setDescription] = useState("");
  const [phrase, setPhrase] = useState("");
  const create = useAccessWrite(api.authorization.roles.createRole, "create");
  const duplicate = useAccessWrite(
    api.authorization.roles.duplicateRole,
    "duplicate",
  );
  const write = source === undefined ? create : duplicate;
  const completion = useRef<DialogCompletionHandle>(null);

  const name = typed ?? suggested;
  const codes = source?.permissionCodes ?? [];
  const sensitive = sensitiveCodesAmong(codes).length > 0;
  const typesPhrase = singleAdminOrg && sensitive;

  const close = () => {
    setTyped(undefined);
    setDescription("");
    setPhrase("");
    create.setError("");
    duplicate.setError("");
    onClose();
  };
  const submit = () => {
    if (!open || write.busy) return;
    if (!name.trim()) {
      write.setError(t("roles.nameRequired"));
      return;
    }
    const done = ({ roleId }: { readonly roleId?: string }) =>
      write.complete(() =>
        completion.current?.complete(() => {
          close();
          if (roleId !== undefined) onDone(roleId);
        }),
      );
    if (source === undefined)
      void create.send(
        {
          name: name.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          permissionCodes: [],
        },
        done,
      );
    else
      void duplicate.send(
        {
          sourceRoleId: source._id,
          name: name.trim(),
          // A built-in role's stored description is English for everybody.
          ...(source.seeded ? { description: "" } : {}),
          ...(typesPhrase ? { confirmSingleAdmin: true } : {}),
        },
        done,
      );
  };

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      completionRef={completion}
      title={t(
        source === undefined ? "roles.createTitle" : "roles.copyAndChange",
      )}
      cancelLabel={t("roles.cancel")}
      closeLabel={t("roles.close")}
      confirmLabel={t(`roles.${mode}Confirm`)}
      pendingLabel={t(
        source === undefined ? "roles.creating" : "roles.duplicating",
      )}
      pending={write.busy}
      confirmDisabled={
        typesPhrase && phrase.trim() !== t("roles.singleAdminConfirmPhrase")
      }
      error={write.error || null}
      onConfirm={submit}
      testId={`access-${mode}-role-dialog`}
    >
      <div className="space-y-4 py-2">
        <FormField id="role-name" label={t("roles.nameLabel")} required>
          {(field) => (
            <Input
              {...field}
              value={name}
              placeholder={t("roles.namePlaceholder")}
              disabled={write.busy}
              onChange={(event) => setTyped(event.target.value)}
            />
          )}
        </FormField>
        {source === undefined ? (
          <FormField id="role-description" label={t("roles.descriptionLabel")}>
            {(field) => (
              <Input
                {...field}
                value={description}
                placeholder={t("roles.descriptionPlaceholder")}
                disabled={write.busy}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </FormField>
        ) : (
          <OpensNote
            opened={newlyOpened([], codes)}
            secondAdmin={sensitive && !singleAdminOrg}
          />
        )}
        {typesPhrase ? (
          <SingleAdminPhrase
            id="role-copy-single-admin"
            value={phrase}
            disabled={write.busy}
            onChange={setPhrase}
          />
        ) : null}
      </div>
    </ConfirmDialog>
  );
}
