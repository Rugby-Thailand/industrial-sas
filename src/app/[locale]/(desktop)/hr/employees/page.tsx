import { redirect } from "next/navigation";

import { HrEmployeesScreen } from "@/features/hr/EmployeesScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
import { movedEmployeeLink } from "@/lib/navigation";
import { withQuery, type SearchParams } from "@/lib/withQuery";

/** The list of people. A link that opened one of them here opens their page. */
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams: Promise<SearchParams>;
}) {
  const moved = movedEmployeeLink(
    new URL(withQuery("https://app.invalid/", await searchParams)).searchParams,
  );
  if (moved !== null) redirect(`/${(await params).locale}${moved}`);
  return (
    <RouteMessages hrWorkflow="employees" params={params}>
      <HrEmployeesScreen />
    </RouteMessages>
  );
}
