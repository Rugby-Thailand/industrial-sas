/**
 * The address of the web app, for links that leave it, or null: https only, no
 * path, query or hash. The staff LINE bot had it first, hence its name.
 */
export function appOrigin(
  value = process.env.STAFF_LINE_APP_ORIGIN,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && url.hostname === "localhost";
    if ((url.protocol !== "https:" && !local) || url.username || url.password)
      return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}
