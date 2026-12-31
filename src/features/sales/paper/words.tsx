import type { ReactNode } from "react";

/** "2027-01-31" as 31/01/2570, the way papers here have it. */
export const thaiDay = (day: string | undefined) => {
  if (day === undefined) return "";
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${Number(year) + 543}`;
};
export const englishDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

/** Thai first, with the English after it. */
export function Two({ th, en }: { readonly th: string; readonly en: string }) {
  return (
    <>
      {th} / <span lang="en">{en}</span>
    </>
  );
}

/** One fact about the paper, at its right. */
export function Fact({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div>
      <span>{label}</span>
      <b>{children}</b>
    </div>
  );
}
