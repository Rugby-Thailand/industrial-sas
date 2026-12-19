import { auth } from "@clerk/nextjs/server";
import { fetchQuery } from "convex/nextjs";
import { setRequestLocale } from "next-intl/server";

import { DashboardScreen } from "@/features/dashboard/DashboardScreen";
import type { QuickMenuSnapshot } from "@/features/dashboard/DashboardLiveContent";
import { clerkIdentityConfigured } from "@/lib/auth/appAccess";
import { api } from "../../../../../convex/_generated/api";
import {
  quickMenuReadArgs,
  sameClerkScope,
} from "../../../../../convex/model/home/quickMenu";

const PRELOAD_TIMEOUT_MS = 1_200;

/**
 * The member's quick menus read during SSR so Home paints its tiles at once.
 * Any missing token, refusal, error or slow backend gives `undefined` within
 * the timeout, and the live subscription loads them as before.
 */
async function preloadQuickMenu(): Promise<QuickMenuSnapshot | undefined> {
  if (!process.env.NEXT_PUBLIC_CONVEX_URL || !clerkIdentityConfigured())
    return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const session = await auth();
    const { userId, orgId } = session;
    if (!userId || !orgId) return undefined;
    const expectedClerkScope = { clerkUserId: userId, clerkOrgId: orgId };
    const read = async () => {
      const token = await session.getToken(
        session.sessionClaims?.aud === "convex" ? {} : { template: "convex" },
      );
      if (!token) return undefined;
      const result = await fetchQuery(
        api.workspace.quickMenus.current,
        quickMenuReadArgs(expectedClerkScope),
        { token },
      );
      return result.ok &&
        sameClerkScope(result.value.clerkScope, expectedClerkScope)
        ? result.value
        : undefined;
    };
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(resolve, PRELOAD_TIMEOUT_MS, undefined);
    });
    return await Promise.race([read().catch(() => undefined), timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DashboardScreen initialQuickMenu={await preloadQuickMenu()} />;
}
