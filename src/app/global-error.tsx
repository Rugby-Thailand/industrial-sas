"use client";

import { useEffect } from "react";

import { useObservability } from "@/components/providers/ObservabilityProvider";
import { Button } from "@/components/ui/button";
import { applicationRenderErrorEvent } from "@/lib/observability/applicationError";
import { DRIVER_PATH } from "../../convex/model/stock/driver";

export default function GlobalError({
  error,
  reset,
}: {
  readonly error: Error & { readonly digest?: string };
  readonly reset: () => void;
}) {
  const observability = useObservability();

  useEffect(() => {
    void error;
    // Nothing about the phone of a driver is reported: see
    // instrumentation-client.
    if (window.location.pathname.startsWith(`${DRIVER_PATH}/`)) return;
    observability.record(applicationRenderErrorEvent("global", Date.now()));
  }, [error, observability]);

  return (
    <html lang="th" style={{ colorScheme: "light dark" }}>
      <head>
        {/* No app stylesheet here, so these copy the globals.css tokens in
            both modes; theme-contrast.test.ts keeps them equal. */}
        <style>{`
          :root {
            --global-error-canvas: #f1f5f9;
            --global-error-surface: #ffffff;
            --global-error-text: #090f1a;
            --global-error-danger: #b91c1c;
            --global-error-accent: #1740b8;
            --global-error-accent-text: #ffffff;
          }
          @media (prefers-color-scheme: dark) {
            :root {
              --global-error-canvas: #06090f;
              --global-error-surface: #0d131d;
              --global-error-text: #ffffff;
              --global-error-danger: #ffb4ab;
              --global-error-accent: #2952d6;
              --global-error-accent-text: #ffffff;
            }
          }
        `}</style>
      </head>
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          boxSizing: "border-box",
          color: "var(--global-error-text)",
          background: "var(--global-error-canvas)",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <main
          role="alert"
          aria-labelledby="global-error-title"
          style={{
            width: "min(100%, 560px)",
            padding: "24px",
            border: "1px solid var(--global-error-danger)",
            borderLeftWidth: "4px",
            borderRadius: "12px",
            background: "var(--global-error-surface)",
          }}
        >
          <h1
            id="global-error-title"
            style={{ margin: 0, fontSize: "1.25rem" }}
          >
            เกิดข้อผิดพลาดที่ไม่คาดคิด / Unexpected error
          </h1>
          <p style={{ margin: "12px 0 0", lineHeight: 1.6 }}>
            หน้าจอนี้ทำงานต่อไม่ได้ กรุณาลองใหม่ / This screen could not
            continue. Please try again.
          </p>
          <Button
            type="button"
            onClick={reset}
            variant="default"
            size="touch"
            className="mt-5 border-0 font-bold"
            style={{
              color: "var(--global-error-accent-text)",
              background: "var(--global-error-accent)",
            }}
          >
            ลองใหม่ / Try again
          </Button>
        </main>
      </body>
    </html>
  );
}
