"use client";

import { FileText, Link2Off, WifiOff, ZoomIn, ZoomOut } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/spinner";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { LOCALES } from "@/i18n/routing";
import { formatBusinessDate } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";
import { AcceptForm, AskForm, NoForm, type FormProps } from "./AnswerForms";
import { Files, Outside, PrintButton } from "./Keep";
import {
  keepTyped,
  keptTyped,
  pageHref,
  typedFor,
  useQuotationCode,
  type Typed,
} from "./kept";
import { PaperForPrinter, PaperView, paperOf } from "./paper";
import { LOW, Step, Wide } from "./parts";
import {
  answerQuotation,
  openQuotation,
  type Answer,
  type OpenedPage,
  type Refused,
} from "./server";
import { Said, Summary } from "./Summary";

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

/** One thing to say, and whose page it is stays unsaid. */
function Calm({
  icon = <Link2Off aria-hidden="true" className="size-10 text-muted" />,
  title,
  text,
  children,
}: {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly text?: string;
  readonly children?: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh flex-col p-4">
      <div className="flex justify-end">
        <Languages />
      </div>
      <div
        role="status"
        className="grid flex-1 content-center justify-items-center gap-3 px-4 pb-24 text-center"
      >
        {icon}
        <h1 className="text-lg font-semibold">{title}</h1>
        {text ? <p className="text-sm">{text}</p> : null}
        {children}
      </div>
    </main>
  );
}

/** Plain links: the tab keeps the code and what is typed. */
function Languages() {
  const t = useTranslations("QuotationPage");
  const locale = useLocale();
  return (
    <nav aria-label={t("language")} className="-my-1 -mr-2 flex shrink-0">
      {LOCALES.map((one) => (
        <a
          key={one}
          href={pageHref(one)}
          lang={one}
          aria-current={one === locale ? "page" : undefined}
          className={cn(
            "grid min-h-11 min-w-10 place-items-center text-sm focus-ring",
            one === locale ? "font-semibold" : "text-muted underline",
          )}
        >
          {one === "th" ? "ไทย" : one.toUpperCase()}
        </a>
      ))}
    </nav>
  );
}

type News = "VERSION_CONFLICT" | "STEP_IS_OVER" | "PRICE_ENDED";
const isNews = (code: Refused["code"]): code is News =>
  code === "VERSION_CONFLICT" ||
  code === "STEP_IS_OVER" ||
  code === "PRICE_ENDED";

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
  const [page, setPage] = useState(first);
  const [typed, setTyped] = useState(() =>
    keptTyped(first.paper.versionNo, first.paper.sentAt),
  );
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [refused, setRefused] = useState<Refused>();
  const [news, setNews] = useState<News>();
  /** Goes up when an answer is settled: what is open closes. */
  const [settled, setSettled] = useState(0);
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
  useEffect(() => {
    leave.current = back;
  });
  useEffect(() => {
    if (settled) leave.current();
  }, [settled]);

  // Back on the page: the button that opened the step, or what came of it.
  const main = useRef<HTMLDivElement>(null);
  const [before, setBefore] = useState(view);
  const [returned, setReturned] = useState<View>();
  if (before !== view) {
    setBefore(view);
    setReturned(view ? undefined : before);
  }
  useEffect(() => {
    if (!returned) return;
    const opener = document.getElementById(buttonOf(returned));
    (opener ?? main.current)?.focus();
  }, [returned]);

  // The name of the PDF, and of the page in the list of open ones.
  const name = `${t("title")} ${paper.number}`;
  useEffect(() => {
    document.title = name;
    // On a phone the paper is out of sight, and it prints in the same font.
    const { fontFamily } = getComputedStyle(document.body);
    void document.fonts?.load(`11px ${fontFamily}`, "กA");
  }, [name]);

  const type = (change: Partial<Typed>) => {
    const next = { ...typed, ...change };
    setTyped(next);
    keepTyped(next);
    setRefused(undefined);
  };
  /** Somebody was faster: shows how it stands now, and answers nothing. */
  async function again(why: News) {
    const now = await openQuotation(code);
    if (!now.ok)
      return now.code === "NOT_FOUND" ? onClosed(now) : setRefused(now);
    const mine = typedFor(typed, now.paper.versionNo, now.paper.sentAt);
    setPage(now);
    setTyped(mine);
    keepTyped(mine);
    setNews(why);
    setSettled((times) => times + 1);
  }
  async function send(said: Omit<Answer, "versionNo" | "sentAt">) {
    // The button is still there for a second tap in the same moment.
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setRefused(undefined);
    setNews(undefined);
    const answer = await answerQuotation(code, {
      ...said,
      versionNo: paper.versionNo,
      sentAt: paper.sentAt,
    });
    if (answer.ok) {
      setPage({ ...page, state: answer.state });
      setTyped(typedFor(null, paper.versionNo, paper.sentAt));
      keepTyped(null);
      setSettled((times) => times + 1);
    } else if (isNews(answer.code)) await again(answer.code);
    else if (answer.code === "NOT_FOUND") onClosed(answer);
    else setRefused(answer);
    busy.current = false;
    setSending(false);
  }

  const open = (to: View) => ({
    id: buttonOf(to),
    onClick: () => {
      setRefused(undefined);
      setNews(undefined);
      steps[to].enter();
    },
  });
  const form: FormProps = {
    page,
    typed,
    onType: type,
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
      aria-pressed={fullSize}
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
              <div role="status" className="grid gap-3 empty:hidden">
                {news ? (
                  <Notice tone="warning" title={t(`news.${news}`)} />
                ) : null}
                <Said page={page} />
              </div>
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
