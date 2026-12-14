import { describe, expect, it } from "vitest";
import {
  resolveClerkFrontendApiOrigin,
  resolveHttpOrigin,
} from "./clerkConfiguration";

const encodeKey = (prefix: "pk_test_" | "pk_live_", payload: string) =>
  `${prefix}${btoa(payload).replace(/=+$/, "")}`;

describe("resolveHttpOrigin", () => {
  it("extracts origins from valid http and https URLs", () => {
    expect(
      resolveHttpOrigin("https://happy-cat-123.convex.cloud/api/query?x=1"),
    ).toBe("https://happy-cat-123.convex.cloud");
    expect(resolveHttpOrigin("  http://127.0.0.1:3210/  ")).toBe(
      "http://127.0.0.1:3210",
    );
  });

  it("rejects missing, non-http, credentialed, or malformed URLs", () => {
    expect(resolveHttpOrigin(undefined)).toBeUndefined();
    expect(resolveHttpOrigin("   ")).toBeUndefined();
    expect(
      resolveHttpOrigin("wss://happy-cat-123.convex.cloud"),
    ).toBeUndefined();
    expect(resolveHttpOrigin("javascript:alert(1)")).toBeUndefined();
    expect(
      resolveHttpOrigin("https://user:pass@happy-cat-123.convex.cloud"),
    ).toBeUndefined();
    expect(resolveHttpOrigin("not a valid url")).toBeUndefined();
  });
});

describe("resolveClerkFrontendApiOrigin", () => {
  it("decodes https origins from valid pk_test_ and pk_live_ publishable keys", () => {
    expect(
      resolveClerkFrontendApiOrigin(
        encodeKey("pk_test_", "closing-panda-42.clerk.accounts.dev$"),
      ),
    ).toBe("https://closing-panda-42.clerk.accounts.dev");
    expect(
      resolveClerkFrontendApiOrigin(
        encodeKey("pk_live_", "clerk.yongkit.example.com$"),
      ),
    ).toBe("https://clerk.yongkit.example.com");
  });

  it("prefers a valid absolute proxyUrl over the publishable key", () => {
    expect(
      resolveClerkFrontendApiOrigin(
        encodeKey("pk_live_", "clerk.yongkit.example.com$"),
        "https://auth.yongkit.example.com/__clerk",
      ),
    ).toBe("https://auth.yongkit.example.com");
  });

  it("returns undefined for same-origin relative or invalid proxyUrl values", () => {
    const key = encodeKey("pk_live_", "clerk.yongkit.example.com$");
    expect(resolveClerkFrontendApiOrigin(key, "/__clerk")).toBeUndefined();
    expect(
      resolveClerkFrontendApiOrigin(key, "javascript:alert(1)"),
    ).toBeUndefined();
  });

  it("returns undefined safely for missing or malformed publishable keys", () => {
    expect(resolveClerkFrontendApiOrigin(undefined)).toBeUndefined();
    expect(resolveClerkFrontendApiOrigin("")).toBeUndefined();
    expect(resolveClerkFrontendApiOrigin("sk_live_abc")).toBeUndefined();
    expect(resolveClerkFrontendApiOrigin("pk_test_!!!")).toBeUndefined();
    expect(
      resolveClerkFrontendApiOrigin(
        encodeKey("pk_test_", "closing-panda-42.clerk.accounts.dev"),
      ),
    ).toBeUndefined();
    expect(
      resolveClerkFrontendApiOrigin(
        encodeKey("pk_test_", "closing-panda-42.clerk.accounts.dev$$"),
      ),
    ).toBeUndefined();
    expect(
      resolveClerkFrontendApiOrigin(
        encodeKey("pk_test_", "evil.example.com/path$"),
      ),
    ).toBeUndefined();
    expect(
      resolveClerkFrontendApiOrigin(encodeKey("pk_test_", "localhost$")),
    ).toBeUndefined();
    expect(
      resolveClerkFrontendApiOrigin(
        encodeKey("pk_test_", "https://evil.example.com$"),
      ),
    ).toBeUndefined();
  });
});
