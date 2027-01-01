"use client";

import { useTranslations } from "next-intl";

import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Tag } from "@/components/ui/Tag";
import { canOpenTarget } from "@/lib/navigation";
import { palletJobPath } from "@/lib/storageMapPaths";
import { DeskBar, StepButton } from "../DeskBar";
import { Lead } from "../parts";
import { DepositPanel } from "./Deposit";
import { OrderHistory } from "./OrderHistory";
import { QuestionCard } from "./QuestionCard";
import type { OrderDesk } from "./useOrderDesk";

/** The jobs that were made of it, and what happened so far. */
export function FollowTab({
  desk,
  onChange,
  onClose,
}: {
  readonly desk: OrderDesk;
  readonly onChange: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("SalesOrders.follow");
  const { order } = desk;
  return (
    <>
      <div className="grid max-w-2xl gap-5">
        {desk.sends.length > 0 ? (
          <div className="grid gap-2">
            {desk.sends.map((question) => (
              <QuestionCard
                key={question.key}
                desk={desk}
                question={question}
              />
            ))}
          </div>
        ) : null}
        {order.deposit?.complete === false ? (
          <DepositPanel desk={desk} />
        ) : null}
        {order.status === "RUNNING" || order.status === "CLOSED" ? (
          <Jobs desk={desk} />
        ) : order.status === "DROPPED" ? null : (
          <EmptyState title={t("noJobs")} body={t("noJobsBody")} />
        )}
        <OrderHistory desk={desk} />
      </div>
      <FollowBar desk={desk} onChange={onChange} onClose={onClose} />
    </>
  );
}

/** What can still be done with the order as a whole. */
function FollowBar({
  desk,
  onChange,
  onClose,
}: {
  readonly desk: OrderDesk;
  readonly onChange: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("SalesOrders");
  const { order, may, hasChange } = desk;
  const record = may("deposit") && order.deposit?.complete === false;
  return (
    <DeskBar desk={desk}>
      {may("closeRest") ? (
        <StepButton desk={desk} name="closeRest" onClick={onClose}>
          {t("close.start")}
        </StepButton>
      ) : null}
      {may("change") ? (
        <StepButton desk={desk} name="change" onClick={onChange}>
          {t("change.start")}
        </StepButton>
      ) : null}
      {hasChange ? (
        <StepButton
          desk={desk}
          name="toChange"
          main={!record}
          onClick={() => desk.open("check")}
        >
          {t("change.toChange")}
        </StepButton>
      ) : null}
      {record ? (
        <StepButton
          desk={desk}
          name="record"
          main
          onClick={() => desk.setRecording(true)}
        >
          {t("deposit.record")}
        </StepButton>
      ) : null}
    </DeskBar>
  );
}

function Jobs({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.follow");
  const { order, format, item } = desk;
  const mayOpen = canOpenTarget(
    { key: "planner.palletJobs" },
    useGrantedPermissions(),
  );
  const { jobs, lines } = order;
  const without = lines.filter(
    ({ no }) => !jobs.some(({ line }) => line === no),
  );
  return (
    <section aria-label={t("jobs")} className="grid gap-1">
      <Lead>{t("jobs")}</Lead>
      <RowList flush>
        {jobs.map(
          ({
            jobId,
            warehouseId,
            number,
            line,
            pieces,
            perPallet,
            deliveryOn,
            status,
          }) => (
            <ListRow
              key={jobId}
              {...(mayOpen ? { href: palletJobPath(jobId, warehouseId) } : {})}
              title={item(line)}
              facts={
                <>
                  <span className="tabular-nums">{number}</span>
                  {" · "}
                  {t("pieces", {
                    pieces: `${pieces.toLocaleString("en-US")} ${lines.find(({ no }) => no === line)?.unit ?? ""}`,
                    perPallet: perPallet.toLocaleString("en-US"),
                  })}
                </>
              }
              status={
                status === "CLOSED" ? (
                  <Tag tone="success">{t("closed")}</Tag>
                ) : undefined
              }
              value={
                deliveryOn === null ? (
                  <span className="font-normal text-muted">{t("noDay")}</span>
                ) : (
                  format.weekday(deliveryOn)
                )
              }
            />
          ),
        )}
        {without.map(({ no }) => (
          <ListRow key={no} title={item(no)} facts={t("nothingToMake")} />
        ))}
      </RowList>
    </section>
  );
}
