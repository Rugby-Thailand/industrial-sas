"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Sign } from "@/components/signs/Sign";
import { Notice } from "@/components/ui/Notice";
import { SearchField } from "@/components/ui/SearchField";
import { useMutation } from "@/lib/convex/react";
import {
  CustomerRecordSheet,
  RecordForm,
  RemoveRecord,
  useRecordDraft,
  type RecordSheetControl,
} from "./CustomerRecordSheet";
import { SignColours } from "./SignColours";
import type { SignBoard, SignCompany, SignCustomer } from "./signRecords";
import { useCustomerCommand } from "./useCustomerCommand";

/** Choose a customer's colour; without one, first choose the customer. */
export function SignSheet({
  control,
  board,
  company,
  adding,
  customer,
}: {
  readonly control: RecordSheetControl;
  readonly board: SignBoard;
  readonly company: SignCompany;
  readonly adding: boolean;
  /** The member whose tile was opened; unset while adding. */
  readonly customer: SignCustomer | undefined;
}) {
  const t = useTranslations("Signs.page");
  return (
    <CustomerRecordSheet
      {...control}
      title={!adding && customer ? customer.name : t("addCustomer")}
      description={company.name}
    >
      {adding ? (
        <AddForm board={board} company={company} />
      ) : customer ? (
        <ColourForm
          key={customer.customerId}
          company={company}
          customer={customer}
          member
        />
      ) : null}
    </CustomerRecordSheet>
  );
}

/** Pick a customer of no company, then its colour. */
function AddForm({
  board,
  company,
}: {
  readonly board: SignBoard;
  readonly company: SignCompany;
}) {
  const t = useTranslations("Signs.page");
  const [picked, setPicked] = useState<SignCustomer>();
  const [search, setSearch] = useState("");
  // The saved customer as it is now, so its version stays current.
  const customer =
    picked &&
    (board.others.find((item) => item.customerId === picked.customerId) ??
      picked);
  if (customer)
    return <ColourForm company={company} customer={customer} member={false} />;
  const wanted = search.trim().toLocaleLowerCase();
  const found = board.others.filter((item) =>
    item.name.toLocaleLowerCase().includes(wanted),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
      <SearchField
        label={t("search")}
        placeholder={t("search")}
        clearLabel={t("close")}
        value={search}
        onValueChange={setSearch}
      />
      {board.moreCustomers ? (
        <Notice tone="warning" title={t("moreCustomers")} />
      ) : null}
      {found.length ? (
        <ul
          aria-label={t("chooseCustomer")}
          className="min-h-0 divide-y divide-border overflow-y-auto"
        >
          {found.map((item) => (
            <li key={item.customerId}>
              <button
                type="button"
                className="flex min-h-touch w-full cursor-pointer items-center px-1 text-left text-sm wrap-anywhere focus-ring hover:bg-raised"
                onClick={() => setPicked(item)}
              >
                {item.name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t("noOthers")}</p>
      )}
    </div>
  );
}

function ColourForm({
  company,
  customer,
  member,
}: {
  readonly company: SignCompany;
  readonly customer: SignCustomer;
  /** Already in this company, so it can be taken out. */
  readonly member: boolean;
}) {
  const t = useTranslations("Signs");
  const send = useMutation(api.customers.signs.setCustomerSign);
  const command = useCustomerCommand(`sign:${customer.customerId}`);
  const draft = useRecordDraft(customer, (row) => ({
    colour: row.colour ?? null,
  }));
  const chosen = draft.form.colour;
  const holderOf = (colour: number) =>
    company.customers.find(
      (item) =>
        item.colour === colour && item.customerId !== customer.customerId,
    );
  const holder = chosen === null ? undefined : holderOf(chosen);
  // Without a colour to hand back, the other one is left without.
  const swaps = member && draft.saved.colour !== null;
  const colourName = (colour: number) => t(`colours.${colour}` as never);
  const target = {
    customerId: customer.customerId,
    expectedVersion: draft.version,
  };
  return (
    <RecordForm
      dirty={draft.dirty}
      discard={draft.reset}
      command={command}
      latest={draft}
      {...(holder ? { submitLabel: t(swaps ? "page.swap" : "page.take") } : {})}
      savable={draft.dirty && chosen !== null}
      onSubmit={(done) => {
        if (chosen === null) return;
        const content = {
          ...target,
          companyId: company.companyId as Id<"customerCompanies">,
          colour: chosen,
          ...(holder
            ? {
                swapWith: {
                  customerId: holder.customerId,
                  expectedVersion: holder.version,
                },
              }
            : {}),
        };
        command.run(
          content,
          (requestId) => send({ requestId, ...content }),
          done,
        );
      }}
      secondary={
        member ? (
          <RemoveRecord
            scope={`sign:${customer.customerId}`}
            label={t("page.remove")}
            title={t("page.remove")}
            content={target}
            remove={(requestId) => send({ requestId, ...target })}
          />
        ) : undefined
      }
    >
      <SignColours
        legend={t("page.chooseColour")}
        value={chosen}
        onValueChange={(colour) => {
          command.clear();
          draft.set({ colour });
        }}
        label={(colour) => {
          const taken = holderOf(colour);
          if (taken)
            return t("page.takenBy", {
              colour: colourName(colour),
              name: taken.name,
            });
          return t(
            colour === draft.saved.colour ? "page.current" : "page.free",
            { colour: colourName(colour) },
          );
        }}
        mark={(colour) => (
          <Sign
            kind="customer"
            colour={colour}
            company={company}
            size={36}
            decorative
          />
        )}
        note={(colour) => holderOf(colour)?.name}
      />
      {holder && chosen !== null ? (
        <Notice
          tone="warning"
          title={t(swaps ? "page.swapQuestion" : "page.takeQuestion", {
            name: holder.name,
            colour: colourName(chosen),
          })}
        />
      ) : null}
    </RecordForm>
  );
}
