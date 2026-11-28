"use client";

import { useConvex } from "convex/react";
import { useLayoutEffect, useRef, useState } from "react";

import { downloadCsv } from "@/lib/csv";
import {
  attemptsRef,
  exportUsage,
  operationsRef,
  type UsageExportScope,
} from "./usageExport";

type ExportStatus = "pending" | "error" | "timezone" | null;

/** A download is valid only while the answered report that started it is live. */
export function useReportExport(scopeKey: string | null) {
  const convex = useConvex();
  const [snapshot, setSnapshot] = useState<{
    scopeKey: string | null;
    status: ExportStatus;
  }>({ scopeKey, status: null });
  const life = useRef({ generation: 0, running: false });
  if (snapshot.scopeKey !== scopeKey) {
    setSnapshot({ scopeKey, status: null });
  }
  const status = snapshot.scopeKey === scopeKey ? snapshot.status : null;

  useLayoutEffect(() => {
    const current = life.current;
    return () => {
      current.generation++;
      current.running = false;
    };
  }, [scopeKey]);

  function cancel() {
    life.current.generation++;
    life.current.running = false;
    setSnapshot({ scopeKey, status: null });
  }

  async function run(scope: UsageExportScope) {
    const current = life.current;
    if (scopeKey === null || current.running) return;
    current.running = true;
    const generation = ++current.generation;
    const isCurrent = () => current.generation === generation;
    setSnapshot({ scopeKey, status: "pending" });
    const result = await exportUsage(
      {
        operations: (query) => convex.query(operationsRef, query),
        attempts: (query) => convex.query(attemptsRef, query),
      },
      scope,
      isCurrent,
    );
    if (!isCurrent()) return;
    current.running = false;
    if (result.kind !== "READY") {
      setSnapshot({
        scopeKey,
        status:
          result.kind !== "FAILED"
            ? null
            : result.reason === "TIMEZONE_CHANGED"
              ? "timezone"
              : "error",
      });
      return;
    }
    try {
      downloadCsv(result.fileName, result.csv);
      setSnapshot({ scopeKey, status: null });
    } catch {
      setSnapshot({ scopeKey, status: "error" });
    }
  }

  return { status, cancel, run };
}
