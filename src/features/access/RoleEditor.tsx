"use client";

import { Archive, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import {
  CELL_BY_CODE,
  FEATURE_KEYS,
  sensitiveCodesAmong,
} from "../../../convex/model/authorization/featureRegistry";
import { newlyOpened } from "../../../convex/model/authorization/sensitiveAreas";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CountBadge } from "@/components/ui/CountBadge";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/Disclosure";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readDenialReason } from "@/lib/authorization/refusalMessage";
import { ROUTES } from "@/lib/navigation";

import type { Role } from "./accessData";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { codeLabels } from "./codeLabels";
import { HrAreaGrid } from "./HrAreaGrid";
import { HR_AREAS } from "./hrAreas";
import { OpensNote } from "./OpensNote";
import {
  changedTo,
  codesLaidOver,
  difference,
  type OwnChanges,
} from "./ownChanges";
import type { RoleChat } from "./RoleChatLevel";
import { RoleGrid } from "./RoleGrid";
import { roleHint, roleLabel } from "./roleLabel";
import { SingleAdminPhrase } from "./SingleAdminPhrase";
import { useAccessWrite } from "./useAccessWrite";
import { useSignedInQuery } from "./useSignedInQuery";

const isHr = (key: string) => (HR_AREAS as readonly string[]).includes(key);
const OTHER_FEATURES = FEATURE_KEYS.filter((key) => !isHr(key));

/** The same set of codes, whatever their order. */
function sameCodes(one: readonly string[], other: readonly string[]) {
  const held = new Set(one);
  return (
    held.size === new Set(other).size && other.every((code) => held.has(code))
  );
}

/**
 * One role as a page of its own, a step of the Access page: what it opens,
 * and for a role the organization made, the choices. It says what a change
 * opens before it is saved. A built-in role is copied, then changed. Another
 * administrator may change the role meanwhile: own changes stay over theirs.
 */
export function RoleEditor({
  role,
  staffLineEnabled,
  singleAdminOrg,
  canManage,
  onCopy,
  onArchive,
}: {
  readonly role: Role;
  readonly staffLineEnabled: boolean;
  readonly singleAdminOrg: boolean;
  readonly canManage: boolean;
  readonly onCopy: () => void;
  readonly onArchive: () => void;
}) {
  const t = useTranslations("Access");
  const formatRefusal = useRefusalFormatter();
  const editable = canManage && !role.seeded && role.status === "ACTIVE";
  const [own, setOwn] = useState<OwnChanges | null>(null);
  const [answer, setAnswer] = useState<"saved" | "asked" | null>(null);
  const codes = codesLaidOver(editable ? own : null, role.permissionCodes);
  const dirty = !sameCodes(role.permissionCodes, codes);

  const save = useAccessWrite(
    api.authorization.roles.updateRoleCells,
    "role-cells",
  );
  const chatWrite = useAccessWrite(
    api.authorization.roles.updateRoleChatLevels,
    "role-chat",
  );
  const levels = useSignedInQuery(
    api.authorization.roles.getRoleChatLevels,
    staffLineEnabled ? { roleId: role._id } : "skip",
  );
  const [confirming, setConfirming] = useState(false);
  const [phrase, setPhrase] = useState("");
  const confirmation = useRef<DialogCompletionHandle>(null);

  const draft = useNavigationDraft({
    dirty,
    pending: save.busy || chatWrite.busy,
    discard: () => {
      setOwn(null);
      save.setError("");
    },
    discardDescription: t("roles.discardPrompt"),
  });

  const busy = save.busy || chatWrite.busy;
  const change = (next: readonly string[]) => {
    save.setError("");
    setAnswer(null);
    setOwn(changedTo(own, role.permissionCodes, next));
  };
  // While a save is under way the list may already show one's own change.
  const others =
    dirty && own !== null && !busy
      ? difference(own.start, role.permissionCodes)
      : null;
  const chat: RoleChat | undefined =
    staffLineEnabled && levels?.ok !== false
      ? {
          levels: levels?.ok ? levels.value : undefined,
          disabled: dirty,
          onChange: (topic, level) => {
            if (!editable || dirty || busy) return;
            void chatWrite.send({ roleId: role._id, topic, level }, () =>
              chatWrite.setError(""),
            );
          },
        }
      : undefined;

  const sensitive = sensitiveCodesAmong(codes).some(
    (code) => !role.permissionCodes.includes(code),
  );
  const asks = sensitive && !singleAdminOrg;
  const submit = (confirmSingleAdmin: boolean) => {
    if (busy) return;
    void save.send(
      {
        roleId: role._id,
        permissionCodes: codes,
        fromCodes: role.permissionCodes,
        ...(confirmSingleAdmin ? { confirmSingleAdmin } : {}),
      },
      (value) => {
        setAnswer(value.status === "PENDING_APPROVAL" ? "asked" : "saved");
        draft.settle(() => setOwn(null));
        if (confirmSingleAdmin)
          save.complete(() =>
            confirmation.current?.complete(() => setConfirming(false)),
          );
      },
    );
  };

  const otherParts = OTHER_FEATURES.filter(
    (key) => staffLineEnabled || key !== "staffLine",
  );
  const label = roleLabel(role, t);
  const hint = roleHint(role, t);
  const heldOthers = codes.filter(
    (code) => !isHr(CELL_BY_CODE.get(code)?.featureKey ?? ""),
  );
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={label}
        compact
        backFallbackHref={ROUTES.access}
        {...(role.status === "ARCHIVED"
          ? {
              meta: (
                <StatusBadge tone="muted" label={t("roles.archivedBadge")} />
              ),
            }
          : {})}
      >
        {!canManage ? null : role.seeded ? (
          <Button type="button" variant="outline" onClick={onCopy}>
            <Copy aria-hidden="true" />
            {t("roles.copyAndChange")}
          </Button>
        ) : (
          <>
            <IconButton
              label={t("roles.duplicateButton")}
              disabled={busy}
              onClick={() => draft.requestTransition(onCopy)}
            >
              <Copy />
            </IconButton>
            {role.status === "ACTIVE" ? (
              <IconButton
                label={t("roles.archiveButton")}
                disabled={busy}
                onClick={() => draft.requestTransition(onArchive)}
              >
                <Archive />
              </IconButton>
            ) : null}
          </>
        )}
      </PageHeader>

      <div className="space-y-2 pb-2">
        {hint ? <p className="text-sm leading-6 text-muted">{hint}</p> : null}
        {role.pendingAddedCodes.length > 0 && !singleAdminOrg ? (
          <Notice
            tone="pending"
            title={t("roles.pendingBanner")}
            testId="access-role-pending-approval-banner"
          />
        ) : null}
        <ErrorNotice
          message={
            chatWrite.error ||
            (levels?.ok === false
              ? formatRefusal({
                  reason: readDenialReason(levels.denial),
                  requestId: levels.requestId,
                })
              : null)
          }
        />
        {chat !== undefined && editable ? (
          <p className="text-sm leading-6 text-muted">
            {t(dirty ? "grid.chat.saveWebFirst" : "grid.chat.hint")}
          </p>
        ) : null}
      </div>

      <section aria-label={t("levels.hr")}>
        <HrAreaGrid
          codes={codes}
          pendingCodes={role.pendingAddedCodes}
          readOnly={!editable}
          disabled={busy}
          chat={chat}
          onChange={change}
        />
      </section>
      <div className="mt-2 border-t border-border pt-1">
        <Disclosure
          label={t("levels.other")}
          plain
          keepMounted
          // A warehouse or purchasing role is about these, not about HR.
          defaultOpen={
            heldOthers.length > 0 && heldOthers.length === codes.length
          }
          badge={
            heldOthers.length === 0 ? undefined : (
              <CountBadge count={heldOthers.length} />
            )
          }
          testId="access-role-others"
        >
          <RoleGrid
            features={otherParts}
            chat={chat}
            pending={busy}
            selectedCodes={codes}
            pendingApprovalCodes={role.pendingAddedCodes}
            readOnly={!editable}
            onChange={change}
          />
        </Disclosure>
      </div>

      {editable ? (
        <StickyActionBar className="space-y-2">
          {others === null ? null : (
            <ChangedMeanwhile
              what="role"
              added={codeLabels(others.added, t)}
              removed={codeLabels(others.removed, t)}
            />
          )}
          <ErrorNotice message={confirming ? null : save.error || null} />
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <div className="min-w-0 flex-[1_1_14rem]">
              {dirty ? (
                <OpensNote
                  opened={newlyOpened(role.permissionCodes, codes)}
                  secondAdmin={asks}
                />
              ) : (
                <p role="status" className="text-sm leading-6 text-success">
                  {answer === null ? null : t(`roles.${answer}`)}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              {dirty ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setOwn(null);
                    save.setError("");
                  }}
                >
                  {t("roles.discardChanges")}
                </Button>
              ) : null}
              <Button
                type="button"
                disabled={!dirty || busy}
                pending={save.busy}
                pendingLabel={t(asks ? "roles.asking" : "roles.savingChanges")}
                onClick={() => {
                  if (!sensitive || !singleAdminOrg) return submit(false);
                  save.setError("");
                  setPhrase("");
                  setConfirming(true);
                }}
                data-testid="access-save-role-cells"
              >
                {t(asks ? "roles.ask" : "roles.save")}
              </Button>
            </div>
          </div>
        </StickyActionBar>
      ) : null}

      {/* One administrator has nobody to ask, and types a word instead (Q4). */}
      <ConfirmDialog
        open={confirming}
        onOpenChange={(next) => {
          setConfirming(next);
          if (!next) save.setError("");
        }}
        completionRef={confirmation}
        tone="destructive"
        title={t("roles.singleAdminConfirmTitle")}
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t("roles.singleAdminConfirmAction")}
        pendingLabel={t("roles.savingChanges")}
        pending={save.busy}
        confirmDisabled={phrase.trim() !== t("roles.singleAdminConfirmPhrase")}
        error={save.error || null}
        onConfirm={() => submit(true)}
        testId="access-single-admin-confirm-dialog"
      >
        <SingleAdminPhrase
          id="single-admin-confirm-input"
          value={phrase}
          disabled={save.busy}
          onChange={setPhrase}
        />
      </ConfirmDialog>
    </div>
  );
}
