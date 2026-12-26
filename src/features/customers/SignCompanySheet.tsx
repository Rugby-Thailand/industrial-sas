"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Sign } from "@/components/signs/Sign";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { useMutation } from "@/lib/convex/react";
import {
  MAX_COMPANY_CODE_LENGTH,
  MAX_COMPANY_NAME_LENGTH,
} from "../../../convex/model/customers/signs";
import {
  CustomerRecordSheet,
  RecordForm,
  useRecordDraft,
  type RecordSheetControl,
} from "./CustomerRecordSheet";
import { SignColours } from "./SignColours";
import type { SignCompany } from "./signRecords";
import { useCustomerCommand } from "./useCustomerCommand";

/** Blue, the colour of the first company on the wall. */
const FIRST_COLOUR = 11;

export function CompanySheet({
  control,
  company,
  onAdded,
}: {
  readonly control: RecordSheetControl;
  readonly company: SignCompany | undefined;
  readonly onAdded: (companyId: string) => void;
}) {
  const t = useTranslations("Signs.page");
  return (
    <CustomerRecordSheet
      {...control}
      title={
        company ? t("editCompany", { company: company.name }) : t("addCompany")
      }
    >
      <CompanyForm company={company} onAdded={onAdded} />
    </CustomerRecordSheet>
  );
}

function CompanyForm({
  company,
  onAdded,
}: {
  readonly company: SignCompany | undefined;
  readonly onAdded: (companyId: string) => void;
}) {
  const t = useTranslations("Signs");
  const id = useId();
  const save = useMutation(api.customers.signs.saveCompany);
  const command = useCustomerCommand(`company:${company?.companyId ?? "new"}`);
  const draft = useRecordDraft(company ?? { version: 0 }, (row) => ({
    code: "code" in row ? row.code : "",
    name: "name" in row ? row.name : "",
    colour: "colour" in row ? row.colour : FIRST_COLOUR,
  }));
  const { code, name, colour } = draft.form;
  const complete = code.trim() !== "" && name.trim() !== "";
  // The shared wording speaks of a name; here it is the code that is taken.
  const failure =
    command.failure?.code === "DUPLICATE_KEY"
      ? { ...command.failure, message: t("page.codeUsed") }
      : command.failure;
  const invalid = (field: string) =>
    failure?.field === field ? failure.message : undefined;
  return (
    <RecordForm
      dirty={draft.dirty}
      discard={draft.reset}
      command={{ ...command, failure }}
      {...(company ? { latest: draft } : {})}
      savable={draft.dirty && complete}
      onSubmit={(done) => {
        const content = {
          ...(company
            ? {
                companyId: company.companyId as Id<"customerCompanies">,
                expectedVersion: draft.version,
              }
            : {}),
          code,
          name,
          colour,
        };
        command.run(
          content,
          (requestId) => save({ requestId, ...content }),
          (documentId) => {
            done();
            if (!company && documentId) onAdded(documentId);
          },
        );
      }}
    >
      <FormField
        id={`${id}-code`}
        label={t("page.code")}
        required
        hint={t("page.codeHint")}
        error={invalid("code")}
      >
        {(field) => (
          <Input
            {...field}
            autoCapitalize="characters"
            maxLength={MAX_COMPANY_CODE_LENGTH}
            value={code}
            onChange={(event) =>
              draft.set({ code: event.target.value.toUpperCase() })
            }
          />
        )}
      </FormField>
      <FormField
        id={`${id}-name`}
        label={t("page.name")}
        required
        error={invalid("name")}
      >
        {(field) => (
          <Input
            {...field}
            maxLength={MAX_COMPANY_NAME_LENGTH}
            value={name}
            onChange={(event) => draft.set({ name: event.target.value })}
          />
        )}
      </FormField>
      <SignColours
        legend={t("page.colour")}
        value={colour}
        onValueChange={(next) => draft.set({ colour: next })}
        label={(next) => t(`colours.${next}` as never)}
        mark={(next) => (
          <Sign
            kind="goods"
            company={{ code, name, colour: next }}
            size={36}
            decorative
          />
        )}
      />
    </RecordForm>
  );
}
