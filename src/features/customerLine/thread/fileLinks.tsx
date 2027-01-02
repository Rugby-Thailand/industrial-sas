"use client";

import { useAuth } from "@clerk/nextjs";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useSignedLinks } from "@/hooks/useSignedLinks";
import { useMutation } from "@/lib/convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { lineWrites, type ChatMessage } from "../lineApi";

interface FileLinks {
  readonly links: ReadonlyMap<string, string>;
  /** The address did not open: ask for another one. */
  readonly invalidate: (id: string) => void;
  /** Of a row with files: they get addresses while it is near. */
  readonly watch: (messageId: string, row: HTMLElement) => () => void;
}
const Links = createContext<FileLinks>({
  links: new Map(),
  invalidate: () => undefined,
  watch: () => () => undefined,
});
export const useFileLinks = () => useContext(Links);
export const fileId = (messageId: string, place: number) =>
  `${messageId}:${place}`;

/** Photos are fetched this far before they come into view. */
const NEAR = "800px 0px";
/** The server signs the files of this many messages at a time. */
const AT_ONCE = 50;

/** Addresses of the files near the screen, asked for together. */
export function FileLinksProvider({
  chatId,
  rows,
  children,
}: {
  readonly chatId: string;
  readonly rows: readonly ChatMessage[];
  readonly children: ReactNode;
}) {
  const { userId, orgId } = useAuth();
  const files = useMutation(lineWrites.files);
  const [near, setNear] = useState<ReadonlySet<string>>(new Set());
  const observer = useRef<IntersectionObserver>(null);

  const mark = useCallback((id: string, isNear: boolean) => {
    setNear((now) => {
      if (now.has(id) === isNear) return now;
      const next = new Set(now);
      if (isNear) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const watched = useRef(new WeakMap<Element, string>());
  const watch = useCallback(
    (id: string, row: HTMLElement) => {
      if (typeof IntersectionObserver === "undefined") mark(id, true);
      else {
        watched.current.set(row, id);
        observer.current ??= new IntersectionObserver(
          (entries) => {
            for (const { target, isIntersecting } of entries)
              mark(watched.current.get(target)!, isIntersecting);
          },
          // The refs of the rows are set before the one of what scrolls them.
          { root: row.closest("[data-thread]"), rootMargin: NEAR },
        );
        observer.current.observe(row);
      }
      return () => {
        observer.current?.unobserve(row);
        mark(id, false);
      };
    },
    [mark],
  );
  useEffect(
    () => () => {
      observer.current?.disconnect();
      observer.current = null;
    },
    [],
  );

  const wanted = useMemo(
    () =>
      rows.flatMap((row) =>
        near.has(row._id)
          ? row.files.flatMap(({ state }, place) =>
              state === "READY" ? [fileId(row._id, place)] : [],
            )
          : [],
      ),
    [rows, near],
  );
  const sign = async (ids: readonly string[]) => {
    const messageIds = [
      ...new Set(ids.map((id) => id.slice(0, id.lastIndexOf(":")))),
    ] as Id<"customerLineMessages">[];
    const value = [];
    for (let from = 0; from < messageIds.length; from += AT_ONCE) {
      const answer = await files({
        chatId,
        messageIds: messageIds.slice(from, from + AT_ONCE),
      });
      if (!answer.ok) return { ok: false } as const;
      value.push(
        ...answer.value.map(({ messageId, place, url }) => ({
          documentId: fileId(messageId, place),
          url,
        })),
      );
    }
    return { ok: true, value } as const;
  };
  const { links, invalidate } = useSignedLinks(
    wanted,
    sign,
    `customer-line:${orgId ?? ""}:${userId ?? ""}:${chatId}`,
  );
  const value = useMemo(
    () => ({ links, invalidate, watch }),
    [links, invalidate, watch],
  );
  return <Links.Provider value={value}>{children}</Links.Provider>;
}
