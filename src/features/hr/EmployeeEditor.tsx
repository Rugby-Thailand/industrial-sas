"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, type ComponentProps } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { useDeepLinkFocus } from "@/lib/deepLink";
import { FOCUS_TARGET_IDS } from "@/lib/navigation";

import type { EmployeeForm } from "./EmployeeForm";
import type { EmployeeRecord } from "./employeeForm/employeeDraft";
import { loadEmployeeEditingContent } from "./loadEmployeeEditingContent";

/**
 * The employee form, loaded when somebody opens it: the list and the person
 * page only read until then. `focus` starts it at one part of the form.
 */
export function EmployeeEditor({
  employee,
  focus = null,
  onDone,
}: {
  /** Omitted for a new employee. */
  readonly employee?: EmployeeRecord;
  readonly focus?: "schedule" | null;
  readonly onDone: ComponentProps<typeof EmployeeForm>["onDone"];
}) {
  const form = useTranslations("Hr.form");
  const panel = useTranslations("Panel");
  const access = useHrAccess();
  const [content, setContent] = useState<
    Awaited<ReturnType<typeof loadEmployeeEditingContent>> | "failed" | null
  >(null);
  useEffect(() => {
    let active = true;
    void loadEmployeeEditingContent().then(
      (module) => {
        if (active) setContent(module);
      },
      () => {
        if (active) setContent("failed");
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const ready = content !== null && content !== "failed";
  useDeepLinkFocus(
    focus === null ? null : FOCUS_TARGET_IDS[focus],
    ready,
    "editor",
  );
  if (!ready)
    return (
      <div className="space-y-3">
        {content === "failed" ? (
          <Notice tone="danger" role="alert" title={panel("error")} />
        ) : (
          <p role="status">{panel("loading")}</p>
        )}
        <Button type="button" variant="outline" onClick={() => onDone()}>
          {form("cancel")}
        </Button>
      </div>
    );
  const { EmployeeEditingContent } = content;
  return (
    <EmployeeEditingContent
      key={access.identityKey}
      {...(employee === undefined ? {} : { employee })}
      sites={access.sites}
      today={access.today ?? ""}
      onDone={onDone}
    />
  );
}
