type LineDomain = "customer-line" | "staff-line";
type SecretKind = "channel-secret" | "access-token";

const utf8 = new TextEncoder();
const ivLength = 12;

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const decoded = atob(value);
    if (btoa(decoded) !== value) return null;
    return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function encodeBase64(value: Uint8Array): string {
  return btoa(String.fromCharCode(...value));
}

export function lineCredential(value: string, kind: SecretKind): string | null {
  const maxLength = kind === "channel-secret" ? 128 : 2_048;
  if (value.length > maxLength) return null;
  const trimmed = value.trim();
  return /^[!-~]+$/.test(trimmed) ? trimmed : null;
}

async function importSecretsKey(value: string | undefined): Promise<CryptoKey> {
  const bytes = value?.length === 44 ? decodeBase64(value) : null;
  if (!bytes || bytes.length !== 32) {
    throw new Error("LINE secret storage is unavailable.");
  }
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

function cipherParameters(
  iv: Uint8Array<ArrayBuffer>,
  kind: SecretKind,
  domain: LineDomain,
) {
  return {
    name: "AES-GCM",
    iv,
    additionalData: utf8.encode(`${domain}:v1:${kind}`),
  };
}

export async function encryptLineCredential(
  credential: string,
  kind: SecretKind,
  envKey: string | undefined,
  domain: LineDomain = "customer-line",
): Promise<string> {
  const key = await importSecretsKey(envKey);
  const iv = crypto.getRandomValues(new Uint8Array(ivLength));
  const encrypted = await crypto.subtle.encrypt(
    cipherParameters(iv, kind, domain),
    key,
    utf8.encode(credential),
  );
  return `v1.${encodeBase64(iv)}.${encodeBase64(new Uint8Array(encrypted))}`;
}

export async function decryptLineCredential(
  ciphertext: string,
  kind: SecretKind,
  envKey: string | undefined,
  domain: LineDomain = "customer-line",
): Promise<string> {
  if (ciphertext.length > 4_096) {
    throw new Error("Invalid encrypted LINE credential.");
  }
  const [version, encodedIv, encodedSecret, extra] = ciphertext.split(".");
  const iv = encodedIv && decodeBase64(encodedIv);
  const encrypted = encodedSecret && decodeBase64(encodedSecret);
  if (
    version !== "v1" ||
    extra !== undefined ||
    !iv ||
    iv.length !== ivLength ||
    !encrypted ||
    encrypted.length <= 16
  ) {
    throw new Error("Invalid encrypted LINE credential.");
  }
  const key = await importSecretsKey(envKey);
  const decrypted = await crypto.subtle.decrypt(
    cipherParameters(iv, kind, domain),
    key,
    encrypted,
  );
  const value = new TextDecoder().decode(decrypted);
  if (lineCredential(value, kind) !== value) {
    throw new Error("Invalid LINE credential.");
  }
  return value;
}

export function lineSignature(
  header: string | null,
): Uint8Array<ArrayBuffer> | null {
  const bytes = header?.length === 44 ? decodeBase64(header) : null;
  return bytes?.length === 32 ? bytes : null;
}

export async function verifyLineSignature(
  body: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
  channelSecret: string,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    utf8.encode(channelSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, signature, body);
}

/**
 * The code behind the button of a message. Every try of one message has the
 * same one, as LINE shows the try that came first; nobody without the key can
 * work it out, and it says nothing.
 */
export async function buttonCode(
  messageId: string,
  envKey: string | undefined,
): Promise<string> {
  const bytes = envKey?.length === 44 ? decodeBase64(envKey) : null;
  if (!bytes) throw new Error("LINE secret storage is unavailable.");
  const key = await crypto.subtle.importKey(
    "raw",
    bytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const code = await crypto.subtle.sign(
    "HMAC",
    key,
    utf8.encode(`customer-line:v1:button:${messageId}`),
  );
  return encodeBase64(new Uint8Array(code));
}

/** The access token of a connection, or null when it cannot be opened. */
export const openToken = (sealed: string): Promise<string | null> =>
  decryptLineCredential(
    sealed,
    "access-token",
    process.env.LINE_SECRETS_KEY,
  ).catch(() => null);
