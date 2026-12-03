import { notFound } from "next/navigation";

import { HrDayScreen } from "@/features/hr/DayScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; date: string }>;
}) {
  const { locale, date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  return (
    <RouteMessages hrWorkflow="day" locale={locale}>
      <HrDayScreen businessDate={date} />
    </RouteMessages>
  );
}
