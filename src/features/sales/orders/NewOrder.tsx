"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useRouter } from "@/i18n/navigation";
import { orderPath, ROUTES } from "@/lib/navigation";
import { completeTask } from "@/lib/taskNavigation";
import { ChooseCustomer, useCustomerFor, type Chosen } from "../ChooseCustomer";
import { LOW } from "../parts";
import type { Problem } from "../priceLine";
import { useTyping } from "../useTyping";
import { OrderGate } from "./orderAccess";
import { orderWrites } from "./orderApi";
import {
  EMPTY_ORDER,
  missingInOrder,
  orderArgs,
  type OrderDraft,
} from "./orderDraft";
import { OrderForm } from "./OrderForm";
import { useOrderCommand } from "./useOrderCommand";
import { useOrderFormat } from "./useOrderFormat";

/** An order that came without a quotation of the app. */
export function NewOrder() {
  const t = useTranslations("SalesOrders.new");
  return (
    <OrderGate>
      {(rights) =>
        rights.has("CONTACT") ? (
          <Typed />
        ) : (
          <>
            <PageHeader title={t("title")} backFallbackHref={ROUTES.orders} />
            <Notice tone="muted" title={t("notYours")} />
          </>
        )
      }
    </OrderGate>
  );
}

function Typed() {
  const t = useTranslations("SalesOrders.new");
  const app = useTranslations("SalesOrders");
  const router = useRouter();
  const { today } = useOrderFormat();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [draft, setDraft] = useState<OrderDraft>(EMPTY_ORDER);
  const [saved, setSaved] = useState(false);
  const typing = useTyping<Problem>();
  const command = useOrderCommand("new", draft.lines);
  const customerFor = useCustomerFor();
  const create = useMutation(orderWrites.create);
  const step = useWorkflowStep(
    "order",
    "new-order",
    chosen !== null,
    undefined,
    { blocked: command.busy },
  );
  const writing = step.active && chosen !== null;
  useNavigationDraft({
    dirty: writing && draft !== EMPTY_ORDER && !saved,
    pending: false,
    discard: () => {
      setDraft(EMPTY_ORDER);
      typing.forget();
    },
  });

  if (!writing)
    return (
      <>
        <PageHeader
          title={t("title")}
          meta={t("who")}
          backFallbackHref={ROUTES.orders}
        />
        <ChooseCustomer
          onChoose={(customer) => {
            // What was typed was for the other customer.
            if (customer.customerId !== chosen?.customerId)
              setDraft(EMPTY_ORDER);
            command.clear();
            setChosen(customer);
            step.enter();
          }}
        />
      </>
    );

  function save() {
    if (chosen === null) return;
    const missing = missingInOrder(draft);
    if (missing) {
      command.fail(missing.code, missing.field);
      return;
    }
    const args = orderArgs(draft);
    void command.run(
      "save",
      [chosen, args],
      async (requestId) => {
        const customer = await customerFor(chosen, requestId);
        return customer.ok
          ? create({ requestId, customerId: customer.customerId, ...args })
          : customer.answer;
      },
      ({ orderId }) => {
        setSaved(true);
        // Back from the order goes to the list, not to this form.
        command.complete(() =>
          completeTask(orderPath(orderId), router.replace),
        );
      },
    );
  }
  return (
    <>
      <PageHeader
        title={chosen.name}
        meta={t("title")}
        backFallbackHref={ROUTES.orders}
        leading={
          <EntityAvatar
            name={chosen.name}
            seed={chosen.customerId ?? chosen.name}
            shape="company"
          />
        }
      />
      <div className="max-w-2xl">
        <OrderForm
          draft={draft}
          set={(change) => {
            // What was wrong may be right after this.
            command.clear();
            setDraft(change);
          }}
          typing={typing}
          customerId={chosen.customerId}
          today={today}
          failedField={command.failure?.field}
        >
          <p className="text-xs text-muted">{t("filesLater")}</p>
        </OrderForm>
      </div>
      <StickyActionBar className="grid gap-2">
        <ErrorNotice message={command.failure?.message ?? null} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            className={LOW}
            disabled={command.busy || typing.problem !== null}
            pending={command.doing("save")}
            pendingLabel={app("saving")}
            onClick={save}
          >
            {t("save")}
          </Button>
        </div>
      </StickyActionBar>
    </>
  );
}
