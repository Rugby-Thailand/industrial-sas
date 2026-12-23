"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { RequirementLines } from "@/components/customers/RequirementLines";
import { useSiteText } from "@/components/customers/useSiteText";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { useQuery } from "@/lib/convex/react";
import { requirementLines } from "../../../../convex/model/customers/requirements";
import { Loading } from "../shared";

interface Job {
  readonly id: string;
  readonly factoryOrder: string;
}

/** Which job was asked about; it stays while the dialog closes or Forward opens it again. */
export function useCustomerJob() {
  const [job, setJob] = useState<Job | null>(null);
  const [open, setOpen] = useState(false);
  return {
    show: (next: Job) => {
      setJob(next);
      setOpen(true);
    },
    dialog: { job, open, onOpenChange: setOpen },
  };
}

/**
 * What the customer of one job asks for and where it goes, for anyone who may
 * open the job. Contacts and notes stay on the customer's own page.
 */
export function JobCustomerDialog({
  warehouseId,
  job,
  open,
  onOpenChange,
}: {
  readonly warehouseId: string;
  readonly job: Job | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("JobScan");
  const appT = useTranslations("App");
  const work = useTranslations("CustomerWork");
  const words = useSiteText();
  const outcome = useQuery(
    fgRefs.jobRequirements,
    open && job ? { warehouseId, jobScanIds: [job.id] } : "skip",
  );
  const customer = outcome?.ok ? outcome.value[0]?.customer : undefined;
  const lines = customer?.requirements
    ? requirementLines(customer.requirements)
    : [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" closeLabel={appT("close")}>
        <DialogHeader>
          <DialogTitle>{work("title")}</DialogTitle>
          <DialogDescription>
            {[customer?.name, job?.factoryOrder].filter(Boolean).join(" · ")}
          </DialogDescription>
        </DialogHeader>
        {outcome === undefined ? (
          <Loading label={t("shipment.loading")} />
        ) : !outcome.ok ? (
          <LedgerPanelStatus
            state={{ kind: "DENIED", requestId: outcome.requestId }}
          />
        ) : !customer ? (
          // The job was deleted or unlinked while its row was still listed.
          <p className="text-sm text-muted">{t("shipment.unlinked")}</p>
        ) : (
          <>
            {lines.length ? (
              <RequirementLines lines={lines} />
            ) : (
              <p className="text-sm text-muted">{t("shipment.noRules")}</p>
            )}
            {customer.sites.length ? (
              <div className="space-y-2 border-t border-border pt-3">
                <h3 className="text-sm font-medium">
                  {t("shipment.deliverTo")}
                </h3>
                <ul className="space-y-2 text-sm">
                  {customer.sites.map((site) => (
                    <li key={site.siteId}>
                      <p className="font-medium wrap-anywhere">
                        {site.name || t("shipment.unnamedSite")}
                      </p>
                      <p className="text-xs leading-5 whitespace-pre-line text-muted">
                        {[...words.facts(site), site.siteRules]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
