"use client";

import { useMutation } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import {
  CONTACT_ROLES,
  PLACE_LIMITS,
  siteName,
  type ContactInput,
  type ContactRole,
} from "../../../convex/model/customers/places";
import {
  CustomerRecordSheet,
  RecordForm,
  RemoveRecord,
  useRecordDraft,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import type { Contact, Site } from "./customerRecords";
import { FillWithAi, useFillWithAi } from "./FillWithAi";
import { isRemovedLink, LinkSelect } from "./LinkSelect";
import { useCustomerCommand } from "./useCustomerCommand";

const TEXT = ["name", "position", "phone", "email"] as const;
type TextField = (typeof TEXT)[number];
type Form = Readonly<Record<TextField, string>> & {
  readonly role: ContactRole;
  readonly siteId: string;
  readonly isPrimary: boolean;
};
type Row = Partial<Contact> & { readonly version: number };

const toForm = (contact: Row): Form => ({
  name: contact.name ?? "",
  position: contact.position ?? "",
  phone: contact.phone ?? "",
  email: contact.email ?? "",
  role: contact.role ?? "OTHER",
  siteId: contact.siteId ?? "",
  isPrimary: contact.isPrimary ?? false,
});

/**
 * Only the fields the text named; the others keep what was typed. “Other” is
 * AI not knowing the role, so it never replaces one.
 */
const stated = (contact: ContactInput): Partial<Form> =>
  Object.fromEntries(
    Object.entries(contact).filter(
      ([field, value]) => value && !(field === "role" && value === "OTHER"),
    ),
  );

export interface ContactFormProps {
  readonly customerId: Id<"customers">;
  /** Absent: a new contact. Without a `contactId`: the one on the profile. */
  readonly contact: Contact | undefined;
  readonly sites: readonly Site[];
  /** The first contact is always the main one. */
  readonly first: boolean;
}

export function ContactSheet({
  control,
  ...form
}: RecordSheetProps<ContactFormProps>) {
  const t = useTranslations("CustomerProfile.places");
  return (
    <CustomerRecordSheet
      {...control}
      title={t(form.contact ? "editContact" : "addContact")}
    >
      <ContactForm {...form} />
    </CustomerRecordSheet>
  );
}

function ContactForm({ customerId, contact, sites, first }: ContactFormProps) {
  const t = useTranslations("CustomerProfile.places");
  const id = useId();
  const save = useMutation(api.customers.places.saveCustomerContact);
  const remove = useMutation(api.customers.places.removeCustomerContact);
  const command = useCustomerCommand(
    `contact:${customerId}:${contact?.contactId ?? "new"}`,
  );
  const draft = useRecordDraft<Row, Form>(contact ?? { version: 0 }, toForm);
  const { form, set, dirty, version, reset } = draft;
  const fill = useFillWithAi({
    customerId,
    target: "CONTACT",
    onFill: ({ contact: proposed }) => {
      const change = proposed ? stated(proposed) : {};
      set(change);
      return Object.keys(change).length > 0;
    },
  });
  const savedSites = sites.flatMap((site) =>
    site.siteId
      ? [{ value: site.siteId as string, label: siteName(site) }]
      : [],
  );
  const siteRemoved = isRemovedLink(form.siteId, savedSites);
  const error = (field: string) =>
    command.failure?.code === "FIELD_INVALID" && command.failure.field === field
      ? t(`fieldErrors.${field as "name"}`)
      : undefined;
  return (
    <RecordForm
      dirty={dirty || fill.dirty}
      discard={() => {
        fill.discard();
        reset();
      }}
      command={command}
      latest={draft}
      locked={fill.asking}
      savable={
        dirty &&
        !siteRemoved &&
        [form.name, form.phone, form.email].some((value) => value.trim())
      }
      secondary={
        contact?.contactId ? (
          <RemoveRecord
            scope={`contact:${contact.contactId}`}
            label={t("removeContact")}
            title={t("removeContactTitle", {
              name: contact.name ?? contact.phone ?? contact.email ?? "",
            })}
            content={["remove-contact", contact.contactId, version]}
            remove={(requestId) =>
              remove({
                requestId,
                customerId,
                contactId: contact.contactId!,
                expectedVersion: version,
              })
            }
          />
        ) : undefined
      }
      onSubmit={(done) => {
        const args = {
          customerId,
          expectedVersion: version,
          ...(contact?.contactId ? { contactId: contact.contactId } : {}),
          ...(contact && !contact.contactId ? { fromProfile: true } : {}),
          ...(Object.fromEntries(
            TEXT.flatMap((field) =>
              form[field].trim() ? [[field, form[field]]] : [],
            ),
          ) as Partial<Record<TextField, string>>),
          role: form.role,
          ...(form.siteId
            ? { siteId: form.siteId as Id<"customerSites"> }
            : {}),
          isPrimary: form.isPrimary,
        };
        command.run(args, (requestId) => save({ ...args, requestId }), done);
      }}
    >
      <FillWithAi fill={fill} />
      {TEXT.map((field) => (
        <FormField
          key={field}
          id={`${id}-${field}`}
          label={t(`contactFields.${field}`)}
          error={error(field)}
        >
          {(props) => (
            <Input
              {...props}
              autoComplete="off"
              type={
                field === "phone" ? "tel" : field === "email" ? "email" : "text"
              }
              maxLength={
                field === "phone"
                  ? PLACE_LIMITS.phone
                  : field === "email"
                    ? PLACE_LIMITS.email
                    : PLACE_LIMITS.text
              }
              value={form[field]}
              onChange={(event) => set({ [field]: event.target.value })}
            />
          )}
        </FormField>
      ))}
      <FormSelect
        label={t("contactFields.role")}
        placeholder={t("contactFields.role")}
        emptyLabel=""
        value={form.role}
        onValueChange={(role) => set({ role: role as ContactRole })}
        options={CONTACT_ROLES.map((role) => ({
          value: role,
          label: t(`role.${role}`),
        }))}
      />
      <LinkSelect
        label={t("contactFields.site")}
        none={t("allSites")}
        value={form.siteId}
        onChange={(siteId) => set({ siteId })}
        error={siteRemoved ? t("fieldErrors.siteId") : error("siteId")}
        current={t("removedSite")}
        options={savedSites}
      />
      {first || contact?.isPrimary ? null : (
        <CheckboxField
          label={t("contactFields.isPrimary")}
          description={t("primaryHint")}
          checked={form.isPrimary}
          onChange={(event) => set({ isPrimary: event.target.checked })}
        />
      )}
    </RecordForm>
  );
}
