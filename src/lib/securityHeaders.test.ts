import { describe, expect, it } from "vitest";

import {
  driverPageHeaders,
  quotationPageHeaders,
  SECURITY_POLICY,
  releaseProvenanceHeaders,
  sameOriginReferenceFrameHeaders,
  securityHeaders,
  type ResponseHeader,
} from "./securityHeaders";

const asMap = (isProduction: boolean): Map<string, string> =>
  headersOf(securityHeaders(isProduction));
const headersOf = (headers: readonly ResponseHeader[]) =>
  new Map(headers.map((h) => [h.key, h.value]));

describe("securityHeaders", () => {
  it("allows only same-origin framing of sandboxed reference assets", () => {
    const headers = new Map(
      sameOriginReferenceFrameHeaders(true).map((header) => [
        header.key,
        header.value,
      ]),
    );
    expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'self'",
    );
    expect(asMap(true).get("X-Frame-Options")).toBe("DENY");
  });
  it("stops the page being framed, by both the modern and the legacy header", () => {
    const headers = asMap(true);
    expect(headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("refuses MIME sniffing", () => {
    expect(asMap(true).get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("never sends a document path to a cross-origin referrer", () => {
    expect(asMap(true).get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it("tells nobody the address of the driver's page, and keeps it out of searches", () => {
    const driver = headersOf(driverPageHeaders("https://one.convex.cloud"));
    expect(driver.get("Referrer-Policy")).toBe("no-referrer");
    expect(driver.get("X-Robots-Tag")).toBe("noindex, nofollow, noarchive");
  });

  it("lets the driver's page talk to our server only, without camera or place", () => {
    const driver = headersOf(driverPageHeaders("https://one.convex.cloud"));
    const policy = driver.get("Content-Security-Policy") ?? "";
    expect(policy).toContain(
      "connect-src 'self' https://one.convex.cloud wss://one.convex.cloud;",
    );
    expect(policy).toContain("script-src 'self' ");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(driver.get("Permissions-Policy")).toContain("camera=(), ");
    expect(driver.get("Permissions-Policy")).not.toContain("self");
    // The local one, where a developer tries it.
    expect(
      headersOf(driverPageHeaders("http://127.0.0.1:3210")).get(
        "Content-Security-Policy",
      ),
    ).toContain(
      "connect-src 'self' http://127.0.0.1:3210 ws://127.0.0.1:3210;",
    );
  });

  it("lets the customer's quotation ask our server and load nothing else", () => {
    const of = (isProduction: boolean) =>
      headersOf(
        quotationPageHeaders(
          "https://one.convex.cloud",
          "https://one.convex.site",
          isProduction,
        ),
      );
    const page = of(true);
    expect(page.get("Referrer-Policy")).toBe("no-referrer");
    expect(page.get("X-Robots-Tag")).toBe("noindex, nofollow, noarchive");
    expect(page.get("Permissions-Policy")).not.toContain("self");
    expect(page.get("Content-Security-Policy")).toBe(
      [
        "default-src 'none'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self' https://one.convex.cloud https://one.convex.site",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; "),
    );
    expect(of(false).get("Content-Security-Policy")).toContain("'unsafe-eval'");
  });

  it("allows only the same-origin camera and location and denies unused browser features", () => {
    const policy = asMap(true).get("Permissions-Policy") ?? "";
    for (const feature of ["microphone", "payment", "usb", "display-capture"]) {
      expect(policy, feature).toContain(`${feature}=()`);
    }

    expect(policy).toContain("camera=(self)");
    expect(policy).toContain("geolocation=(self)");
    expect(policy).not.toMatch(/=\s*\*/);
  });

  it("sends HSTS only from a production build", () => {
    expect(asMap(true).get("Strict-Transport-Security")).toBe(
      SECURITY_POLICY.HSTS,
    );
    expect(asMap(false).has("Strict-Transport-Security")).toBe(false);
  });

  it("claims neither includeSubDomains nor preload", () => {
    const hsts = asMap(true).get("Strict-Transport-Security") ?? "";
    expect(hsts).not.toContain("includeSubDomains");
    expect(hsts).not.toContain("preload");
  });

  it("keeps the HSTS pin short enough to age out of a mistake", () => {
    const maxAge = Number(
      /max-age=(\d+)/.exec(SECURITY_POLICY.HSTS)?.[1] ?? "0",
    );
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(86_400);
  });

  it("enforces only directives that cannot break a page", () => {
    const enforced = SECURITY_POLICY.ENFORCED_CSP.split("; ").map(
      (d) => d.split(" ")[0],
    );
    expect(new Set(enforced)).toEqual(
      new Set(["frame-ancestors", "base-uri", "object-src", "form-action"]),
    );
  });

  it("keeps the unsafe directives in the reported policy only", () => {
    const headers = asMap(true);

    expect(headers.get("Content-Security-Policy")).not.toContain("unsafe-");
    expect(headers.get("Content-Security-Policy-Report-Only")).toContain(
      "'unsafe-inline'",
    );
  });

  it("reports against a policy that is strictly tighter than what it enforces", () => {
    for (const directive of SECURITY_POLICY.ENFORCED_CSP.split("; ")) {
      expect(SECURITY_POLICY.REPORTED_CSP).toContain(directive);
    }
    expect(SECURITY_POLICY.REPORTED_CSP).toContain("default-src 'self'");
  });

  it("allows R2 ticket photos in the reported img-src", () => {
    expect(SECURITY_POLICY.REPORTED_CSP).toContain(
      "img-src 'self' data: blob: https://*.r2.cloudflarestorage.com",
    );
  });

  it("allows the Convex transport in the reported connect-src", () => {
    expect(SECURITY_POLICY.REPORTED_CSP).toContain(
      "connect-src 'self' https: wss:",
    );
  });

  it("emits no duplicate header keys", () => {
    const keys = securityHeaders(true).map((h) => h.key);
    expect(keys).toHaveLength(new Set(keys).size);
  });
});

describe("releaseProvenanceHeaders", () => {
  it("publishes only a full commit SHA set by the gated release build", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(releaseProvenanceHeaders(sha)).toEqual([
      { key: "X-Release-Sha", value: sha },
    ]);
    for (const value of [undefined, "", "main", sha.slice(1), `${sha}\n`]) {
      expect(releaseProvenanceHeaders(value)).toEqual([]);
    }
  });
});
