"use client";

import { OrganizationList } from "@clerk/nextjs";
import { useSyncExternalStore } from "react";

import { plannerReturnPath } from "@/lib/auth/returnPath";

function subscribeToFragment(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

export function OrganizationChooser({
  destination,
  locale,
}: {
  readonly destination: string;
  readonly locale: string;
}) {
  // A fragment stays in the browser when the server renders this gate.
  // Reattach it only when the open page is the validated continuation.
  const fragment = useSyncExternalStore(
    subscribeToFragment,
    () => {
      const { pathname, search, hash } = window.location;
      return `${pathname}${search}` === destination ? hash : "";
    },
    () => "",
  );
  const continuation =
    plannerReturnPath(`${destination}${fragment}`, locale) ?? destination;

  return (
    <OrganizationList
      hidePersonal
      afterSelectOrganizationUrl={continuation}
      afterCreateOrganizationUrl={continuation}
      appearance={{
        elements: {
          rootBox: { width: "100%" },
          cardBox: { width: "100%", boxShadow: "none" },
          card: { width: "100%", boxShadow: "none" },
          header: "hidden",
        },
      }}
    />
  );
}
