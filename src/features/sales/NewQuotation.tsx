"use client";

import { useMutation } from "convex/react";
import { Plus, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchField } from "@/components/ui/SearchField";
import { Skeleton } from "@/components/ui/skeleton";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useCan } from "@/hooks/useCan";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useRouter } from "@/i18n/navigation";
import { typedClientRef } from "@/lib/convex/clientRef";
import { useQuery_experimental } from "@/lib/convex/react";
import { quotationPath, ROUTES } from "@/lib/navigation";
import { completeTask } from "@/lib/taskNavigation";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Rights } from "../../../convex/model/sales/quotations";
import { LOW } from "./parts";
import { EMPTY_REQUEST, requestArgs, type RequestDraft } from "./requestDraft";
import type { Problem } from "./priceLine";
import { RequestForm } from "./RequestForm";
import { SalesGate, usePeople } from "./salesAccess";
import { salesWrites } from "./salesApi";
import { refused, savedOf, useSalesCommand } from "./useSalesCommand";
import { useTyping } from "./useTyping";

/** A customer of the app, or a new name that is saved with the request. */
interface Chosen {
  readonly customerId?: Id<"customers">;
  readonly name: string;
}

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
  const createCustomer = useMutation(api.customers.writes.createCustomer);
  const create = useMutation(salesWrites.create);
  const withoutCost = useMutation(salesWrites.priceWithoutCost);
  // A new customer that was saved stays saved when the request was refused.
  const made = useRef<{ name: string; customerId: Id<"customers"> }>(undefined);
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
        let { customerId } = chosen;
        if (customerId === undefined && made.current?.name === chosen.name)
          ({ customerId } = made.current);
        if (customerId === undefined) {
          const answer = await createCustomer({
            requestId: `${requestId}-customer`,
            name: chosen.name,
          });
          if (!answer.ok) return answer;
          if (!answer.value.ok) return refused("CUSTOMER_NOT_SAVED");
          customerId = answer.value.customerId as Id<"customers">;
          made.current = { name: chosen.name, customerId };
        }
        const answer = await create({
          requestId,
          customerId,
          request,
          ...(askForCost ? { askForCost } : {}),
        });
        const first = savedOf(answer);
        return priceIt && first
          ? await withoutCost({
              requestId: `${requestId}-price`,
              quotationId: first.quotationId,
              expectedRevision: first.revision,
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

const customersRef = typedClientRef(
  api.customers.linking.searchCustomerOptions,
);

function ChooseCustomer({
  onChoose,
}: {
  readonly onChoose: (customer: Chosen) => void;
}) {
  const t = useTranslations("Sales.new");
  const mayCreate = useCan("customers", "create");
  const [text, setText] = useState("");
  const typed = text.trim();
  const settled = useDebouncedSearch(typed);
  const search = typed === "" ? "" : settled;
  const answer = useQuery_experimental({
    query: customersRef,
    args: search === "" ? {} : { search },
  });
  const found =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  const waiting = answer.status === "pending" || search !== typed;
  const same = (name: string) =>
    name.trim().toLowerCase() === typed.toLowerCase();
  const known = found?.items.some(({ name }) => same(name)) ?? false;
  return (
    <div className="grid gap-3">
      <SearchField
        autoFocus
        label={t("find")}
        clearLabel={t("clear")}
        value={text}
        onValueChange={setText}
      />
      {waiting ? (
        <div role="status" className="grid gap-2">
          <Skeleton className="h-10 rounded-md" />
          <Skeleton className="h-10 rounded-md" />
        </div>
      ) : found === null ? (
        <Notice tone="danger" role="alert" title={t("customersNotRead")} />
      ) : (
        <>
          {found.items.length > 0 ? (
            <RowList flush>
              {found.items.map(({ customerId, name, code }) => (
                <ListRow
                  key={customerId}
                  onOpen={() => onChoose({ customerId, name })}
                  leading={
                    <EntityAvatar
                      name={name}
                      seed={customerId}
                      shape="company"
                    />
                  }
                  title={name}
                  facts={code}
                />
              ))}
            </RowList>
          ) : typed === "" ? (
            <EmptyState title={t("noCustomers")} />
          ) : null}
          {found.hasMore ? (
            <p className="text-xs text-muted">{t("moreCustomers")}</p>
          ) : null}
          {typed !== "" && !known ? (
            mayCreate ? (
              <Button
                type="button"
                variant="outline"
                className="justify-start whitespace-normal"
                onClick={() => onChoose({ name: typed })}
              >
                <Plus aria-hidden="true" />
                {t("newCustomer", { name: typed })}
              </Button>
            ) : found.items.length === 0 ? (
              <EmptyState title={t("notFound")} />
            ) : null
          ) : null}
        </>
      )}
    </div>
  );
}
