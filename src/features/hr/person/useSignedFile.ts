"use client";

import { useState } from "react";

import { classifyOutcome } from "../useHrWrite";

export interface FileRef {
  readonly id: string;
  readonly fileName: string;
}

/**
 * Opens a private file in a new tab. The link is asked for on the tap and
 * each ask is recorded, so it is never fetched ahead of time or kept. The tab
 * opens first: a browser blocks one that opens after the answer.
 */
export function useSignedFile(
  sign: (attachmentId: string, requestId: string) => Promise<unknown>,
) {
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const open = async (attachmentId: string) => {
    const tab = window.open("", "_blank");
    if (tab !== null) tab.opener = null;
    setPending(attachmentId);
    setFailed(null);
    let code = "FILE_NOT_OPENED";
    try {
      const result = classifyOutcome<{ readonly url: string }>(
        await sign(attachmentId, crypto.randomUUID()),
      );
      if (result.kind === "SAVED" && tab !== null) {
        tab.location.replace(result.value.url);
        setPending(null);
        return;
      }
      if (result.kind === "REFUSED") code = result.code;
    } catch {
      /* The tab closes again and the message says it did not open. */
    }
    tab?.close();
    setPending(null);
    setFailed(code);
  };
  return { open, pending, failed };
}
