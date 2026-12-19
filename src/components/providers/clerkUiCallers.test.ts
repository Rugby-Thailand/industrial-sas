import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

/**
 * Clerk's translations load only when a screen asks for them (see
 * IdentityProvider). A screen that shows Clerk's own UI without asking would
 * open it in English on a Thai page, so every such caller must ask.
 */
const CLERK_UI_IMPORT =
  /import\s*\{[^}]*\b(SignIn|SignUp|UserButton|UserProfile|OrganizationList|OrganizationSwitcher|OrganizationProfile|CreateOrganization|Waitlist|PricingTable|APIKeys|GoogleOneTap|TaskChooseOrganization|TaskResetPassword|TaskSetupMFA|useReverification)\b[^}]*\}\s*from\s*"@clerk\/nextjs"/;
const CLERK_UI_OPEN =
  /\.(openUserProfile|openSignIn|openSignUp|openOrganizationProfile|openCreateOrganization|openUserVerification)\(/;
const ASKS = /\b(ClerkUiNeeded|usePrepareClerkUi)\b/;

const root = process.cwd();

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

it("every screen that shows Clerk's UI prepares it", () => {
  const callers = sources(join(root, "src")).filter((file) => {
    const text = readFileSync(file, "utf8");
    return CLERK_UI_IMPORT.test(text) || CLERK_UI_OPEN.test(text);
  });

  expect(callers.length).toBeGreaterThan(0);
  const silent = callers
    .filter((file) => !ASKS.test(readFileSync(file, "utf8")))
    .map((file) => relative(root, file));
  expect(silent).toEqual([]);
});
