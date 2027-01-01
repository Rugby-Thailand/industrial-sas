"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { ROUTES } from "@/lib/navigation";
import { DeskBar } from "../DeskBar";
import { LOW } from "../parts";
import type { Problem } from "../priceLine";
import { useSavedDraft } from "../useSavedDraft";
import { useTyping } from "../useTyping";
import { changeDraftOf } from "./changeDraft";
import { orderWrites, type OrderDetail } from "./orderApi";
import { missingInOrder, orderArgs } from "./orderDraft";
import { OrderForm } from "./OrderForm";
import { useOrderCommand } from "./useOrderCommand";
import { useOrderFormat } from "./useOrderFormat";

/**
 * A running order as somebody wants it now. Nothing happens to it before the
 * change is saved, and then it goes on as agreed until the change is.
 */
export function ChangeOrder({
  order,
  onCancel,
  onStarted,
}: {
  /** As it runs. */
  readonly order: OrderDetail;
  readonly onCancel: () => void;
  /** Call `complete` so that nothing of the write holds the page. */
  readonly onStarted: (complete: (then: () => void) => void) => void;
}) {
  const t = useTranslations("SalesOrders.change");
  const app = useTranslations("SalesOrders");
  const { today } = useOrderFormat();
  const [saved] = useState(() => changeDraftOf(order));
  const draft = useSavedDraft(saved, order.revision);
  const typing = useTyping<Problem>();
  const command = useOrderCommand(`${order.orderId}:change`, draft.value.lines);
  const start = useMutation(orderWrites.startChange);
  const discard = () => {
    draft.discard();
    typing.forget();
    command.clear();
  };
  useNavigationDraft({ dirty: draft.dirty, pending: false, discard });

  function save() {
    const missing = missingInOrder(draft.value);
    if (missing) {
      command.fail(missing.code, missing.field);
      return;
    }
    const args = orderArgs(draft.value);
    const expectedRevision = draft.revision;
    void command.run(
      "change",
      [expectedRevision, args],
      (requestId) =>
        start({
          requestId,
          orderId: order.orderId,
          expectedRevision,
          ...args,
        }),
      () => {
        draft.discard();
        onStarted(command.complete);
      },
    );
  }
  const desk = {
    command,
    typing,
    conflict: draft.behind
      ? {
          keep: () => {
            command.clear();
            draft.keepMine();
          },
          show: discard,
        }
      : null,
  };
  return (
    <>
      <PageHeader
        compact
        title={t("title")}
        meta={`${order.customer.name} · ${order.number}`}
        backFallbackHref={ROUTES.orders}
      />
      <div className="grid max-w-2xl gap-3">
        <Notice tone="accent" title={t("asNow")} />
        <OrderForm
          draft={draft.value}
          set={(change) => {
            if (!draft.behind) command.clear();
            draft.set(change);
          }}
          typing={typing}
          customerId={order.customer.customerId}
          today={today}
          failedField={command.failure?.field}
        />
      </div>
      <DeskBar desk={desk}>
        <Button
          type="button"
          variant="outline"
          className={LOW}
          disabled={command.busy}
          onClick={() => {
            discard();
            onCancel();
          }}
        >
          {app("cancel")}
        </Button>
        <Button
          type="button"
          className={LOW}
          // Without a change there is nothing to check.
          disabled={
            !draft.dirty ||
            draft.behind ||
            command.busy ||
            typing.problem !== null
          }
          pending={command.doing("change")}
          pendingLabel={app("saving")}
          onClick={save}
        >
          {t("check")}
        </Button>
      </DeskBar>
    </>
  );
}
