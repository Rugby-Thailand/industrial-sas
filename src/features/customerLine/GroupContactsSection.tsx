"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useCursorStack } from "@/hooks/useCursorStack";
import {
  customerLineRefs,
  normalizeLineErrorCode,
  readLineWriteOutcome,
  type LineContact,
} from "./lineApi";
import { ContactStateBadge } from "./lineShared";

export function GroupContactsSection({
  groupId,
  canManageGroups,
}: {
  readonly groupId: string;
  readonly canManageGroups: boolean;
}) {
  const t = useTranslations("CustomerLine");
  const contactNameFieldId = useId();
  const setContact = useMutation(customerLineRefs.setContact);
  const contactOperation = useAsyncOperation({
    scope: `customer-line-contact:${groupId}`,
    describeError: (code) => t(`errors.${normalizeLineErrorCode(code)}`),
    navigation: "write",
  });

  const pages = useCursorStack();
  const activeCursor = pages.cursor;
  const contactsOutcome = useQuery(customerLineRefs.listContacts, {
    groupId,
    ...(activeCursor ? { cursor: activeCursor } : {}),
  });

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogTarget, setDialogTarget] = useState<{
    readonly contactId: string;
    readonly name: string;
    readonly verified: boolean;
  }>({ contactId: "", name: "", verified: true });
  const [verifiedName, setVerifiedName] = useState("");
  const [contactError, setContactError] = useState<string | null>(null);

  const loading = contactsOutcome === undefined;
  const denied = contactsOutcome !== undefined && !contactsOutcome.ok;
  const page = contactsOutcome?.ok ? contactsOutcome.value : null;
  const contacts = page?.page ?? [];

  function openContactDialog(contact: LineContact, nextVerified: boolean) {
    setContactError(null);
    setDialogTarget({
      contactId: contact._id,
      name: contact.name,
      verified: nextVerified,
    });
    setVerifiedName(contact.name);
    setDialogOpen(true);
  }

  async function confirmContactChange() {
    if (contactOperation.busy || !dialogTarget.contactId) return;
    const trimmedName = verifiedName.trim();
    if (dialogTarget.verified && !trimmedName) {
      setContactError(t("verifyContactNameRequired"));
      return;
    }
    setContactError(null);
    await contactOperation.run(
      async () =>
        setContact({
          groupId,
          contactId: dialogTarget.contactId,
          verified: dialogTarget.verified,
          ...(dialogTarget.verified ? { name: trimmedName } : {}),
        }),
      (outcome) => {
        const result = readLineWriteOutcome(outcome);
        if (!result.ok) {
          setContactError(t(`errors.${result.code}`));
        } else {
          contactOperation.complete(() => setDialogOpen(false));
        }
      },
    );
  }

  const displayedContactError =
    contactError ?? (contactOperation.error || null);

  return (
    <Panel as="section" className="space-y-4">
      <SectionHeader
        title={t("contactsTitle")}
        helpText={t("contactsDescription")}
      />

      {loading ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      ) : denied ? (
        <LedgerPanelStatus
          state={{
            kind: "DENIED",
            requestId: contactsOutcome.denial.requestId,
          }}
        />
      ) : contacts.length === 0 ? (
        <EmptyState
          compact
          title={t("contactsEmpty")}
          testId="line-contacts-empty"
        />
      ) : (
        <ul
          className="divide-y divide-border rounded-lg border border-border"
          data-testid="line-contacts-list"
        >
          {contacts.map((contact) => {
            const isVerified = contact.state === "verified";
            const canVerifyOrRevoke =
              canManageGroups && (isVerified || contact.state !== "left");
            return (
              <li
                key={contact._id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium wrap-anywhere text-text">
                    {contact.name}
                  </p>
                  <ContactStateBadge state={contact.state} />
                </div>
                {canVerifyOrRevoke ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => openContactDialog(contact, !isVerified)}
                    data-testid={`line-contact-action-${contact._id}`}
                  >
                    {isVerified ? (
                      <ShieldOff aria-hidden="true" className="size-4" />
                    ) : (
                      <ShieldCheck aria-hidden="true" className="size-4" />
                    )}
                    {isVerified ? t("revokeContact") : t("verifyContact")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <CursorPagination
        {...pages.controls(page?.continueCursor, loading)}
        label={t("contactsTitle")}
        testIdPrefix="line-contacts"
      />

      <ConfirmDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={
          dialogTarget.verified
            ? t("verifyContactTitle", { name: dialogTarget.name })
            : t("revokeContactTitle", { name: dialogTarget.name })
        }
        description={
          dialogTarget.verified
            ? t("verifyContactBody")
            : t("revokeContactBody")
        }
        error={displayedContactError}
        cancelLabel={t("cancel")}
        confirmLabel={
          dialogTarget.verified
            ? t("verifyContactConfirm")
            : t("revokeContactConfirm")
        }
        pendingLabel={
          dialogTarget.verified ? t("verifyingContact") : t("revokingContact")
        }
        tone={dialogTarget.verified ? "default" : "destructive"}
        pending={contactOperation.busy}
        onConfirm={() => void confirmContactChange()}
        testId="line-contact-dialog"
      >
        {dialogTarget.verified ? (
          <FormField
            id={contactNameFieldId}
            label={t("verifyContactNameLabel")}
            hint={t("verifyContactNameHint")}
            required
          >
            {(props) => (
              <Input
                {...props}
                value={verifiedName}
                maxLength={80}
                disabled={contactOperation.busy}
                onChange={(event) => {
                  setVerifiedName(event.target.value);
                  if (contactError) setContactError(null);
                }}
                data-testid="line-contact-verified-name-input"
              />
            )}
          </FormField>
        ) : null}
      </ConfirmDialog>
    </Panel>
  );
}
