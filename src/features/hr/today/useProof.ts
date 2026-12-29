"use client";

import { useEffect, useRef, useState } from "react";

import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { uploadSignedFile } from "@/lib/uploadSignedFile";

import {
  findPosition,
  thisDevice,
  type ClockProof,
  type ClockRules,
} from "./clockProof";
import type { Clock, LiveToday } from "./useClock";

const NOTHING: ClockRules = {
  placeRequired: false,
  selfie: "OFF",
  mobileOnly: false,
  places: [],
};
/** A tap on a page that has just opened waits this long for the rules. */
const RULES_WAIT_MS = 4_000;
/** A photo nobody demands may hold the time back this long, and no longer. */
export const PHOTO_WAIT_MS = 8_000;

/** What is happening between the tap and the sending. */
export type ProofStep =
  "RULES" | "LOCATING" | "PHOTO" | "SENDING_PHOTO" | "SCANNING";

/** A camera that is open, and who waits for what it brings. */
export type ProofAsk =
  | { readonly kind: "PHOTO"; readonly answer: (photo: File | null) => void }
  | { readonly kind: "SCAN"; readonly answer: (code: string | null) => void };

interface Photo {
  readonly file: File;
  readonly url: string;
  /** Its number once it was sent; a second try does not send it again. */
  readonly id?: string;
}

/**
 * What the workplace asks to see at a tap, collected one after the other:
 * where the phone is, a photo, a code. Nothing is sent before all of it is
 * there, and stopping halfway leaves the clock as it was.
 */
export function useProof(today: LiveToday, clock: Clock) {
  const answer = useQuery(hrRefs.clockRequirements, {
    date: today.businessDate,
  });
  const rules: ClockRules | undefined =
    answer === undefined
      ? undefined
      : answer.ok && answer.value?.ok === true
        ? answer.value
        : NOTHING;
  const beginUpload = useMutation(hrRefs.beginUpload);
  const [step, setStep] = useState<ProofStep | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [ask, setAsk] = useState<ProofAsk | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [lost, setLost] = useState(false);
  const running = useRef(false);
  const waiting = useRef<((rules: ClockRules) => void)[]>([]);
  const page = useRef<AbortController | null>(null);
  // The clock as it is when everything is collected, not as it was tapped.
  const latest = useRef({ clock, photo });
  useEffect(() => {
    latest.current = { clock, photo };
  });
  useEffect(() => {
    if (rules)
      for (const answerer of waiting.current.splice(0)) answerer(rules);
  }, [rules]);
  useEffect(() => {
    const open = new AbortController();
    page.current = open;
    return () => {
      open.abort();
      const { photo: left } = latest.current;
      if (left) URL.revokeObjectURL(left.url);
    };
  }, []);

  const known = async (): Promise<ClockRules> => {
    if (rules) return rules;
    setStep("RULES");
    return await new Promise((resolve) => {
      waiting.current.push(resolve);
      setTimeout(() => resolve(NOTHING), RULES_WAIT_MS);
    });
  };
  const replace = (file: File | null): Photo | null => {
    const { photo: old } = latest.current;
    if (old) URL.revokeObjectURL(old.url);
    const next = file && { file, url: URL.createObjectURL(file) };
    latest.current = { ...latest.current, photo: next };
    setPhoto(next);
    return next;
  };
  /** Opens a camera; null when the person closes it. */
  const bring = <Brought>(kind: ProofAsk["kind"]) =>
    new Promise<Brought | null>((resolve) => {
      setAsk({
        kind,
        answer: (brought: Brought | null) => {
          setAsk(null);
          resolve(brought);
        },
      } as ProofAsk);
    });
  const sent = async (
    held: Photo,
    signal: AbortSignal,
  ): Promise<string | null> => {
    if (held.id !== undefined) return held.id;
    try {
      const outcome = await beginUpload({
        fileName: held.file.name,
        contentType: held.file.type,
        size: held.file.size,
        purpose: "CLOCK_SELFIE",
      });
      if (!outcome.ok || outcome.value.written !== true) return null;
      if (signal.aborted) return null;
      const { uploadUrl, attachmentId } = outcome.value;
      await uploadSignedFile(
        { uploadUrl, contentType: held.file.type },
        held.file,
        signal,
      );
      if (!signal.aborted) setPhoto({ ...held, id: attachmentId });
      return attachmentId;
    } catch {
      return null;
    }
  };

  /** Sends the photo; one that is not demanded gives up after a while. */
  const sentInTime = async (
    held: Photo,
    demanded: boolean,
  ): Promise<string | null> => {
    const open = page.current?.signal;
    const stop = new AbortController();
    const left = () => stop.abort();
    open?.addEventListener("abort", left);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        sent(held, stop.signal),
        ...(demanded
          ? []
          : [
              new Promise<null>((resolve) => {
                timer = setTimeout(() => {
                  stop.abort();
                  resolve(null);
                }, PHOTO_WAIT_MS);
              }),
            ]),
      ]);
    } finally {
      clearTimeout(timer);
      open?.removeEventListener("abort", left);
    }
  };

  /** Everything asked for, or what stopped it; null when the person did. */
  const collect = async (
    scan: boolean,
  ): Promise<ClockProof | string | null> => {
    const asked = await known();
    const has = (method: "GPS" | "QR") =>
      asked.places.some((place) => place.method === method);
    const byCode = asked.placeRequired && (scan || !has("GPS"));
    let proof: ClockProof = asked.mobileOnly ? { device: thisDevice() } : {};
    if (asked.placeRequired && !byCode) {
      setStep("LOCATING");
      const position = await findPosition();
      if (typeof position === "string") return position;
      proof = { ...proof, location: position };
    }
    let held = asked.selfie === "OFF" ? null : latest.current.photo;
    if (asked.selfie === "REQUIRED" && held === null) {
      setStep("PHOTO");
      const file = await bring<File>("PHOTO");
      if (file === null) return null;
      held = replace(file);
    }
    if (held !== null) {
      setStep("SENDING_PHOTO");
      const id = await sentInTime(held, asked.selfie === "REQUIRED");
      if (id !== null) proof = { ...proof, selfieId: id };
      else if (asked.selfie === "REQUIRED") return "CLOCK_PHOTO_NOT_SENT";
      else setLost(true);
    }
    // Last, because a code is only good for a moment.
    if (byCode && has("QR")) {
      setStep("SCANNING");
      const code = await bring<string>("SCAN");
      if (code === null) return null;
      proof = { ...proof, qrCode: code };
    }
    return proof;
  };

  /** A photo belongs to one time; one that cannot be used is taken again. */
  const settle = (result: Awaited<ReturnType<Clock["submit"]>>) => {
    if (
      result.kind === "SAVED" ||
      (result.kind === "REFUSED" && result.code.startsWith("ATTACHMENT_"))
    )
      replace(null);
  };
  const start = async (scan = false) => {
    const { action } = clock;
    if (action === undefined || clock.locked || running.current) return;
    const open = page.current;
    running.current = true;
    setTrouble(null);
    setLost(false);
    try {
      const proof = await collect(scan);
      // Another tab may have clocked in meanwhile: this tap was not for that.
      if (
        open?.signal.aborted ||
        proof === null ||
        latest.current.clock.action !== action
      )
        return;
      if (typeof proof === "string") {
        setTrouble(proof);
        return;
      }
      setStep(null);
      const nothing = Object.keys(proof).length === 0;
      settle(await latest.current.clock.submit(nothing ? undefined : proof));
    } finally {
      running.current = false;
      setStep(null);
    }
  };

  return {
    rules: rules ?? NOTHING,
    step,
    /** Why the last tap was not sent. */
    trouble,
    /** No tap can work here: the button is off and the reason beside it. */
    blocked:
      rules === undefined
        ? null
        : rules.mobileOnly && thisDevice() === "DESKTOP"
          ? "CLOCK_MOBILE_ONLY"
          : rules.placeRequired && rules.places.length === 0
            ? "CLOCK_NO_WAY"
            : null,
    ask,
    photo,
    /** The time was sent, but a photo nobody demanded was not. */
    lost,
    start,
    addPhoto: async () => {
      if (running.current) return;
      const file = await bring<File>("PHOTO");
      if (file) replace(file);
    },
    dropPhoto: () => void replace(null),
    /** Sends an unanswered tap once more, with the proof it had. */
    retry: async () => settle(await clock.retry()),
  };
}

export type Proof = ReturnType<typeof useProof>;
