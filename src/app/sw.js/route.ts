/**
 * The app registers no service worker. Browsers that kept a registration from
 * an earlier app on this origin, and scanners, still ask for `/sw.js`; without
 * this route that request renders the `[locale]` not-found page. The 404 is
 * prerendered at build time, so the CDN answers it without a function call.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(null, { status: 404 });
}
