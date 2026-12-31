import { expect, test } from "../support/fixtures";

/** Response headers from the production server (next.config.ts headers()). */
test.describe("security headers", () => {
  test("document responses carry the enforced and reported policies", async ({
    request,
  }) => {
    const response = await request.get("/th/sign-in");
    expect(response.status()).toBe(200);
    const headers = response.headers();

    expect(headers["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    expect(headers["content-security-policy"]).not.toContain("script-src");
    expect(headers["content-security-policy-report-only"]).toContain(
      "default-src 'self'",
    );
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    // The destination scanner needs same-origin camera access only.
    expect(headers["permissions-policy"]).toContain("camera=(self)");
    expect(headers["permissions-policy"]).toContain("microphone=()");
    expect(headers["strict-transport-security"]).toBe("max-age=86400");
    expect(headers["x-powered-by"]).toBeUndefined();
  });

  test("the driver's page needs no session, and its address stays here", async ({
    request,
  }) => {
    for (const locale of ["th", "en"]) {
      const response = await request.get(`/driver/${locale}`, {
        maxRedirects: 0,
      });
      expect(response.status()).toBe(200);
      const headers = response.headers();
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["set-cookie"]).toBeUndefined();
    }
  });

  test("the customer's quotation needs no session and holds nothing of ours", async ({
    page,
    request,
  }) => {
    for (const path of ["/quotation", "/quotation/en"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status()).toBe(200);
      const headers = response.headers();
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["content-security-policy"]).toContain(
        "default-src 'none'; script-src 'self' 'unsafe-inline';",
      );
      expect(headers["set-cookie"]).toBeUndefined();
    }

    // Everything the built page loads, read as a customer could read it.
    const loaded: Promise<readonly [string, string]>[] = [];
    page.on("response", (response) => {
      if (/document|script|fetch/.test(response.request().resourceType()))
        loaded.push(
          response.text().then((text) => [response.url(), text] as const),
        );
    });
    const refused: string[] = [];
    page.on("console", (message) => {
      if (/Content.Security.Policy(?!.*report-only)/i.test(message.text()))
        refused.push(message.text());
    });
    const code = "A".repeat(43);
    await page.goto(`/quotation/en#${code}`, { waitUntil: "networkidle" });
    expect(page.url()).not.toContain(code);
    await expect(page.getByRole("status")).toContainText(
      /This link does not work any more|No answer came/,
    );
    const files = await Promise.all(loaded);
    expect(files.length).toBeGreaterThan(3);
    const inside =
      /clerk|__SENTRY|sentry-trace|sentry\.io|costSatang|eachE4|marginBps|profit|lowPrice|TO_APPROVE|COSTING|sales\.quotation|ต้นทุน|กำไร/i;
    expect(
      files.flatMap(([url, text]) => {
        const found = inside.exec(text);
        return found
          ? [`${url}: ${text.slice(found.index - 40, found.index + 60)}`]
          : [];
      }),
    ).toEqual([]);
    expect(refused).toEqual([]);
  });

  test("redirects carry the same policy", async ({ request }) => {
    const response = await request.get("/th/finished-goods", {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(307);
    expect(response.headers()["x-frame-options"]).toBe("DENY");
  });

  test("only the reference plans may be framed, and only by this origin", async ({
    request,
  }) => {
    const response = await request.get("/f1-f2-reference/f1-2d.html");
    expect(response.status()).toBe(200);
    expect(response.headers()["x-frame-options"]).toBe("SAMEORIGIN");
    expect(response.headers()["content-security-policy"]).toContain(
      "frame-ancestors 'self'",
    );
  });

  test("static assets keep the baseline policy", async ({ request }) => {
    const response = await request.get("/manifest.webmanifest");
    expect(response.status()).toBe(200);
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  });

  test("an unreleased build publishes no release SHA", async ({ request }) => {
    const response = await request.get("/th/sign-in");
    expect(response.headers()["x-release-sha"]).toBeUndefined();
  });
});
