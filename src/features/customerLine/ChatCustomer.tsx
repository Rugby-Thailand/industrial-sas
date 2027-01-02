"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { TextLink } from "@/components/ui/TextLink";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { typedClientRef } from "@/lib/convex/clientRef";
import { useQuery_experimental } from "@/lib/convex/react";
import { customerWorkspacePath } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import { useTimes, useTimezone } from "./chatWords";
import { hasFailed, valueOf, type Chat } from "./lineApi";

const refs = {
  work: typedClientRef(api.customers.due.getCustomerWork),
  activity: typedClientRef(api.customers.activity.getCustomerActivity),
  problems: typedClientRef(api.customers.problems.listOfCustomer),
};
/** As many lines as help to answer; the customer's page has the rest. */
const SHOWN = 3;

/**
 * What one needs to answer this customer: what left last, what is still to
 * come, and what went wrong. A part that the reader may not see is not there.
 */
export function ChatCustomer({
  customer,
}: {
  readonly customer: NonNullable<Chat["customer"]>;
}) {
  const t = useTranslations("CustomerLine.beside");
  const { customerId, name } = customer;
  return (
    <div className="grid gap-4 text-sm">
      <div>
        <h3 className="font-semibold wrap-anywhere">{name}</h3>
        <TextLink href={customerWorkspacePath(customerId)}>
          {t("openCustomer")}
        </TextLink>
      </div>
      <LastDelivery customerId={customerId} />
      <OpenJobs customerId={customerId} />
      <Problems customerId={customerId} />
    </div>
  );
}

function Part({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="grid gap-1">
      <h4 className="text-xs font-semibold text-muted">{title}</h4>
      {children}
    </section>
  );
}
const Waiting = () => <Skeleton aria-hidden="true" className="h-5 w-32" />;

function LastDelivery({ customerId }: { readonly customerId: string }) {
  const t = useTranslations("CustomerLine.beside");
  const times = useTimes();
  const work = useWork(customerId);
  const answer = useQuery_experimental({
    query: refs.activity,
    args: { customerId },
  });
  // Without a warehouse the activity has no deliveries, and that is no “none”.
  if (work.value === null || work.failed || hasFailed(answer)) return null;
  const events = valueOf(answer);
  const left = events?.find((event) => event.kind === "SHIPPED");
  return (
    <Part title={t("lastDelivery")}>
      {events === undefined || events === null || work.value === undefined ? (
        <Waiting />
      ) : left?.kind === "SHIPPED" ? (
        <p>
          <span className="block wrap-anywhere">
            {left.factoryOrders.slice(0, SHOWN).join(", ")}
            {left.jobs > SHOWN ? (
              <> {t("more", { number: left.jobs - SHOWN })}</>
            ) : null}
          </span>
          <span className="text-muted">{times.full(left.at)}</span>
        </p>
      ) : (
        <p className="text-muted">{t("none")}</p>
      )}
    </Part>
  );
}

/** Null: the reader has no warehouse. */
function useWork(customerId: string) {
  const today = useBusinessDate(useTimezone());
  const answer = useQuery_experimental({
    query: refs.work,
    args: { customerId, today },
  });
  return { value: valueOf(answer), failed: hasFailed(answer) };
}

function OpenJobs({ customerId }: { readonly customerId: string }) {
  const t = useTranslations("CustomerLine.beside");
  const times = useTimes();
  const { value: work, failed } = useWork(customerId);
  if (failed || work === null || work?.stock === null) return null;
  const jobs = work?.stock?.palletJobs;
  const more = jobs ? jobs.count - SHOWN : 0;
  return (
    <Part title={t("jobs")}>
      {jobs === undefined ? (
        <Waiting />
      ) : jobs.count === 0 ? (
        <p className="text-muted">{t("none")}</p>
      ) : (
        <ul className="grid gap-1.5">
          {jobs.first.slice(0, SHOWN).map((job) => (
            <li key={job.jobId}>
              <span className="wrap-anywhere">{job.number}</span>
              <span className="block text-muted">
                {t("leaves", { day: times.day(job.deliveryOn) })}
                {job.pallets.left > 0 ? (
                  <>
                    {" · "}
                    {t("pallets", {
                      left: job.pallets.left,
                      all: job.pallets.all,
                    })}
                  </>
                ) : null}
              </span>
            </li>
          ))}
          {more > 0 ? (
            <li>
              <TextLink
                href={customerWorkspacePath(customerId, { section: "jobs" })}
              >
                {t("more", { number: more })}
              </TextLink>
            </li>
          ) : null}
        </ul>
      )}
    </Part>
  );
}

function Problems({ customerId }: { readonly customerId: string }) {
  const t = useTranslations("CustomerLine.beside");
  const answer = useQuery_experimental({
    query: refs.problems,
    args: { customerId },
  });
  if (hasFailed(answer)) return null;
  const problems = valueOf(answer);
  const open = problems?.open;
  const number = open?.length ?? 0;
  return (
    <Part title={t("problems")}>
      {open === undefined ? (
        <Waiting />
      ) : open.length === 0 ? (
        <p className="text-muted">{t("none")}</p>
      ) : (
        <>
          <p className="font-medium text-warning">
            {problems?.openMore
              ? t("moreOpenProblems", { number })
              : t("openProblems", { count: number })}
          </p>
          <p className="line-clamp-2 wrap-anywhere text-muted">
            {open[0]!.words}
          </p>
        </>
      )}
    </Part>
  );
}
