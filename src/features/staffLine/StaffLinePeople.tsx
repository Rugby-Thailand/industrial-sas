"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { Unlink } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useCursorStack } from "@/hooks/useCursorStack";
import { staffLineRefs, type LinkedPerson } from "@/lib/convex/staffLineApi";

import { adminErrorKey, valueOf } from "./staffLineShared";

export function StaffLinePeople({
  canManage,
}: {
  readonly canManage: boolean;
}) {
  const t = useTranslations("StaffLine.people");
  const common = useTranslations("StaffLine");
  const format = useFormatter();
  const pages = useCursorStack();
  const outcome = useQuery(
    staffLineRefs.linkedPeople,
    pages.cursor ? { cursor: pages.cursor } : {},
  );
  const unlink = useMutation(staffLineRefs.unlinkMember);
  const operation = useAsyncOperation({
    scope: "staff-line-unlink-member",
    describeError: (code) => common(`errors.${adminErrorKey(code)}`),
    navigation: "write",
  });
  const [target, setTarget] = useState<LinkedPerson | null>(null);
  const [open, setOpen] = useState(false);
  const page = outcome?.ok ? outcome.value : null;
  const nameOf = (person: LinkedPerson) =>
    person.displayName || t("unknownName");

  return (
    <section className="space-y-3" aria-label={t("title")}>
      {outcome === undefined ? (
        <LedgerPanelStatus
          state={{ kind: "LOADING" }}
          label={common("loading")}
        />
      ) : !outcome.ok ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
        />
      ) : page?.people.length ? (
        <TableScroller label={t("title")}>
          <Table
            scroll={false}
            className="min-w-[32rem]"
            data-testid="staff-line-people"
          >
            <TableHeader>
              <TableRow>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("linkedAt")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                {canManage ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.people.map((person) => (
                <TableRow key={person.bindingId}>
                  <TableCell wrap className="font-medium">
                    {nameOf(person)}
                  </TableCell>
                  <TableCell>
                    {format.dateTime(person.linkedAt, { dateStyle: "medium" })}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={person.reachable ? "success" : "warning"}
                      label={t(person.reachable ? "reachable" : "unreachable")}
                    />
                  </TableCell>
                  {canManage ? (
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setTarget(person);
                          setOpen(true);
                        }}
                      >
                        <Unlink aria-hidden="true" className="size-4" />
                        {t("unlink")}
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroller>
      ) : (
        <EmptyState title={t("empty")} testId="staff-line-people-empty" />
      )}
      <CursorPagination
        {...pages.controls(page?.cursor, outcome === undefined)}
        label={t("title")}
        testIdPrefix="staff-line-people"
      />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t("unlinkTitle", { name: target ? nameOf(target) : "" })}
        description={t("unlinkBody")}
        error={operation.error || null}
        cancelLabel={common("cancel")}
        confirmLabel={t("unlink")}
        pendingLabel={t("unlinking")}
        tone="destructive"
        pending={operation.busy}
        onConfirm={() => {
          if (!target) return;
          void operation.run(
            async () => valueOf(await unlink({ bindingId: target.bindingId })),
            () => operation.complete(() => setOpen(false)),
          );
        }}
        testId="staff-line-unlink-dialog"
      />
    </section>
  );
}
