"use client";

import { useRef, useState } from "react";

import { keepTyped, keptTyped, typedFor, type Typed } from "./kept";
import {
  answerQuotation,
  openQuotation,
  type Answer,
  type OpenedPage,
  type Refused,
} from "./server";

export type News = "VERSION_CONFLICT" | "STEP_IS_OVER" | "PRICE_ENDED";
const isNews = (code: Refused["code"]): code is News =>
  code === "VERSION_CONFLICT" ||
  code === "STEP_IS_OVER" ||
  code === "PRICE_ENDED";

/**
 * What the customer types and sends, and how the quotation stands after it.
 * What is typed stays in the tab until an answer is taken.
 */
export function useAnswering(
  code: string,
  first: OpenedPage,
  onClosed: (refused: Refused) => void,
) {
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
  const { paper } = page;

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
  return {
    page,
    typed,
    type,
    sending,
    refused,
    news,
    settled,
    send,
    again,
    /** What was said about the last try is read. */
    forget: () => {
      setRefused(undefined);
      setNews(undefined);
    },
  };
}
