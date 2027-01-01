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

function useOrderPaper({ order, format }: Pick<OrderDesk, "order" | "format">) {
  const answer = useQuery_experimental({
    query: salesRefs.logo,
    args: order.offer ? {} : "skip",
  });
  const logo =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  return {
    paper: orderPaperOf(order, format.dayOf, format.today),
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
  readonly desk: Pick<OrderDesk, "order" | "format">;
  readonly onPrint: () => void;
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
        {draft ? null : (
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
  readonly desk: Pick<OrderDesk, "order" | "format">;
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
  if (prices.length + days.length === 0)
    return order.status === "CHECK" ? (
      <p className="text-sm text-muted">{t("sameAsTheirs")}</p>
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
        <p className="text-xs text-muted">{t("waitsForYes")}</p>
      ) : null}
    </section>
  );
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
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(22rem,27rem)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-3">
          <Differs desk={desk} />
          {desk.changing ? <ChangeWork desk={desk} /> : null}
          <DepositPanel desk={desk} />
          {may("refuse") || may("startAnyway") ? (
            <TheirWord desk={desk} />
          ) : null}
          <Agreed desk={desk} />
        </div>
        <OrderPaperDesk
          desk={desk}
          onPrint={onPrint}
          className="xl:sticky xl:top-0"
        />
      </div>
      <ConfirmBar key={order.status} desk={desk} onPrint={onPrint} />
    </>
  );
}

/** A change is not applied before what it does to the jobs is on the page. */
const workUnseen = ({ changing, work }: OrderDesk) =>
  changing && (!work.plan || work.plan.refused !== undefined);

/**
 * Where to after a step that may have started the work. A change that is not
 * through yet stays here.
 */
function afterStart(
  desk: OrderDesk,
  { status, changing }: OrderSaved,
  whenNew = status === "RUNNING",
) {
  if (!desk.changing) {
    if (whenNew) desk.open("follow");
  } else if (status === "RUNNING" && changing === undefined)
    desk.open("follow", "CHANGED");
}

/** The two quiet ways on while the work waits for their yes. */
function TheirWord({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.confirm");
  const app = useTranslations("SalesOrders");
  const { order, may, run, command } = desk;
  const { versionNo, revision } = order;
  const deposit = order.status === "DEPOSIT";
  const id = useId();
  const refuse = useMutation(orderWrites.refuse);
  const startAnyway = useMutation(orderWrites.startAnyway);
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
                () => desk.open("check"),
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
      {may("startAnyway") && !order.deposit?.complete ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(LOW, "-ml-2")}
            disabled={command.busy || workUnseen(desk)}
            pending={command.doing("startAnyway")}
            pendingLabel={app("saving")}
            onClick={() =>
              void run(
                "startAnyway",
                [revision, desk.work.seen],
                (ids) =>
                  startAnyway({
                    ...ids,
                    ...desk.work.seen,
                    expectedRevision: revision,
                  }),
                (saved) => afterStart(desk, saved, true),
              )
            }
          >
            {t(deposit ? "startWithout" : "startAnyway")}
          </Button>
          <p className="text-xs text-muted">
            {t(deposit ? "startWithoutMeans" : "startAnywayMeans")}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function ConfirmBar({
  desk,
  onPrint,
}: {
  readonly desk: OrderDesk;
  readonly onPrint: () => void;
}) {
  const t = useTranslations("SalesOrders.confirm");
  const app = useTranslations("SalesOrders");
  const { order, may, run, command, openOnes, conflict } = desk;
  const { revision, answers, versionNo, cameBy } = order;
  const id = useId();
  const confirm = useMutation(orderWrites.confirm);
  const agree = useMutation(orderWrites.agree);
  const startAnyway = useMutation(orderWrites.startAnyway);
  const [name, setName] = useState("");
  const { deposit } = order;
  const total = order.offer?.money.totalSatang;
  const figure = total ? (
    <BarFigure value={satangText(total)} label={app("check.withTax")} />
  ) : undefined;

  // The band says with whom it is.
  if (may("confirm") && desk.hidden.length > 0)
    return <DeskBar desk={desk} figure={figure} />;
  if (may("confirm")) {
    const ready = openOnes.length === 0;
    // The way it came in, unless there is only a paper or a call.
    const first: SendWay =
      cameBy === "LINE" || cameBy === "EMAIL" ? cameBy : "PRINT";
    const Icon = WAY_ICON[first];
    const send = (way: SendWay) =>
      void run(
        "confirm",
        [revision, answers, way, desk.work.seen],
        (ids) =>
          confirm({
            ...ids,
            ...desk.work.seen,
            expectedRevision: revision,
            expectedAnswers: answers,
            way,
          }),
        (saved) => {
          if (way === "PRINT") onPrint();
          afterStart(desk, saved);
        },
      );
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
  // The work waits for money: it is written down here, or started when all came.
  if (order.status === "DEPOSIT" && deposit) {
    if (may("deposit") && !deposit.complete)
      return (
        <DeskBar desk={desk} figure={figure}>
          <StepButton
            desk={desk}
            name="record"
            main
            onClick={() => desk.setRecording(true)}
          >
            {app("deposit.record")}
          </StepButton>
        </DeskBar>
      );
    if (may("startAnyway") && deposit.complete)
      return (
        <DeskBar desk={desk} figure={figure}>
          <StepButton
            desk={desk}
            name="startAnyway"
            main
            off={workUnseen(desk)}
            onClick={() =>
              void run(
                "startAnyway",
                [revision, desk.work.seen],
                (ids) =>
                  startAnyway({
                    ...ids,
                    ...desk.work.seen,
                    expectedRevision: revision,
                  }),
                (saved) => afterStart(desk, saved, true),
              )
            }
          >
            {t("startNow")}
          </StepButton>
        </DeskBar>
      );
  }
  if (!may("agree")) return <DeskBar desk={desk} />;
  return (
    <DeskBar
      desk={desk}
      figure={
        <Named id={`${id}-name`} label={t("whoAgreed")} className="w-36">
          <Input
            id={`${id}-name`}
            autoComplete="off"
            maxLength={LIMITS.short}
            className={LOW_FIELD}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Named>
      }
    >
      <StepButton
        desk={desk}
        name="agree"
        main
        off={workUnseen(desk)}
        onClick={() =>
          void run(
            "agree",
            [revision, name, desk.work.seen],
            (ids) =>
              agree({
                ...ids,
                ...desk.work.seen,
                expectedRevision: revision,
                versionNo,
                ...(name.trim() ? { name } : {}),
              }),
            (saved) => afterStart(desk, saved, true),
          )
        }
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
  besidePaper,
}: {
  readonly desk: OrderDesk;
  readonly onPrint: () => void;
  /** On a wide screen the paper there has the same button. */
  readonly besidePaper: boolean;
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
          className={cn(LOW, besidePaper && "lg:hidden")}
          onClick={onPrint}
        >
          <Printer aria-hidden="true" />
          {t("print")}
        </Button>
      }
    />
  );
}
