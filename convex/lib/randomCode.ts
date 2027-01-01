/**
 * So many random bytes in base64url, for a code that opens something. Only an
 * action may call it: the random numbers of a mutation come from a seed.
 */
export const randomCode = (bytes: number) =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
