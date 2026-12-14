import { isPublishableKey } from "@clerk/shared/keys";

const CLERK_PUBLISHABLE_PREFIXES = ["pk_live_", "pk_test_"] as const;
const BASE64_PATTERN = /^[A-Za-z0-9+/=_-]+$/;
const SAFE_HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function resolveClerkPublishableKey(
  value: string | undefined,
): string | undefined {
  const key = value?.trim();
  return key !== undefined && isPublishableKey(key) ? key : undefined;
}

export function isClerkConfigured(
  publishableKey: string | undefined,
  secretKey: string | undefined,
): boolean {
  return (
    resolveClerkPublishableKey(publishableKey) !== undefined &&
    Boolean(secretKey?.trim())
  );
}

export function resolveHttpOrigin(
  value: string | undefined,
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      parsed.hostname.length === 0 ||
      parsed.username.length > 0 ||
      parsed.password.length > 0 ||
      parsed.origin === "null"
    )
      return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function decodeBase64(encoded: string): string | undefined {
  if (!encoded || !BASE64_PATTERN.test(encoded)) return undefined;
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const remainder = normalized.length % 4;
  if (remainder === 1) return undefined;
  const padded =
    remainder === 0 ? normalized : normalized + "=".repeat(4 - remainder);
  try {
    return atob(padded);
  } catch {
    return undefined;
  }
}

export function resolveClerkFrontendApiOrigin(
  publishableKey: string | undefined,
  proxyUrl?: string | undefined,
): string | undefined {
  const trimmedProxy = proxyUrl?.trim();
  if (trimmedProxy) {
    // A relative proxy path stays same-origin and needs no cross-origin hint.
    if (trimmedProxy.startsWith("/")) return undefined;
    return resolveHttpOrigin(trimmedProxy);
  }

  const key = publishableKey?.trim();
  if (!key) return undefined;
  const prefix = CLERK_PUBLISHABLE_PREFIXES.find((candidate) =>
    key.startsWith(candidate),
  );
  if (!prefix) return undefined;

  const decoded = decodeBase64(key.slice(prefix.length));
  if (!decoded || !decoded.endsWith("$")) return undefined;

  const domain = decoded.slice(0, -1);
  if (
    domain.includes("$") ||
    domain.length > 253 ||
    !SAFE_HOSTNAME_PATTERN.test(domain)
  )
    return undefined;

  try {
    const parsed = new URL(`https://${domain}`);
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== domain.toLowerCase() ||
      parsed.port !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      parsed.username !== "" ||
      parsed.password !== ""
    )
      return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}
