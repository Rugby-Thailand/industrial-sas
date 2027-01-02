"use client";

import { useRef, useState } from "react";

import { useAction } from "@/lib/convex/react";
import { lineActions } from "../lineApi";

export interface Room {
  readonly room: "ENOUGH" | "NOT_ENOUGH" | "NOT_KNOWN";
  /** Messages of this month, and how many one answer here takes. */
  readonly left?: number;
  readonly needs?: number;
}

/**
 * Whether LINE still takes an answer to this chat this month. LINE is asked
 * once for each time a chat is opened, when somebody starts to answer.
 */
export function useRoom(chatId: string) {
  const check = useAction(lineActions.checkLimit);
  const [room, setRoom] = useState<Room | null>(null);
  const asked = useRef(false);
  return {
    room,
    ask: () => {
      if (asked.current) return;
      asked.current = true;
      check({ chatId }).then(
        (answer) => {
          if (answer.ok) setRoom(answer.value);
        },
        // Nobody is stopped by what LINE did not say.
        () => undefined,
      );
    },
  };
}
