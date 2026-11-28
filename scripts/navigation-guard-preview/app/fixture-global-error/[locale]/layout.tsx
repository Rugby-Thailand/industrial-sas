import { cookies } from "next/headers";
import type { ReactNode } from "react";

export default async function ErrorFixtureLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ locale: string }>;
}) {
  if ((await cookies()).has("navigation-fixture-crash-root"))
    throw new Error("Synthetic root layout failure");
  const { locale } = await params;
  return (
    <html lang={locale}>
      <body>{children}</body>
    </html>
  );
}
