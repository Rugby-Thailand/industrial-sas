"use client";

import { OrganizationList } from "@clerk/nextjs";
import { useContinuationFragment } from "./useContinuationFragment";

export function OrganizationChooser({
  destination,
  locale,
}: {
  readonly destination: string;
  readonly locale: string;
}) {
  const continuation =
    useContinuationFragment(destination, locale, "organization") ?? destination;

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
