"use client";

import { useMutation } from "convex/react";
import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useRouter } from "@/i18n/navigation";
import { quotationPath, ROUTES } from "@/lib/navigation";
import { completeTask } from "@/lib/taskNavigation";
import type { Rights } from "../../../convex/model/sales/quotations";
import { ChooseCustomer, useCustomerFor, type Chosen } from "./ChooseCustomer";
import { LOW } from "./parts";
import { EMPTY_REQUEST, requestArgs, type RequestDraft } from "./requestDraft";
import type { Problem } from "./priceLine";
import { RequestForm } from "./RequestForm";
import { SalesGate, usePeople } from "./salesAccess";
import { salesWrites } from "./salesApi";
import {
  savedOf,
  useFixedFailure,
  useSalesCommand,
  type SalesAnswer,
  type Saved,
} from "./useSalesCommand";
import { useTyping } from "./useTyping";

export function NewQuotation() {
  const t = useTranslations("Sales");
  return (
    <SalesGate>
      {(rights) =>
        rights.has("CONTACT") ? (
          <NewRequest rights={rights} />
        ) : (
          <>
            <PageHeader
              title={t("new.title")}
              backFallbackHref={ROUTES.quotations}
            />
            <Notice tone="muted" title={t("new.notYours")} />
          </>
        )
      }
    </SalesGate>
  );
}

function NewRequest({ rights }: { readonly rights: Rights }) {
  const t = useTranslations("Sales");
  const router = useRouter();
  const who = usePeople();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [draft, setDraft] = useState<RequestDraft>(EMPTY_REQUEST);
  const typing = useTyping<Problem>();
  const command = useSalesCommand("new");
  const customerFor = useCustomerFor();
  const create = useMutation(salesWrites.create);
  const saveRequest = useMutation(salesWrites.saveRequest);
  const askCost = useMutation(salesWrites.askForCost);
  const withoutCost = useMutation(salesWrites.priceWithoutCost);
  /**
   * The quotation that the first step made, and what it says, when the second
   * step failed: a retry never makes another one.
   */
  const made = useRef<{ readonly saved: Saved; readonly says: string }>(
    undefined,
  );
  const step = useWorkflowStep(
    "request",
    "new-quotation",
    chosen !== null,
    undefined,
    { blocked: command.busy },
  );
  const writing = step.active && chosen !== null;
  const dirty = draft !== EMPTY_REQUEST;
  // Nothing is left to lose while the page changes.
  const [saved, setSaved] = useState(false);
  useFixedFailure(command, ({ code }) =>
    code === "WHAT_MISSING" ? draft.what.trim() === "" : undefined,
  );
  useNavigationDraft({
    dirty: writing && dirty && !saved,
    pending: false,
    discard: () => {
      setDraft(EMPTY_REQUEST);
      typing.forget();
    },
  });

  if (!writing)
    return (
      <>
        <PageHeader
          title={t("new.title")}
          meta={t("new.who")}
          backFallbackHref={ROUTES.quotations}
        />
        <ChooseCustomer
          onChoose={(customer) => {
            made.current = undefined;
            setChosen(customer);
            step.enter();
          }}
        />
      </>
    );

  const missing = draft.what.trim() === "";
  function save(name: string, askForCost: boolean, priceIt: boolean) {
    if (chosen === null) return;
    if (missing) {
      command.fail("WHAT_MISSING", "request.what");
      return;
    }
    const request = requestArgs(draft);
    void command.run(
      name,
      [chosen, request, askForCost, priceIt],
      async (requestId) => {
        const says = JSON.stringify(request);
        const before = made.current;
        let answer: SalesAnswer;
        if (!before) {
          const customer = await customerFor(chosen, requestId);
          if (!customer.ok) return customer.answer;
          const { customerId } = customer;
          answer = await create({
            requestId,
            customerId,
            request,
            ...(askForCost ? { askForCost } : {}),
          });
        } else {
          const at = {
            quotationId: before.saved.quotationId,
            expectedRevision: before.saved.revision,
          };
          answer = askForCost
            ? await askCost({ ...at, requestId: `${requestId}-cost`, request })
            : before.says === says
              ? { ok: true, value: { ...before.saved, ok: true } }
              : await saveRequest({
                  ...at,
                  requestId: `${requestId}-request`,
                  request,
                });
        }
        const saved = savedOf(answer);
        if (!saved) return answer;
        made.current = { saved, says };
        return priceIt
          ? await withoutCost({
              requestId: `${requestId}-price`,
              quotationId: saved.quotationId,
              expectedRevision: saved.revision,
            })
          : answer;
      },
      ({ quotationId }) => {
        setSaved(true);
        // Back from the quotation goes to the list, not to this form.
        command.complete(() =>
          completeTask(quotationPath(quotationId), router.replace),
        );
      },
    );
  }
  const cost = who("COST");
  return (
    <>
      <PageHeader
        title={chosen.name}
        meta={t("new.title")}
        backFallbackHref={ROUTES.quotations}
        leading={
          <EntityAvatar
            name={chosen.name}
            seed={chosen.customerId ?? chosen.name}
            shape="company"
          />
        }
      />
      <RequestForm
        autoFocus
        draft={draft}
        set={(change) => setDraft((now) => ({ ...now, ...change }))}
        typing={typing}
        failedField={command.failure?.field}
      >
        <p className="text-xs text-muted">{t("new.filesLater")}</p>
        <ErrorNotice
          message={
            // This one is said at the field.
            command.failure?.field === "request.what"
              ? null
              : (command.failure?.message ?? null)
          }
        />
      </RequestForm>
      <StickyActionBar className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          className={LOW}
          disabled={command.busy || typing.problem !== null}
          pending={command.doing("keep")}
          pendingLabel={t("saving")}
          onClick={() => save("keep", false, false)}
        >
          {t("save")}
        </Button>
        {rights.has("PRICE") && !rights.has("COST") ? (
          <Button
            type="button"
            variant="outline"
            className={LOW}
            disabled={command.busy || typing.problem !== null}
            pending={command.doing("price")}
            pendingLabel={t("saving")}
            onClick={() => save("price", false, true)}
          >
            {t("request.priceNow")}
          </Button>
        ) : null}
        <Button
          type="button"
          className={LOW}
          disabled={command.busy || typing.problem !== null}
          pending={command.doing("cost")}
          pendingLabel={t("saving")}
          onClick={() => save("cost", true, false)}
        >
          {rights.has("COST") ? (
            t("request.workOut")
          ) : (
            <>
              <Send aria-hidden="true" />
              {cost.one
                ? t("request.sendTo", { name: cost.name })
                : t("request.sendForCost")}
            </>
          )}
        </Button>
      </StickyActionBar>
    </>
  );
}
