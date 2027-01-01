"use client";

import { useRef, useState } from "react";

import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { useQuery_experimental } from "@/lib/convex/react";
import {
  salesRefs,
  type LineMessage,
  type LineSending,
  type SendWay,
} from "./salesApi";
import { useCustomerLink } from "./useCustomerLink";
import type { Desk } from "./useQuotationDesk";
import { refused, type SalesAnswer } from "./useSalesCommand";

/** `OTHER`: this page could not find out why. */
export type Line = Omit<LineSending, "problem"> & {
  readonly problem?: LineSending["problem"] | "OTHER";
};
/** LINE's state could not be read: say so, and offer the other ways. */
const UNKNOWN: Line = {
  groups: [],
  problem: "OTHER",
  hasLink: false,
  messages: [],
};

/** In the group or on its way: this version does not go there again. */
export const isThere = ({ state }: LineMessage) =>
  state === "SENT" || state === "WAITING";

/** The groups that can be used and do not have this version yet. */
export const openGroups = ({ groups, messages }: Line) =>
  groups.filter(
    ({ groupId, problem }) =>
      !problem &&
      !messages.some((one) => one.groupId === groupId && isThere(one)),
  );

/** Sending after the price ended asks the Price setter, not this person. */
async function sendAnswer(
  call: () => Promise<SalesAnswer>,
): Promise<SalesAnswer> {
  const answer = await call();
  return answer.ok &&
    !answer.value.ok &&
    answer.value.code === "VALID_UNTIL_NEEDED"
    ? refused("PRICE_ENDED", answer.value.field)
    : answer;
}

/**
 * How one quotation goes out: the usual way of this customer, the sheet before
 * a LINE message, and printing. A printed paper of a price that waits for an
 * answer carries a QR code of the customer's link.
 */
export function useSending(desk: Desk) {
  const { quotation, rights, command } = desk;
  const { quotationId, offer, status, revision, request } = quotation;
  const contact = rights.has("CONTACT");
  const link = useCustomerLink(desk);
  const asked = contact && offer?.readyAt !== undefined;
  const answer = useQuery_experimental({
    query: salesRefs.line,
    args: asked ? { quotationId } : "skip",
  });
  const found =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  const line: Line | null =
    found ?? (asked && answer.status !== "pending" ? UNKNOWN : null);
  const [lineOpen, setLineOpen] = useState(false);
  const sheet = useRef<DialogCompletionHandle>(null);
  const [paper, setPaper] = useState<{ readonly address: string | null }>();
  /** It was printed, but its QR code could not be made. */
  const [withoutCode, setWithoutCode] = useState(false);

  const { cameBy } = request;
  const last =
    line?.lastWay ??
    (cameBy === "LINE" || cameBy === "EMAIL" ? cameBy : ("PRINT" as const));

  /** `sent`: it went out just now, which this page may not have read yet. */
  async function print(sent = false) {
    const answers = sent || status === "SENT" || status === "CHANGE_ASKED";
    const wants = contact && answers;
    setWithoutCode(false);
    const address = wants ? await link.make("print") : null;
    setWithoutCode(wants && address === null);
    // The paper is what they came for: it prints without a code too.
    setPaper({ address });
  }

  async function send(way: Exclude<SendWay, "LINE">) {
    const again = offer?.sentWays.includes(way) ?? false;
    const went =
      again ||
      (await desk.run(
        "send",
        way,
        revision,
        (ids) => sendAnswer(() => desk.writes.send({ ...ids, way })),
        desk.follow,
      ));
    if (went && way === "PRINT") await print(true);
  }

  return {
    link,
    line,
    /** The usual way is known. Before that a tap could go the wrong way. */
    ready: !asked || answer.status !== "pending",
    first: last === "LINE" && line?.problem ? ("PRINT" as const) : last,
    /** Why the usual way, LINE, cannot be used. */
    problem: last === "LINE" ? line?.problem : undefined,
    choose: (way: SendWay) => {
      if (way !== "LINE") return void send(way);
      command.clear();
      setLineOpen(true);
    },
    /** To one group. What the server says about it shows where they are. */
    sendLine: (groupId: LineMessage["groupId"]) =>
      void desk.run(
        `line:${groupId}`,
        groupId,
        revision,
        (ids) =>
          sendAnswer(() => desk.writes.send({ ...ids, way: "LINE", groupId })),
        (saved) => {
          const done = () => {
            setLineOpen(false);
            desk.follow(saved);
          };
          // The write first lets go of the page, then the sheet of its step.
          command.complete(() =>
            sheet.current ? sheet.current.complete(done) : done(),
          );
        },
      ),
    sheet,
    lineOpen: lineOpen && desk.may("send"),
    closeLine: () => {
      setLineOpen(false);
      command.clear();
    },
    print: () => void print(),
    paper,
    donePrinting: () => setPaper(undefined),
    withoutCode,
  };
}
export type Sending = ReturnType<typeof useSending>;
