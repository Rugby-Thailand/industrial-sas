"use client";

import { useEffect } from "react";

import { useObservability } from "@/components/providers/ObservabilityProvider";
import { applicationRenderErrorEvent } from "@/lib/observability/applicationError";

export default function GlobalError({
  error,
  retry,
}: {
  readonly error: Error & { readonly digest?: string };
  readonly retry: () => void;
}) {
  const observability = useObservability();

  useEffect(() => {
    void error;
    observability.record(applicationRenderErrorEvent("global", Date.now()));
  }, [error, observability]);

  return (
    <html lang="th" style={{ colorScheme: "light dark" }}>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{`
          :root {
            --global-error-canvas: #f3f5f7;
            --global-error-surface: #ffffff;
            --global-error-text: #12161c;
            --global-error-danger: #b3261e;
            --global-error-accent: #0b5cad;
            --global-error-accent-text: #ffffff;
          }
          @media (prefers-color-scheme: dark) {
            :root {
              --global-error-canvas: #0b0e12;
              --global-error-surface: #303b48;
              --global-error-text: #eef1f5;
              --global-error-danger: #ffaaa2;
              --global-error-accent: #86bdff;
              --global-error-accent-text: #071522;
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
            boxSizing: "border-box",
            overflowWrap: "anywhere",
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
            <span lang="th">เกิดข้อผิดพลาดที่ไม่คาดคิด</span>
            {" / "}
            <span lang="en">Unexpected error</span>
          </h1>
          <p style={{ margin: "12px 0 0", lineHeight: 1.6 }}>
            <span lang="th">หน้าจอนี้ทำงานต่อไม่ได้ กรุณาลองใหม่</span>
            {" / "}
            <span lang="en">
              This screen could not continue. Please try again.
            </span>
          </p>
          <button
            type="button"
            onClick={retry}
            style={{
              marginTop: "20px",
              minHeight: "44px",
              padding: "8px 16px",
              border: 0,
              borderRadius: "6px",
              font: "inherit",
              fontWeight: 700,
              color: "var(--global-error-accent-text)",
              background: "var(--global-error-accent)",
            }}
          >
            <span lang="th">ลองใหม่</span>
            {" / "}
            <span lang="en">Try again</span>
          </button>
        </main>
      </body>
    </html>
  );
}
