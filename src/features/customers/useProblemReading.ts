"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { SentPhoto } from "./useProblemPhotos";
import type { ProblemFound } from "./problemDraft";
import { useAction, useMutation } from "@/lib/convex/react";

type Source =
  | { readonly text: string }
  /** A photo is read once it was sent; null when it never was. */
  | { readonly photo: Promise<SentPhoto | null> };

type Answer =
  | { readonly found: ProblemFound }
  | { readonly message: string }
  /** The photo did not arrive, and says so itself. */
  | null;

/**
 * Asks AI to read a problem out of pasted words or a picture. Several can be
 * read at once; `onFound` gets what they say in the order they were added, and
 * says whether it filled anything. It never saves, and never locks the form.
 */
export function useProblemReading(
  onFound: (found: ProblemFound, customerId: string | undefined) => boolean,
) {
  const t = useTranslations("CustomerProblems.reading");
  const propose = useAction(api.customers.problemAi.propose);
  const sign = useMutation(api.customers.problems.signPhotos);
  const [waiting, setWaiting] = useState(0);
  const [result, setResult] = useState<
    "FILLED" | "NOTHING" | { readonly message: string }
  >();
  const order = useRef<Promise<unknown>>(Promise.resolve());
  const round = useRef(0);
  const latest = useRef(onFound);
  useEffect(() => {
    latest.current = onFound;
  });
  useEffect(
    () => () => {
      round.current += 1;
      setWaiting(0);
    },
    [],
  );

  /** What is asked about; null when there is no photo to read. */
  async function argsOf(source: Source) {
    if ("text" in source) return source;
    const photo = await source.photo;
    const signed = photo && (await sign({ fileIds: [photo.fileId] }));
    const url = signed?.ok ? signed.value[0]?.url : undefined;
    return photo && url
      ? { photo: { url, contentType: photo.contentType } }
      : null;
  }

  async function ask(
    source: Source,
    customerId: string | undefined,
  ): Promise<Answer> {
    try {
      const args = await argsOf(source);
      if (!args) return null;
      const outcome = await propose({
        ...args,
        ...(customerId === undefined ? {} : { customerId }),
      });
      const answer = outcome.ok ? outcome.value : undefined;
      if (answer?.ok) return { found: answer.value };
      if (answer?.error.code === "UNSUPPORTED") return { found: {} };
      return {
        message:
          answer && "retryAfterMs" in answer
            ? t("errors.RATE_LIMITED", {
                minutes: Math.max(1, Math.ceil(answer.retryAfterMs / 60_000)),
              })
            : t(`errors.${answer?.error.code ?? "AI_UNAVAILABLE"}`),
      };
    } catch {
      // The connection dropped: the form still works by hand.
      return { message: t("errors.AI_UNAVAILABLE") };
    }
  }

  function read(source: Source, customerId: string | undefined) {
    const mine = round.current;
    setResult(undefined);
    setWaiting((count) => count + 1);
    const answer = ask(source, customerId);
    order.current = order.current.then(async () => {
      const said = await answer;
      if (mine !== round.current) return;
      setWaiting((count) => count - 1);
      if (!said) return;
      if ("message" in said) setResult(said);
      else {
        const filled = latest.current(said.found, customerId);
        // An earlier picture filled the form; this one had nothing to add.
        setResult((before) =>
          filled ? "FILLED" : before === "FILLED" ? before : "NOTHING",
        );
      }
    });
  }

  return {
    read,
    reading: waiting > 0,
    result,
    /** What is still on its way is about what was there before. */
    cancel: () => {
      round.current += 1;
      setWaiting(0);
      setResult(undefined);
    },
  };
}
export type ProblemReading = ReturnType<typeof useProblemReading>;
