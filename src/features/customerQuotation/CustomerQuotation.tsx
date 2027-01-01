"use client";

import { FileText, WifiOff, ZoomIn, ZoomOut } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/spinner";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { formatBusinessDate } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";
import { AcceptForm, AskForm, NoForm, type FormProps } from "./AnswerForms";
import { Calm, Languages } from "./Calm";
import { Files, Outside, PrintButton } from "./Keep";
import { useQuotationCode } from "./kept";
import { PaperForPrinter, PaperView, paperOf } from "./paper";
import { LOW, Step, Wide } from "./parts";
import { openQuotation, type OpenedPage, type Refused } from "./server";
import { Said, Summary } from "./Summary";
import { useAnswering } from "./useAnswering";

/**
 * A quotation, for the customer who got its link. No login, no menu, and
 * nothing here knows how the price was made.
 */
export function CustomerQuotation() {
  const t = useTranslations("QuotationPage.closed");
  const code = useQuotationCode();
  if (code === undefined) return <Opening />;
  if (code === null)
    return <Calm title={t("incomplete")} text={t("incompleteBody")} />;
  return <Quotation key={code} code={code} />;
}

function Quotation({ code }: { readonly code: string }) {
  const t = useTranslations("QuotationPage");
  const [answer, setAnswer] = useState<OpenedPage | Refused>();
  const asked = useRef(false);
  const open = useCallback(
    () => void openQuotation(code).then(setAnswer),
    [code],
  );
  // Every opening counts on the server, so the page asks once.
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    open();
  }, [open]);
  if (!answer) return <Opening />;
  if (answer.ok)
    return <Desk code={code} first={answer} onClosed={setAnswer} />;
  if (answer.code === "NOT_FOUND")
    return <Calm title={t("closed.title")} text={t("closed.body")} />;
  return (
    <Calm
      icon={<WifiOff aria-hidden="true" className="size-10 text-muted" />}
      title={t(answer.code === "TOO_OFTEN" ? "tooOften" : "failed")}
    >
      <Button
        type="button"
        className={LOW}
        onClick={() => {
          setAnswer(undefined);
          open();
        }}
      >
        {t("again")}
      </Button>
    </Calm>
  );
}

function Opening() {
  const t = useTranslations("QuotationPage");
  return (
    <Calm
      icon={<Spinner aria-hidden="true" className="size-8 text-muted" />}
      title={t("loading")}
    />
  );
}

/** What can be opened over the page, each by the button of the same name. */
type View = "paper" | "accept" | "ask" | "no";
const buttonOf = (view: View) => `quotation-${view}`;

function Desk({
  code,
  first,
  onClosed,
}: {
  readonly code: string;
  readonly first: OpenedPage;
  readonly onClosed: (refused: Refused) => void;
}) {
  const t = useTranslations("QuotationPage");
  const locale = useLocale();
  const answering = useAnswering(code, first, onClosed);
  const { page, typed, sending, refused, news, settled, send, again } =
    answering;
  const [inside, setInside] = useState(false);
  const [fullSize, setFullSize] = useState(false);
  const { paper, logo, state } = page;
  const { can, ended } = state;
  const answers = { blocked: sending };
  const steps = {
    paper: useWorkflowStep("paper", "quotation", true),
    accept: useWorkflowStep(
      "accept",
      "quotation",
      can.includes("YES"),
      undefined,
      answers,
    ),
    ask: useWorkflowStep(
      "ask",
      "quotation",
      can.includes("CHANGE"),
      undefined,
      answers,
    ),
    no: useWorkflowStep(
      "no",
      "quotation",
      can.includes("NO"),
      undefined,
      answers,
    ),
  } as const;
  const view = (Object.keys(steps) as View[]).find((one) => steps[one].active);
  const back = () => void (view && steps[view].back());

  const leave = useRef(back);
  const look = useRef(answering.look);
  const free = useRef(true);
  useEffect(() => {
    leave.current = back;
    look.current = answering.look;
    free.current = view === undefined || view === "paper";
  });
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === "visible")
        void look.current(() => free.current);
    };
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);
  useEffect(() => {
    if (settled) leave.current();
  }, [settled]);

  // Back on the page: what came of the answer, or the button that opened the
  // step.
  const main = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const [before, setBefore] = useState({ view, settled });
  const [returned, setReturned] = useState<{ readonly from?: View }>();
  if (before.view !== view || (!view && before.settled !== settled)) {
    setBefore({ view, settled });
    if (view) setReturned(undefined);
    else if (before.view && before.settled === settled)
      setReturned({ from: before.view });
    else setReturned({});
  }
  useEffect(() => {
    if (!returned) return;
    const place = returned.from
      ? document.getElementById(buttonOf(returned.from))
      : status.current;
    (place ?? main.current)?.focus();
  }, [returned]);

  // The name of the PDF, and of the page in the list of open ones.
  const name = `${t("title")} ${paper.number}`;
  useEffect(() => {
    document.title = name;
    // On a phone the paper is out of sight, and it prints in the same font.
    const { fontFamily } = getComputedStyle(document.body);
    void document.fonts?.load(`11px ${fontFamily}`, "กA");
  }, [name]);

  const open = (to: View) => ({
    id: buttonOf(to),
    onClick: () => {
      answering.forget();
      steps[to].enter();
    },
  });
  const form: FormProps = {
    page,
    typed,
    onType: answering.type,
    sending,
    refused,
    onSend: (said) => void send(said),
    onBack: back,
  };
  const sheet = {
    paper: paperOf(page),
    logo: logo && `data:${logo.mimeType};base64,${logo.base64}`,
  };
  const { company } = paper;
  const print = (
    <>
      <PrintButton onInside={() => setInside(true)} />
      {inside ? <Outside code={code} /> : null}
    </>
  );
  const size = (
    <Button
      type="button"
      variant="ghost"
      className={cn(LOW, "-mr-2 px-2")}
      onClick={() => setFullSize((on) => !on)}
    >
      {fullSize ? (
        <ZoomOut aria-hidden="true" />
      ) : (
        <ZoomIn aria-hidden="true" />
      )}
      {t(fullSize ? "paper.smaller" : "paper.larger")}
    </Button>
  );
  /** Said on top, but not while an answer is typed. */
  const says = view === undefined || view === "paper";
  return (
    <div className="mx-auto max-w-6xl lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-6 lg:p-6">
      <PaperForPrinter {...sheet} />
      <main
        ref={main}
        tabIndex={-1}
        className="grid gap-4 p-4 outline-none lg:sticky lg:top-6 lg:order-2 lg:p-0"
      >
        <header className="flex items-start gap-3">
          {sheet.logo ? (
            // oxlint-disable-next-line nextjs/no-img-element -- a data address
            <img
              src={sheet.logo}
              alt=""
              className="size-9 shrink-0 rounded-md bg-white object-contain"
            />
          ) : null}
          <div className="min-w-0 flex-1">
            {company ? (
              <p className="font-semibold wrap-anywhere">
                {locale === "th"
                  ? company.name
                  : (company.nameEn ?? company.name)}
              </p>
            ) : null}
            <h1 className="text-sm text-muted">
              {t("which", {
                number: paper.number,
                versionNo: paper.versionNo,
              })}
            </h1>
          </div>
          <Languages />
        </header>
        {/* On the page all the time: a region that comes already filled is not
            read out. */}
        <div
          ref={status}
          role="status"
          tabIndex={-1}
          className={cn(
            "grid gap-3 outline-none",
            !(says && (news || state.answer || !can.length))
              ? "sr-only"
              : view === "paper" && "max-lg:sr-only",
          )}
        >
          {says && news ? (
            <Notice role="none" tone="warning" title={t(`news.${news}`)} />
          ) : null}
          {says ? <Said page={page} /> : null}
        </div>
        {view === "accept" ? (
          <AcceptForm {...form} />
        ) : view === "ask" ? (
          <AskForm {...form} />
        ) : view === "no" ? (
          <NoForm {...form} />
        ) : (
          <>
            {view === "paper" ? (
              // On a computer the paper is beside this already.
              <div className="lg:hidden">
                <Step title={t("paper.title")} aside={size} onBack={back}>
                  <PaperView {...sheet} fullSize={fullSize} className="-mx-4" />
                  {print}
                </Step>
              </div>
            ) : null}
            <div
              className={cn("grid gap-4", view === "paper" && "hidden lg:grid")}
            >
              {ended &&
              paper.terms.validUntil &&
              state.answer?.kind !== "YES" ? (
                <Notice
                  tone="warning"
                  title={t("ended", {
                    day: formatBusinessDate(paper.terms.validUntil, locale),
                  })}
                />
              ) : null}
              <Summary paper={paper} />
              <div className="grid gap-3">
                <Wide
                  variant="outline"
                  className="lg:hidden"
                  {...open("paper")}
                >
                  <FileText aria-hidden="true" />
                  {t("paper.see")}
                </Wide>
                {print}
                <Files
                  code={code}
                  paper={paper}
                  onInside={() => setInside(true)}
                  onNewer={() => void again("VERSION_CONFLICT")}
                />
              </div>
              {refused && !sending ? (
                <ErrorNotice
                  message={t(
                    refused.code === "TOO_OFTEN" ? "tooOften" : "failed",
                  )}
                />
              ) : null}
              {can.length ? (
                <div className="grid gap-3">
                  {can.includes("YES") ? (
                    <Wide {...open("accept")}>{t("accept.open")}</Wide>
                  ) : null}
                  {can.includes("CHANGE") ? (
                    <Wide
                      variant={can.includes("YES") ? "outline" : "default"}
                      {...open("ask")}
                    >
                      {t(ended ? "ask.openNew" : "ask.open")}
                    </Wide>
                  ) : null}
                  {can.includes("NO") ? (
                    <Wide variant="ghost" {...open("no")}>
                      {t("no.open")}
                    </Wide>
                  ) : null}
                </div>
              ) : null}
            </div>
          </>
        )}
      </main>
      <PaperView {...sheet} className="hidden rounded-lg lg:block" />
    </div>
  );
}
