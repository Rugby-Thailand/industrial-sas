"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";
import { Button } from "@/components/ui/button";

/** Long enough to read, short enough to copy again. */
const COPIED_MS = 2000;

/** Select what the reader can see, so the keyboard or a long press copies it. */
function select(element: HTMLElement | null | undefined) {
  if (!element) return false;
  try {
    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement
    ) {
      element.focus();
      element.select();
      return true;
    }
    const selection = window.getSelection();
    selection?.selectAllChildren(element);
    return selection !== null;
  } catch {
    return false;
  }
}

/**
 * Copies `text`. The button itself answers “Copied” for two seconds. When the
 * browser refuses (an insecure address, a denied permission) it selects
 * `source`, the element that shows the text, and says to copy it by hand.
 */
export function CopyButton({
  text,
  label,
  source,
  variant = "ghost",
  size = "sm",
  testId,
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "onClick" | "asChild"> & {
  readonly text: string;
  /** What is copied: “Copy address”. */
  readonly label: string;
  readonly source?: RefObject<HTMLElement | null>;
  readonly testId?: string;
}) {
  const t = useTranslations("App");
  const [result, setResult] = useState<"copied" | "selected" | "failed">();
  const timer = useRef<number>(undefined);
  /** The newest press; an older one that answers late is ignored. */
  const latest = useRef(0);

  // An answer is about the text it copied, so new text starts over.
  const [answered, setAnswered] = useState(text);
  if (answered !== text) {
    setAnswered(text);
    setResult(undefined);
  }
  // Runs for new text and on unmount: a pending press then answers nobody.
  useEffect(
    () => () => {
      latest.current += 1;
      window.clearTimeout(timer.current);
    },
    [text],
  );

  async function copy() {
    const press = ++latest.current;
    let copied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      copied = false;
    }
    if (press !== latest.current) return;
    window.clearTimeout(timer.current);
    if (copied) {
      setResult("copied");
      timer.current = window.setTimeout(() => setResult(undefined), COPIED_MS);
    } else setResult(select(source?.current) ? "selected" : "failed");
  }

  const copied = result === "copied";
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-2">
      <Button
        {...props}
        type="button"
        variant={variant}
        size={size}
        onClick={() => void copy()}
        {...(testId === undefined ? {} : { "data-testid": testId })}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {copied ? t("copied") : label}
      </Button>
      {/* The button's new text is not announced; this is. */}
      <span
        role="status"
        className={
          copied || result === undefined ? "sr-only" : "text-xs text-muted"
        }
      >
        {copied
          ? t("copied")
          : result === undefined
            ? ""
            : t(result === "selected" ? "copySelected" : "copyFailed")}
      </span>
    </span>
  );
}
