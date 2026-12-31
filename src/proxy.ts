import { clerkMiddleware } from "@clerk/nextjs/server";
import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextFetchEvent, NextRequest } from "next/server";

import { routing } from "./i18n/routing";
import { isClerkConfigured } from "./lib/clerkConfiguration";
import { RETURN_PATH_HEADER } from "./lib/auth/returnPath";
import { ROUTES } from "./lib/navigation";

const localeMiddleware = createMiddleware(routing);
const clerkConfigured = isClerkConfigured(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
  process.env.CLERK_SECRET_KEY,
);

const clerkProxy = clerkConfigured
  ? clerkMiddleware(async (auth, request) =>
      routeRequest(request, (await auth()).userId !== null),
    )
  : undefined;

/** The locale whose root this request opens: `/th`, or `/` once next-intl has
 * detected the locale and redirected there. */
function landingLocale(request: NextRequest, response: Response) {
  const { pathname } = request.nextUrl;
  const location = response.headers.get("location");
  const segment =
    pathname === "/" && location !== null
      ? new URL(location, request.url).pathname.slice(1)
      : pathname.slice(1);
  return routing.locales.find((locale) => locale === segment);
}

function routeRequest(request: NextRequest, signedIn: boolean) {
  const { pathname } = request.nextUrl;
  if (
    pathname.startsWith("/api/") ||
    pathname === "/api" ||
    pathname.startsWith("/trpc/") ||
    pathname === "/trpc" ||
    pathname.startsWith("/__clerk/")
  ) {
    return NextResponse.next();
  }
  const requestHeaders = new Headers(request.headers);
  // Overwrite incoming values: the destination comes from this request's URL.
  requestHeaders.set(
    RETURN_PATH_HEADER,
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  const response = localeMiddleware(
    new NextRequest(request, { headers: requestHeaders }),
  );
  // A locale root only redirects onwards, so send it to Home or sign-in here
  // instead of rendering `[locale]/page.tsx` for one more hop.
  const locale = landingLocale(request, response);
  if (locale === undefined) return response;
  const landing = NextResponse.redirect(
    new URL(
      `/${locale}${signedIn ? ROUTES.dashboard : ROUTES.signIn}`,
      request.url,
    ),
  );
  for (const cookie of response.cookies.getAll()) landing.cookies.set(cookie);
  return landing;
}

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  return clerkProxy === undefined
    ? routeRequest(request, false)
    : clerkProxy(request, event);
}

export const config = {
  matcher: [
    // The Speed Insights relay needs no session, so its beacons skip Clerk. The
    // driver's page and the customer's quotation have no session either, and
    // their language in a place of its own.
    "/((?!_next|_vercel|api/observability/|driver/(?:th|en)/?$|quotation(?:/en)?/?$|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|lottie|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|wasm)).*)",
    "/(api(?!/observability/)|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
