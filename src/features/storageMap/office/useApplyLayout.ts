"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import { useMutation } from "@/lib/convex/react";
import { layoutPlanRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";

interface Request {
  readonly key: string;
  /** The version somebody looked at. Without it the newest one is taken. */
  readonly revision?: string | undefined;
  /** Spots of other buildings give up the codes this layout uses. */
  readonly renameOld?: boolean;
}

/**
 * Applies a layout in steps, as one change takes 60 spots. Every step counts
 * at once. When it stops half way, starting again goes on with the rest.
 */
export function useApplyLayout() {
  const t = useTranslations("StockOffice.layouts");
  const { warehouseId } = useDesk();
  const formatRefusal = useRefusalFormatter();
  const apply = useMutation(layoutPlanRefs.apply);
  const operation = useAsyncOperation({
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const [state, setState] = useState<{
    readonly key: string;
    /** Spots still to do, once a step said so. */
    readonly left?: number;
    readonly message?: string;
  } | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  function start({ key, revision, renameOld }: Request, onDone: () => void) {
    if (operation.busy) return;
    setState({ key });
    void operation.run(
      async () => {
        for (;;) {
          const outcome = await apply({
            warehouseId,
            key,
            ...(revision === undefined ? {} : { revision }),
            ...(renameOld ? { renameOld } : {}),
          });
          const denied = readAuthorizationRefusal(outcome);
          if (denied)
            return formatRefusal({ ...denied, featureLabel: t("title") });
          if (!outcome.ok) return t("errors.UNKNOWN");
          const step = outcome.value;
          if (!step.written)
            return t(
              step.error.code === "PLAN_CHANGED" ||
                step.error.code === "BLOCKED" ||
                step.error.code === "NOT_FOUND"
                ? `errors.${step.error.code}`
                : "errors.UNKNOWN",
            );
          if (step.done) return null;
          // Nobody is there any more to see the rest go wrong.
          if (!here.current) return null;
          setState({ key, left: step.left });
        }
      },
      (message) => {
        setState(message === null ? null : { key, message });
        if (message === null) onDone();
      },
    );
  }
  return {
    busy: operation.busy,
    /** The layout it is about: while it runs, and after it stopped. */
    key: state?.key,
    left: state?.left,
    message: operation.error ? t("errors.STOPPED") : state?.message,
    start,
  };
}
export type ApplyLayout = ReturnType<typeof useApplyLayout>;
