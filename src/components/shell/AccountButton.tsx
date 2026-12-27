"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import { CircleUserRound, LogOut, MessageCircle, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import { usePrepareClerkUi } from "@/components/providers/IdentityProvider";
import { KeptScansQuestion } from "@/components/shell/KeptScansQuestion";
import { SidebarNavigationLink } from "@/components/shell/SidebarNavigationLink";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { SidebarFooter } from "@/components/ui/sidebar";
import { useMyLine } from "@/hooks/useMyLine";
import { useRouter } from "@/i18n/navigation";
import { clearActorDrafts } from "@/lib/browser/actorDrafts";
import { countScansOf } from "@/lib/browser/scanOutbox";
import { resolveClerkPublishableKey } from "@/lib/clerkConfiguration";
import { ROUTES } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import { cn } from "@/lib/utils";

/**
 * The sidebar footer: one row with the name of the person signed in that
 * opens their account menu. The organization belongs to the header, so it is
 * not repeated here. Nothing renders without a configured identity provider.
 *
 * `onNavigate` is the mobile drawer's own route handoff, so a link chosen here
 * consumes the drawer's history entry too.
 */
type AccountProps = {
  readonly afterDrawerClose?: ((action: () => void) => void) | undefined;
  readonly collapsed: boolean;
  readonly onNavigate?: ((href: string) => void) | undefined;
};
export function SidebarAccount(props: AccountProps) {
  const { collapsed } = props;
  const environment = useAppEnvironment();
  const publishableKey = resolveClerkPublishableKey(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
  );
  if (!environment.identityConfigured || !publishableKey) return null;
  return (
    <SidebarFooter
      className={cn(
        "mx-4 border-t border-sidebar-border px-0 py-2",
        collapsed && "mx-2 p-0 py-2",
      )}
    >
      <AccountMenu {...props} />
    </SidebarFooter>
  );
}

type ClerkUser = ReturnType<typeof useUser>["user"];

/** Prepare profile translations on intent. My LINE and sign-out use app labels. */
function AccountMenu({
  collapsed,
  onNavigate,
  afterDrawerClose,
}: AccountProps) {
  const { isLoaded, user } = useUser();
  const clerk = useClerk();
  const t = useTranslations("Navigation");
  const router = useRouter();
  const prepareClerkUi = usePrepareClerkUi();
  // My LINE joins the account menu only with Staff LINE and a chat topic.
  const myLine = useMyLine();
  const [open, setOpen] = useState(false);
  const completion = useRef<DialogCompletionHandle>(null);
  const signOut = () =>
    leaveAccount(() =>
      guardedNavigate(() => {
        // This person's unsaved drafts must not stay on the device.
        void clearActorDrafts(user?.id).then(() => clerk.signOut());
      }),
    );
  /** Signing out would throw away scans that the server does not have yet. */
  const [asking, setAsking] = useState(false);
  const email = user?.primaryEmailAddress?.emailAddress || undefined;
  const name = user?.fullName?.trim() || email;

  // The menu consumes its own history entry before the chosen action runs,
  // so Back never reopens it over the next screen.
  const leave = (action: () => void) =>
    completion.current?.complete(() => {
      setOpen(false);
      action();
    });
  const leaveAccount = (action: () => void) =>
    leave(() => {
      if (afterDrawerClose) afterDrawerClose(action);
      else action();
    });
  const navigate = (href: string) =>
    leave(() => {
      if (onNavigate) {
        onNavigate(href);
        return;
      }
      const origin = window.location.pathname;
      const isValid = () => window.location.pathname === origin;
      guardedNavigate(() => router.push(href), { isValid });
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) prepareClerkUi();
        setAsking(false);
        setOpen(next);
      }}
      completionRef={completion}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={
            name === undefined
              ? t("openAccountMenu")
              : `${t("openAccountMenu")} ${name}`
          }
          onPointerEnter={prepareClerkUi}
          onFocus={prepareClerkUi}
          className={cn(
            "flex min-h-touch w-full items-center gap-3 rounded-lg px-3 text-left text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            collapsed && "mx-auto size-12 justify-center px-0",
          )}
          data-testid="sidebar-account"
        >
          <AccountAvatar user={user} className="size-8" />
          {name !== undefined ? (
            <span
              className={
                collapsed ? "sr-only" : "min-w-0 truncate text-sm font-medium"
              }
              title={name}
              data-testid="sidebar-account-name"
            >
              {name}
            </span>
          ) : isLoaded || collapsed ? null : (
            <Skeleton
              aria-hidden="true"
              // The default skeleton fill matches the sidebar surface.
              className="h-4 w-32 bg-sidebar-border"
              data-testid="sidebar-account-loading"
            />
          )}
        </button>
      </DialogTrigger>
      <DialogContent
        size="sm"
        closeLabel={t("closeAccountMenu")}
        {...(email === undefined || email === name
          ? { "aria-describedby": undefined }
          : {})}
      >
        <DialogHeader className="flex-row items-center gap-3">
          <AccountAvatar user={user} className="size-10" />
          <div className="min-w-0">
            <DialogTitle className="truncate">
              {name ?? t("accountMenu")}
            </DialogTitle>
            {email !== undefined && email !== name ? (
              <DialogDescription className="truncate">
                {email}
              </DialogDescription>
            ) : null}
          </div>
        </DialogHeader>
        {asking ? (
          <KeptScansQuestion
            userId={user?.id}
            onSignOut={signOut}
            onStay={() => setAsking(false)}
          />
        ) : (
          <div className="grid gap-2">
            <Button
              type="button"
              variant="outline"
              className="justify-start"
              onClick={() => leaveAccount(() => clerk.openUserProfile())}
            >
              <Settings aria-hidden="true" />
              {t("manageAccount")}
            </Button>
            {myLine ? (
              <Button asChild variant="outline" className="justify-start">
                <SidebarNavigationLink
                  href={ROUTES.myLine}
                  navigate={() => navigate(ROUTES.myLine)}
                >
                  <MessageCircle aria-hidden="true" />
                  {t("myLine")}
                </SidebarNavigationLink>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="justify-start"
              onClick={() => {
                if (countScansOf(user?.id) > 0) setAsking(true);
                else signOut();
              }}
            >
              <LogOut aria-hidden="true" />
              {t("signOut")}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The person's own photo when they uploaded one; otherwise a plain account
 * icon, so most starts fetch no avatar image at all.
 */
function AccountAvatar({
  user,
  className,
}: {
  readonly user: ClerkUser;
  readonly className: string;
}) {
  if (user?.hasImage)
    return (
      // oxlint-disable-next-line nextjs/no-img-element -- Clerk serves and sizes the account photo.
      <img
        src={user.imageUrl}
        alt=""
        aria-hidden="true"
        className={cn("shrink-0 rounded-full object-cover", className)}
        data-testid="account-photo"
      />
    );
  return (
    <CircleUserRound
      aria-hidden="true"
      strokeWidth={1.5}
      className={cn("shrink-0", className)}
    />
  );
}
