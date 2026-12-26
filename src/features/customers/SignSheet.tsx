"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Sign } from "@/components/signs/Sign";
import { Notice } from "@/components/ui/Notice";
import { SearchField } from "@/components/ui/SearchField";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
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
  const [picked, setPicked] = useState<SignCustomer>();
  // The colour of a picked customer is a step over the list. The sheet lets a
  // later `overlay` step take Back first.
  const step = useWorkflowStep(
    "overlaySignPick",
    "foreground:sign-pick",
    control.open && adding && picked !== undefined,
    undefined,
    { priority: 101 },
  );
  const choosingColour = adding && step.active && picked !== undefined;
  const sheet: RecordSheetControl = {
    ...control,
    // Closing from the colour step leaves the step first, or its history
    // entry would stay on top of the sheet's and keep the sheet open.
    onOpenChange: (open) => {
      if (!open && choosingColour)
        step.complete(() => control.onOpenChange(false));
      else control.onOpenChange(open);
    },
  };
  return (
    <CustomerRecordSheet
      {...sheet}
      title={!adding && customer ? customer.name : t("addCustomer")}
      description={company.name}
    >
      {choosingColour ? (
        <ColourForm
          key={picked.customerId}
          board={board}
          company={company}
          customer={picked}
          onCancel={() => step.back()}
          finish={(close) => step.complete(close)}
        />
      ) : adding ? (
        <CustomerChoice
          board={board}
          onPick={(next) => {
            setPicked(next);
            step.enter();
          }}
        />
      ) : customer ? (
        <ColourForm
          key={customer.customerId}
          board={board}
          company={company}
          customer={customer}
          removable
        />
      ) : null}
    </CustomerRecordSheet>
  );
}

/** The customers of no company, to pick one from. */
function CustomerChoice({
  board,
  onPick,
}: {
  readonly board: SignBoard;
  readonly onPick: (customer: SignCustomer) => void;
}) {
  const t = useTranslations("Signs.page");
  const [search, setSearch] = useState("");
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
                onClick={() => onPick(item)}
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
  board,
  company,
  customer: opened,
  removable = false,
  onCancel,
  finish,
}: {
  readonly board: SignBoard;
  readonly company: SignCompany;
  /** As it was when opened. */
  readonly customer: SignCustomer;
  readonly removable?: boolean;
  readonly onCancel?: () => void;
  readonly finish?: (close: () => void) => void;
}) {
  const t = useTranslations("Signs");
  const send = useMutation(api.customers.signs.setCustomerSign);
  const command = useCustomerCommand(`sign:${opened.customerId}`);
  const same = (item: SignCustomer) => item.customerId === opened.customerId;
  // Somebody else may have moved them meanwhile, so look everywhere.
  const inCompany = company.customers.find(same);
  const elsewhere = board.companies.find(
    (item) => item.companyId !== company.companyId && item.customers.some(same),
  );
  const moved = elsewhere?.customers.find(same);
  const customer: SignCustomer =
    inCompany ??
    board.others.find(same) ??
    // A colour in another company says nothing about this one.
    (moved
      ? {
          customerId: moved.customerId,
          name: moved.name,
          version: moved.version,
        }
      : opened);
  const member = inCompany !== undefined;
  const draft = useRecordDraft(customer, (row) => ({
    colour: row.colour ?? null,
  }));
  // Everybody a refused save could have been about, as they were when sent.
  const seen = JSON.stringify(
    [customer, ...company.customers].map((item) => [
      item.customerId,
      item.version,
    ]),
  );
  const [sent, setSent] = useState<string>();
  const latest = {
    hasNewer: draft.hasNewer || (sent !== undefined && sent !== seen),
    load: () => {
      setSent(undefined);
      draft.load();
    },
  };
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
      latest={latest}
      {...(onCancel ? { onCancel } : {})}
      {...(finish ? { finish } : {})}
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
        setSent(seen);
        command.run(
          content,
          (requestId) => send({ requestId, ...content }),
          done,
        );
      }}
      secondary={
        // Not tied to who is a member now: the list loses them before our own
        // removal has closed these sheets.
        removable ? (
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
      {onCancel ? (
        <p className="font-semibold wrap-break-word">{customer.name}</p>
      ) : null}
      {elsewhere ? (
        <Notice
          tone="warning"
          title={t("page.nowIn", { company: elsewhere.name })}
        />
      ) : null}
      <SignColours
        legend={t("page.chooseColour")}
        value={chosen}
        onValueChange={(colour) => {
          command.clear();
          setSent(undefined);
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
