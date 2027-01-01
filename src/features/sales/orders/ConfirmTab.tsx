"use client";

import { useMutation } from "convex/react";
import {
  Mail,
  MessageCircle,
  Printer,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import { useQuery_experimental } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import { ORDER_LIMITS as LIMITS } from "../../../../convex/model/sales/orders";
import { AskBox, DeskBar, StepButton } from "../DeskBar";
import { quantityText, satangText } from "../numbers";
import { PaperPrint, PaperView } from "../paper/PaperView";
import {
  BarFigure,
  Chip,
  Lead,
  LOW,
  LOW_FIELD,
  Named,
  SplitButton,
} from "../parts";
import { salesRefs, type SendWay } from "../salesApi";
import { Agreed } from "./Agreed";
import { ChangeWork } from "./ChangeWork";
import { DepositPanel } from "./Deposit";
import { orderWrites, type OrderDetail, type OrderSaved } from "./orderApi";
import { orderPaperOf } from "./orderPaper";
import type { OrderDesk } from "./useOrderDesk";

const WAY_ICON: Readonly<Record<SendWay, LucideIcon>> = {
  PRINT: Printer,
  LINE: MessageCircle,
  EMAIL: Mail,
};
const WAYS = Object.keys(WAY_ICON) as SendWay[];

type PaperDesk = Pick<OrderDesk, "order" | "format"> & {
  /** What is chosen on the page, before it is confirmed. */
  readonly pays?: OrderDesk["pays"];
};

function useOrderPaper({ order, format, pays }: PaperDesk) {
  const answer = useQuery_experimental({
    query: salesRefs.logo,
    args: order.offer ? {} : "skip",
  });
  const logo =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  return {
    paper: orderPaperOf(order, format.dayOf, format.today, pays),
    logo: logo ? `data:${logo.mimeType};base64,${logo.base64}` : null,
    draft: !confirmedOf(order),
  };
}
export const confirmedOf = ({ versions, versionNo }: OrderDetail) =>
  versions.find((one) => one.versionNo === versionNo)?.confirmed;

/** The confirmation on its desk, to read, to print or to save as a PDF. */
export function OrderPaperDesk({
  desk,
  onPrint,
  className,
}: {
  readonly desk: PaperDesk;
  /** Missing where the page has its print button already. */
  readonly onPrint?: () => void;
  readonly className?: string;
}) {
  const t = useTranslations("Sales.paper");
  const [fullSize, setFullSize] = useState(false);
  const { paper, logo, draft } = useOrderPaper(desk);
  if (!paper) return null;
  return (
    <div className={cn("min-w-0", className)}>
      <div className="mb-2 flex flex-wrap gap-2">
        <Chip aria-pressed={fullSize} onClick={() => setFullSize((on) => !on)}>
          {fullSize ? (
            <ZoomOut aria-hidden="true" />
          ) : (
            <ZoomIn aria-hidden="true" />
          )}
          {t(fullSize ? "fit" : "fullSize")}
        </Chip>
        {draft || !onPrint ? null : (
          <Chip onClick={onPrint}>
            <Printer aria-hidden="true" />
            {t("print")}
          </Chip>
        )}
      </div>
      <PaperView
        paper={paper}
        logo={logo}
        draft={draft}
        fullSize={fullSize}
        className="rounded-lg"
      />
    </div>
  );
}
/** Only while the print window is wanted. */
export function PrintOrderPaper({
  desk,
  onDone,
}: {
  readonly desk: PaperDesk;
  readonly onDone: () => void;
}) {
  const { paper, logo } = useOrderPaper(desk);
  return paper ? (
    <PaperPrint paper={paper} logo={logo} onDone={onDone} />
  ) : null;
}

/** What we keep otherwise than they wrote it, in words. */
function Differs({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.confirm");
  const { order, item, format } = desk;
  const { prices = [], days } = order.differs;
  // While a deposit is still to come the jobs wait for it, not only for the
  // yes. A change has its jobs already, so it says that they change.
  const { depositFirst: money } = order;
  const when = desk.changing
    ? money
      ? ({ same: "sameOnChangeMoney", waits: "waitsOnChangeMoney" } as const)
      : ({ same: "sameOnChange", waits: "waitsOnChange" } as const)
    : money
      ? ({ same: "sameWithDeposit", waits: "waitsForDeposit" } as const)
      : ({ same: "sameAsTheirs", waits: "waitsForYes" } as const);
  if (prices.length + days.length === 0)
    return order.status === "CHECK" ? (
      <p className="text-sm text-muted">{t(when.same)}</p>
    ) : null;
  return (
    <section
      aria-label={t("differs")}
      data-testid="order-differs"
      className="grid gap-1.5 rounded-lg border border-l-[3px] border-badge-warning/70 border-l-badge-warning bg-surface p-3 text-sm"
    >
      <h2 className="font-semibold">{t("differs")}</h2>
      <ul className="grid gap-1">
        {prices.map(({ line, theirSatang, ourSatang }) => (
          <li key={`price-${line}`} className="wrap-anywhere">
            {t("price", { item: item(line) })}{" "}
            <b className="tabular-nums">{satangText(ourSatang)}</b>
            {", "}
            <span className="text-muted">
              {t("theyWrote", { value: satangText(theirSatang) })}
            </span>
          </li>
        ))}
        {days.map(({ line: no, delivery, theirs, ours }) => {
          const line = order.lines.find((one) => one.no === no);
          const part = line?.deliveries.find((one) => one.no === delivery);
          return (
            <li key={`day-${delivery}`} className="wrap-anywhere">
              {t("day", {
                item: item(no),
                quantity: part ? quantityText(part.quantity) : "",
              })}{" "}
              <b>{format.weekday(ours)}</b>
              {", "}
              <span className="text-muted">
                {t("theyWrote", { value: format.weekday(theirs) })}
              </span>
            </li>
          );
        })}
      </ul>
      {order.status === "CHECK" ? (
        <p className="text-xs text-muted">{t(when.waits)}</p>
      ) : null}
    </section>
  );
}

type Step =
  | { readonly kind: "confirm"; readonly way: SendWay }
  | { readonly kind: "agree" }
  | { readonly kind: "startAnyway" };

/** A change is not applied before what it does to the jobs is on the page. */
const workUnseen = ({ changing, work }: OrderDesk) =>
  changing && (!work.plan || work.plan.refused !== undefined);

/**
 * The three taps that start the work. When stock is less than was chosen, the
 * same step can be tried again with the missing ones made new; only a person
 * says so.
 */
function useStarting(desk: OrderDesk, onPrint: () => void) {
  const { order, run, command, pays } = desk;
  const { revision, answers, versionNo } = order;
  const confirm = useMutation(orderWrites.confirm);
  const agree = useMutation(orderWrites.agree);
  const startAnyway = useMutation(orderWrites.startAnyway);
  /** Who at the customer said yes. */
  const [name, setName] = useState("");
  const [tried, setTried] = useState<Step>();

  function go(step: Step, again = false) {
    setTried(step);
    // Said for this try, or for a change whose jobs are shown with it.
    const makeMissing = again || desk.makesMissing;
    const missing = makeMissing ? ({ makeMissing } as const) : {};
    /** What somebody changed by hand, as the page of a change shows it. */
    const { seen } = desk.work;
    /** What waits for money, or a change not through yet, stays on this page. */
    const done = ({ status, changing }: OrderSaved) => {
      if ((changing ?? status) === "DEPOSIT") desk.land();
      else if (!desk.changing) desk.open("follow");
      else if (status === "RUNNING" && changing === undefined)
        desk.open("follow", "CHANGED");
      else desk.land();
    };
    switch (step.kind) {
      case "confirm": {
        const { way } = step;
        return void run(
          "confirm",
          [revision, answers, way, pays, makeMissing, seen],
          (ids) =>
            confirm({
              ...ids,
              expectedRevision: revision,
              expectedAnswers: answers,
              way,
              ...(pays ? { pays } : {}),
              ...missing,
              ...seen,
            }),
          (saved) => {
            if (way === "PRINT") onPrint();
            if (saved.status === "RUNNING") done(saved);
          },
        );
      }
      case "agree":
        return void run(
          "agree",
          [revision, name, makeMissing, seen],
          (ids) =>
            agree({
              ...ids,
              expectedRevision: revision,
              versionNo,
              ...(name.trim() ? { name } : {}),
              ...missing,
              ...seen,
            }),
          done,
        );
      case "startAnyway":
        return void run(
          "startAnyway",
          [revision, makeMissing, seen],
          (ids) =>
            startAnyway({
              ...ids,
              expectedRevision: revision,
              ...missing,
              ...seen,
            }),
          done,
        );
    }
  }
  // The jobs of a change say it before the tap, not after a refusal.
  const short = !desk.changing && command.failure?.code === "STOCK_IS_LESS";
  return {
    go,
    name,
    setName,
    /** The step that was refused for stock, tried with the missing ones new. */
    makeMissing: short && tried ? () => go(tried, true) : undefined,
  };
}
type Starting = ReturnType<typeof useStarting>;

/** Only an order that goes in more than one part has this choice. */
function PaysChoice({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.pays");
  const { order, may, pays, setPays, command } = desk;
  if (may("confirm") && pays)
    return (
      <div className="grid gap-1">
        <Lead>{t("title")}</Lead>
        <Segmented
          fill
          label={t("title")}
          value={pays}
          disabled={command.busy}
          options={[
            { value: "EACH", label: t("EACH") },
            { value: "ORDER", label: t("ORDER") },
          ]}
          onValueChange={setPays}
        />
      </div>
    );
  const chosen = order.offer?.pays;
  return chosen ? (
    <p className="text-sm text-muted">{t(`chosen.${chosen}`)}</p>
  ) : null;
}

/** What goes to the customer, and what they say to it. */
export function ConfirmTab({
  desk,
  onPrint,
}: {
  readonly desk: OrderDesk;
  readonly onPrint: () => void;
}) {
  const { order, may } = desk;
  const starting = useStarting(desk, onPrint);
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(22rem,27rem)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-3">
          <Differs desk={desk} />
          {desk.changing ? <ChangeWork desk={desk} /> : null}
          <DepositPanel desk={desk} />
          {may("refuse") || may("startAnyway") ? (
            <TheirWord desk={desk} starting={starting} />
          ) : null}
          <Agreed desk={desk} />
          <PaysChoice desk={desk} />
        </div>
        <OrderPaperDesk desk={desk} className="xl:sticky xl:top-0" />
      </div>
      <ConfirmBar key={order.status} desk={desk} starting={starting} />
    </>
  );
}

/** All of the deposit came, or an approver said yes to a start with less. */
const saidYes = ({ deposit }: OrderDetail) =>
  deposit !== undefined &&
  (deposit.complete || deposit.ask?.answer?.yes === true);

/** The two quiet ways on while the work waits for their yes. */
function TheirWord({
  desk,
  starting,
}: {
  readonly desk: OrderDesk;
  readonly starting: Starting;
}) {
  const t = useTranslations("SalesOrders.confirm");
  const app = useTranslations("SalesOrders");
  const { order, may, run, command } = desk;
  const { versionNo, revision } = order;
  const deposit = order.status === "DEPOSIT";
  // After a yes to a start with less, the bar has the button.
  const inBar = deposit && saidYes(order);
  // Going on only leads to the deposit, which the work waits for anyway.
  const first = order.depositFirst === true;
  const id = useId();
  const refuse = useMutation(orderWrites.refuse);
  const [no, setNo] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <div className="grid gap-3">
      {no ? (
        <div className="grid gap-1.5">
          <Lead>{t("saidNoWhat")}</Lead>
          <AskBox
            id={`${id}-no`}
            label={t("theirWords")}
            value={message}
            onChange={setMessage}
            optional
            send={t("openAgain")}
            pending={command.doing("refuse")}
            disabled={command.busy}
            cancel={app("cancel")}
            onCancel={() => setNo(false)}
            onSend={() =>
              void run(
                "refuse",
                [revision, message],
                (ids) =>
                  refuse({
                    ...ids,
                    expectedRevision: revision,
                    versionNo,
                    ...(message.trim() ? { message } : {}),
                  }),
                () => {
                  desk.open("check");
                  desk.land();
                },
              )
            }
          />
        </div>
      ) : (
        <div>
          <StepButton
            desk={desk}
            name="refuse-open"
            onClick={() => setNo(true)}
          >
            {t("saidNo")}
          </StepButton>
        </div>
      )}
      {may("startAnyway") && !order.deposit?.complete && !inBar ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(LOW, "-ml-2")}
            disabled={command.busy || workUnseen(desk)}
            pending={command.doing("startAnyway")}
            pendingLabel={app("saving")}
            onClick={() => starting.go({ kind: "startAnyway" })}
          >
            {t(deposit ? "startWithout" : first ? "goOnAnyway" : "startAnyway")}
          </Button>
          <p className="text-xs text-muted">
            {t(
              deposit
                ? "startWithoutMeans"
                : first
                  ? desk.changing
                    ? "goOnChangeMeans"
                    : "goOnMeans"
                  : "startAnywayMeans",
            )}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function ConfirmBar({
  desk,
  starting,
}: {
  readonly desk: OrderDesk;
  readonly starting: Starting;
}) {
  const t = useTranslations("SalesOrders.confirm");
  const app = useTranslations("SalesOrders");
  const { order, may, command, openOnes, conflict } = desk;
  const { cameBy, deposit } = order;
  const id = useId();
  const total = order.offer?.money.totalSatang;
  const figure = total ? (
    <BarFigure value={satangText(total)} label={app("check.withTax")} />
  ) : undefined;
  const { makeMissing } = starting;

  // Stock went down: the only step on is to make them, or to change the order.
  if (makeMissing)
    return (
      <DeskBar desk={desk} figure={figure}>
        {may("save") ? (
          <StepButton
            desk={desk}
            name="toDeliveries"
            onClick={() => desk.open("deliveries")}
          >
            {t("changeDeliveries")}
          </StepButton>
        ) : null}
        <Button
          type="button"
          className={LOW}
          disabled={command.busy || conflict !== null}
          pending={command.busy}
          pendingLabel={app("saving")}
          onClick={makeMissing}
        >
          {t("makeMissing")}
        </Button>
      </DeskBar>
    );
  // Less stock than a change takes: say to make them, then look at the jobs.
  if (desk.changing && desk.work.plan?.refused?.code === "STOCK_IS_LESS")
    return (
      <DeskBar desk={desk} figure={figure}>
        {may("save") ? (
          <StepButton
            desk={desk}
            name="toDeliveries"
            onClick={() => desk.open("deliveries")}
          >
            {t("changeDeliveries")}
          </StepButton>
        ) : null}
        {desk.makesMissing ? null : (
          <StepButton
            desk={desk}
            name="makeMissing"
            main
            onClick={desk.makeMissing}
          >
            {t("makeMissing")}
          </StepButton>
        )}
      </DeskBar>
    );
  // The band says with whom it is.
  if (may("confirm") && desk.hidden.length > 0)
    return <DeskBar desk={desk} figure={figure} />;
  if (may("confirm")) {
    const ready = openOnes.length === 0;
    // The way it came in, unless there is only a paper or a call.
    const first: SendWay =
      cameBy === "LINE" || cameBy === "EMAIL" ? cameBy : "PRINT";
    const Icon = WAY_ICON[first];
    const send = (way: SendWay) => starting.go({ kind: "confirm", way });
    return ready ? (
      <DeskBar
        desk={desk}
        figure={figure}
        note={desk.draft.dirty ? t("saveFirst") : t("notByApp")}
      >
        <SplitButton
          others={WAYS.filter((way) => way !== first).map((way) => ({
            id: way,
            label: t(`ways.${way}`),
            icon: WAY_ICON[way],
            onSelect: () => send(way),
          }))}
          othersLabel={t("otherWay")}
          disabled={
            command.busy ||
            conflict !== null ||
            desk.draft.dirty ||
            workUnseen(desk)
          }
          pending={command.doing("confirm")}
          pendingLabel={app("saving")}
          onClick={() => send(first)}
        >
          <Icon aria-hidden="true" />
          {t(`ways.${first}`)}
        </SplitButton>
      </DeskBar>
    ) : (
      <DeskBar desk={desk} figure={figure}>
        <StepButton
          desk={desk}
          name="toCheck"
          main
          onClick={() => desk.open("check")}
        >
          {t("toCheck", { count: openOnes.length })}
        </StepButton>
      </DeskBar>
    );
  }
  const whoAgreed = (
    <Named id={`${id}-name`} label={t("whoAgreed")} className="w-36">
      <Input
        id={`${id}-name`}
        autoComplete="off"
        maxLength={LIMITS.short}
        className={LOW_FIELD}
        value={starting.name}
        onChange={(event) => starting.setName(event.target.value)}
      />
    </Named>
  );
  // The work waits for money: it is written down here, or started when all came
  // or an approver said yes to less. Their yes may still be missing too.
  if (order.status === "DEPOSIT" && deposit) {
    const record = may("deposit") && !deposit.complete;
    const start = may("startAnyway") && saidYes(order);
    if (record || start)
      return (
        <DeskBar desk={desk} figure={may("agree") ? whoAgreed : figure}>
          {may("agree") ? (
            <StepButton
              desk={desk}
              name="agree"
              onClick={() => starting.go({ kind: "agree" })}
            >
              {t("agreed")}
            </StepButton>
          ) : null}
          {record ? (
            <StepButton
              desk={desk}
              name="record"
              main={!start}
              onClick={() => desk.setRecording(true)}
            >
              {app("deposit.record")}
            </StepButton>
          ) : null}
          {start ? (
            <StepButton
              desk={desk}
              name="startAnyway"
              main
              off={workUnseen(desk)}
              onClick={() => starting.go({ kind: "startAnyway" })}
            >
              {t("startNow")}
            </StepButton>
          ) : null}
        </DeskBar>
      );
  }
  if (!may("agree")) return <DeskBar desk={desk} />;
  return (
    <DeskBar desk={desk} figure={whoAgreed}>
      <StepButton
        desk={desk}
        name="agree"
        main
        off={workUnseen(desk)}
        onClick={() => starting.go({ kind: "agree" })}
      >
        {t("agreed")}
      </StepButton>
    </DeskBar>
  );
}

/** How it went out: the app does not send the confirmation by itself. */
export function SentByHand({
  desk,
  onPrint,
}: {
  readonly desk: OrderDesk;
  readonly onPrint: () => void;
}) {
  const t = useTranslations("SalesOrders.confirm");
  const { order, format, sees } = desk;
  const confirmed = confirmedOf(order);
  if (!confirmed || !sees.money) return null;
  const { way, by, at } = confirmed;
  return (
    <Notice
      tone="neutral"
      title={t("confirmed", { name: by, when: format.when(at) })}
      // They have read it when they agreed, so nobody has to send it.
      {...(order.agreement !== "AGREED" && { body: t(`went.${way}`) })}
      testId="order-sent-by-hand"
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={LOW}
          onClick={onPrint}
        >
          <Printer aria-hidden="true" />
          {t("print")}
        </Button>
      }
    />
  );
}
