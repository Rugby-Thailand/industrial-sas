"use client";

import { useRef } from "react";

/** Keep the first command for matching retries until a response arrives. */
export function useUnansweredCommand<Command>() {
  const pending = useRef<{ key: string; command: Command } | null>(null);

  return async function send<Response>(
    key: string,
    create: () => Command,
    dispatch: (command: Command, retry: boolean) => Promise<Response>,
  ): Promise<Response> {
    const previous = pending.current;
    const attempt =
      previous?.key === key ? previous : { key, command: create() };
    pending.current = attempt;
    const response = await dispatch(attempt.command, previous === attempt);
    // A late answer can retire only the attempt that received it.
    if (pending.current === attempt) pending.current = null;
    return response;
  };
}
