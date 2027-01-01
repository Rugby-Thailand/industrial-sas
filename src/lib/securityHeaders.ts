export interface ResponseHeader {
  readonly key: string;
  readonly value: string;
}

const ENFORCED_CSP = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join("; ");

const REPORTED_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.r2.cloudflarestorage.com",
  "font-src 'self' data:",
  "connect-src 'self' https: wss:",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
  ENFORCED_CSP,
].join("; ");

const PERMISSIONS_POLICY = [
  "accelerometer=()",
  "camera=(self)",
  "display-capture=()",
  "geolocation=(self)",
  "gyroscope=()",
  "magnetometer=()",
  "microphone=()",
  "payment=()",
  "usb=()",
].join(", ");

const HSTS = "max-age=86400";

export function securityHeaders(isProduction: boolean): ResponseHeader[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },

    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },

    { key: "X-Frame-Options", value: "DENY" },
    { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
    { key: "Content-Security-Policy", value: ENFORCED_CSP },
    {
      key: "Content-Security-Policy-Report-Only",
      value: REPORTED_CSP,
    },
    ...(isProduction
      ? [{ key: "Strict-Transport-Security", value: HSTS }]
      : []),
  ];
}

/** Only the sandboxed static plan assets may be embedded by this app. */
export function sameOriginReferenceFrameHeaders(
  isProduction: boolean,
): ResponseHeader[] {
  return securityHeaders(isProduction).map((header) => {
    if (header.key === "X-Frame-Options")
      return { ...header, value: "SAMEORIGIN" };
    if (
      header.key === "Content-Security-Policy" ||
      header.key === "Content-Security-Policy-Report-Only"
    )
      return {
        ...header,
        value: header.value.replace(
          "frame-ancestors 'none'",
          "frame-ancestors 'self'",
        ),
      };
    return header;
  });
}

/**
 * The driver's page, which anybody can open. No other site learns its address
 * and no search engine keeps it. The code behind `#` is in no request at all.
 */
export const driverPageHeaders = (
  /** The one place besides the app that this page talks to. */
  convexUrl: string | undefined,
): readonly ResponseHeader[] => [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  // It needs no camera and no place. The driver scans before it opens.
  {
    key: "Permissions-Policy",
    value: PERMISSIONS_POLICY.replaceAll("(self)", "()"),
  },
  // Only watched on the other pages. This one is small enough to hold to it.
  {
    key: "Content-Security-Policy",
    value: REPORTED_CSP.replace(
      "connect-src 'self' https: wss:",
      ["connect-src 'self'", ...convexSources(convexUrl)].join(" "),
    ),
  },
];

/**
 * The customer's page of a quotation, which anybody with its link can open.
 * It asks Convex single questions, gets its files from the site address of
 * Convex, and loads nothing else from anywhere.
 */
export const quotationPageHeaders = (
  convexUrl: string | undefined,
  /** Where the files come from. */
  siteOrigin: string | undefined,
  isProduction: boolean,
): readonly ResponseHeader[] => [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  {
    key: "Permissions-Policy",
    value: PERMISSIONS_POLICY.replaceAll("(self)", "()"),
  },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'none'",
      // Next writes scripts into the page. Only a developer's own needs eval.
      `script-src 'self' 'unsafe-inline'${isProduction ? "" : " 'unsafe-eval'"}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      ["connect-src 'self'", ...originsOf(convexUrl, siteOrigin)].join(" "),
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; "),
  },
];
const originsOf = (...urls: readonly (string | undefined)[]) =>
  urls.flatMap((url) =>
    url && URL.canParse(url) ? [new URL(url).origin] : [],
  );

function convexSources(url: string | undefined): readonly string[] {
  if (!url || !URL.canParse(url)) return ["https:", "wss:"];
  const { origin } = new URL(url);
  return [origin, origin.replace(/^http/, "ws")];
}

/**
 * Public build provenance for release smoke checks. The gated release build
 * sets RELEASE_SHA (a public commit SHA); any other value emits nothing.
 */
export function releaseProvenanceHeaders(
  releaseSha: string | undefined,
): ResponseHeader[] {
  return /^[0-9a-f]{40}$/.test(releaseSha ?? "")
    ? [{ key: "X-Release-Sha", value: releaseSha as string }]
    : [];
}

export const SECURITY_POLICY = {
  ENFORCED_CSP,
  REPORTED_CSP,
  PERMISSIONS_POLICY,
  HSTS,
} as const;
