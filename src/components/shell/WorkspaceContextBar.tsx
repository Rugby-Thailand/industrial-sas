"use client";

import { Warehouse as WarehouseIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { flushSync } from "react-dom";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { SidebarNavigationLink } from "@/components/shell/SidebarNavigationLink";
import { useWarehouseScopeSwitch } from "@/components/shell/warehouseScope";
import { useConnectionStall } from "@/components/system/connectionStall";
import { SelectControl } from "@/components/ui/SelectControl";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { ROUTES, STATIC_DESTINATIONS } from "@/lib/navigation";
import { useBoundPageWarehouse } from "@/lib/workspace/boundWarehouse";
import {
  warehouseLabel,
  type WarehouseOption,
} from "@/lib/workspace/workspace";

const CONTEXT_SLOT = "workspace-context";

/**
 * Moves focus from the rail button, which unmounts as the sidebar expands, to
 * the warehouse selector it revealed.
 */
function focusExpandedWarehouse() {
  const context = document.querySelector<HTMLElement>(
    `[data-slot="${CONTEXT_SLOT}"]`,
  );
  (
    context?.querySelector<HTMLElement>('[data-slot="select-trigger"]') ??
    context
  )?.focus();
}

/**
 * The warehouse this session works in. Undefined for HR-only members, an
 * organization without an open warehouse, or before one is chosen.
 */
function useSelectedWarehouse(): WarehouseOption | undefined {
  const workspace = useWorkspace();
  if (
    workspace.denied ||
    !workspace.selectable ||
    workspace.organization === undefined
  )
    return undefined;
  return workspace.warehouses.find(
    (warehouse) => warehouse.id === workspace.selectedWarehouseId,
  );
}

/**
 * The warehouse the visible page reads and writes: a linked page's own
 * authorized warehouse, else the shared selection. `linked` is true only
 * when they differ, so the shell never labels another warehouse "current".
 */
function useEffectiveWarehouse(): {
  readonly warehouse: WarehouseOption | undefined;
  readonly linked: boolean;
} {
  const selected = useSelectedWarehouse();
  const bound = useBoundPageWarehouse();
  const { denied } = useWorkspace();
  if (bound && !denied)
    return { warehouse: bound, linked: bound.id !== selected?.id };
  return { warehouse: selected, linked: false };
}

/**
 * The selected warehouse as a read-only line under the header's
 * organization name, in every shell mode. The sidebar holds the switcher;
 * this line keeps the current scope in the same place. The code alone on a
 * phone; the name joins it where there is room.
 */
export function HeaderWarehouse() {
  const navigation = useTranslations("Navigation");
  const t = useTranslations("Workspace");
  const { warehouse: selected, linked } = useEffectiveWarehouse();
  if (selected === undefined) return null;
  const label = warehouseLabel(selected);
  const name = linked ? t("pageWarehouse") : navigation("currentWarehouse");
  return (
    <p
      className="flex min-w-0 items-center gap-1 text-xs text-muted"
      title={label}
      data-testid="header-warehouse"
      {...(linked ? { "data-linked": "" } : {})}
    >
      <WarehouseIcon aria-hidden="true" className="size-3 shrink-0" />
      <span className="sr-only">{`${name}: ${label}`}</span>
      <span aria-hidden="true" className="truncate">
        {selected.code}
        <span className="hidden sm:inline">{` · ${selected.name}`}</span>
      </span>
    </p>
  );
}

/**
 * The warehouse this session works in, under its visible label ("Current
 * warehouse", distinct from the Warehouse module heading) in the sidebar
 * header. Non-HR pages offer it when storage access is available;
 * HR pages choose their own workplace and omit storage context. The collapsed
 * rail opens the warehouse selector directly when choices are available.
 */
export function WorkspaceContextBar({
  collapsed = false,
  onNavigate,
}: {
  readonly collapsed?: boolean;
  /** The phone drawer's link handoff. */
  readonly onNavigate?: ((href: string) => void) | undefined;
}) {
  const t = useTranslations("Workspace");
  const app = useTranslations("App");
  const navigation = useTranslations("Navigation");
  const { warehouse: effective, linked } = useEffectiveWarehouse();
  // "Current warehouse", not the "Warehouse" module heading below it; a
  // linked page names its own warehouse instead.
  const fieldLabel = linked
    ? t("pageWarehouse")
    : navigation("currentWarehouse");
  const workspace = useWorkspace();
  const { setOpen } = useSidebar();
  const warehouseId = useId();
  // Loading behind a stalled connection waits quietly: the shell's notice
  // is the announcement.
  const stall = useConnectionStall();
  const waiting = workspace.loading && stall !== null;
  const available =
    linked || (workspace.selectable && workspace.organization !== undefined);
  const selectedLabel = effective ? warehouseLabel(effective) : undefined;
  // The selector exists only on a hub (useWarehouseScopeSwitch). A task or
  // record, and any linked page, shows its warehouse read-only.
  const scope = useWarehouseScopeSwitch();
  const canSwitch = scope.atHub && !linked;
  const hubLabelKey =
    scope.hub === ROUTES.dashboard
      ? "home"
      : STATIC_DESTINATIONS.find((entry) => entry.href === scope.hub)?.labelKey;
  const hubLink =
    hubLabelKey === undefined ? null : (
      <SidebarNavigationLink
        href={scope.hub}
        className="font-medium text-link underline-offset-2 focus-ring hover:underline"
        data-testid="sidebar-warehouse-hub"
        {...(onNavigate === undefined
          ? {}
          : { navigate: () => onNavigate(scope.hub) })}
      >
        {t("switchAtHub", { hub: navigation(hubLabelKey) })}
      </SidebarNavigationLink>
    );
  const options = workspace.warehouses.map((warehouse) => ({
    value: warehouse.id,
    label: warehouseLabel(warehouse),
  }));

  // HR-only members have organization context, but no warehouse access.
  if (workspace.denied) return null;

  if (collapsed) {
    const label =
      selectedLabel === undefined
        ? fieldLabel
        : `${fieldLabel}: ${selectedLabel}`;
    if (available && options.length > 0 && canSwitch) {
      return (
        <SidebarMenu className="pt-2">
          <SidebarMenuItem title={label}>
            <SelectControl
              label={label}
              value={workspace.selectedWarehouseId ?? ""}
              onValueChange={scope.choose}
              placeholder={t("selectWarehouse")}
              emptyLabel={t("noWarehouses")}
              leadingIcon={<WarehouseIcon className="size-4" />}
              className="h-12 w-full justify-center border-0 bg-transparent p-0 [&_[data-slot=select-value]]:sr-only [&>svg]:hidden"
              testId="sidebar-warehouse-rail"
              options={options}
            />
          </SidebarMenuItem>
        </SidebarMenu>
      );
    }
    return (
      <SidebarMenu className="pt-2">
        <SidebarMenuItem>
          <SidebarMenuButton
            type="button"
            tooltip={label}
            aria-label={label}
            onClick={() => {
              flushSync(() => setOpen(true));
              focusExpandedWarehouse();
            }}
            className="min-h-touch justify-center text-sidebar-foreground group-data-[collapsible=icon]:size-12!"
            data-testid="sidebar-warehouse-rail"
          >
            <WarehouseIcon aria-hidden="true" className="size-4" />
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }

  const labelId = `${warehouseId}-label`;
  const labelClassName = "mb-1 block text-xs text-muted";
  return (
    <section
      aria-labelledby={labelId}
      tabIndex={-1}
      className="min-w-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      data-slot={CONTEXT_SLOT}
      data-testid="sidebar-warehouse"
      {...(selectedLabel === undefined ? {} : { title: selectedLabel })}
    >
      {!available ? (
        <>
          <p id={labelId} className={labelClassName}>
            {fieldLabel}
          </p>
          <div
            key={waiting ? "waiting" : "status"}
            className="flex flex-col gap-0.5 text-xs"
            {...(workspace.loading && !waiting ? { role: "status" } : {})}
          >
            {workspace.loading ? (
              <span className="text-muted">
                {waiting ? (
                  <>
                    <span aria-hidden="true">—</span>
                    <span className="sr-only">{app("namePending")}</span>
                  </>
                ) : (
                  t("loading")
                )}
              </span>
            ) : workspace.organization !== undefined ? (
              // An organization member without an active warehouse they may open.
              <>
                <span className="font-semibold text-text">
                  {t("noWarehouses")}
                </span>
                <span className="text-muted">{t("noWarehousesHint")}</span>
                <span>
                  <SidebarNavigationLink
                    href={ROUTES.dashboard}
                    className="font-medium text-link underline-offset-2 focus-ring hover:underline"
                    data-testid="sidebar-warehouse-recovery"
                    {...(onNavigate === undefined
                      ? {}
                      : { navigate: () => onNavigate(ROUTES.dashboard) })}
                  >
                    {t("noWarehousesAction")}
                  </SidebarNavigationLink>
                </span>
              </>
            ) : (
              <>
                <span className="font-semibold text-text">
                  {t("unavailable")}
                </span>
                <span className="text-muted">{t("unavailableHint")}</span>
              </>
            )}
          </div>
        </>
      ) : !canSwitch ? (
        // A task, record or linked page keeps the warehouse it is bound to.
        <>
          <p id={labelId} className={labelClassName}>
            {fieldLabel}
          </p>
          <p
            className="truncate text-sm font-medium text-text"
            data-testid="sidebar-warehouse-current"
          >
            {selectedLabel ?? t("selectWarehouse")}
          </p>
          {hubLink ? (
            <p className="mt-0.5 text-xs text-muted">{hubLink}</p>
          ) : null}
        </>
      ) : (
        <>
          {/*
           * `htmlFor` rather than a wrapping `<label>`: the Radix trigger is a
           * `<button>`, which is a labelable element, but only an explicit
           * `for` reaches it.
           */}
          <label id={labelId} htmlFor={warehouseId} className={labelClassName}>
            {fieldLabel}
          </label>
          {/* The section title shows a truncated selection in full. */}
          <SelectControl
            id={warehouseId}
            value={workspace.selectedWarehouseId ?? ""}
            onValueChange={scope.choose}
            placeholder={t("selectWarehouse")}
            emptyLabel={t("noWarehouses")}
            size="compact"
            className="w-full px-2 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
            testId="warehouse-select"
            options={options}
          />
        </>
      )}
    </section>
  );
}
