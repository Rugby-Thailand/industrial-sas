import { useRef } from "react";

/** Keep the first command for matching retries until a response arrives. */
export function useUnansweredCommand<Command>() {
  const pending = useRef<{ key: string; command: Command } | null>(null);

  return async function send<Response>(
    key: string,
    create: () => Command,
    dispatch: (command: Command) => Promise<Response>,
  ): Promise<Response> {
    const attempt =
      pending.current?.key === key
        ? pending.current
        : { key, command: create() };
    pending.current = attempt;
    const response = await dispatch(attempt.command);
    // A late answer can retire only the attempt that received it.
    if (pending.current === attempt) pending.current = null;
    return response;
  };
}
