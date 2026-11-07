"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  Layers3,
  Maximize,
  MoreHorizontal,
  QrCode,
  RotateCw,
  Tags,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Popover } from "radix-ui";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { StorageViewModeToggle } from "./StorageZoneVisualizer";
import type { useFloorMapCamera } from "./useFloorMapCamera";
import styles from "./FloorMap.module.css";

function DisplayOption({
  name,
  icon,
  onClick,
  disabled,
  pressed,
}: {
  name: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="min-h-11 w-full justify-start aria-pressed:bg-accent-surface aria-pressed:text-link disabled:aria-pressed:bg-transparent disabled:aria-pressed:text-disabled"
      aria-label={name}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
    >
      {icon}
      {name}
    </Button>
  );
}

export type FloorMapControlSlots = {
  mode: ReactNode;
  zoom: ReactNode;
  display: ReactNode;
};

export function FloorMapCameraControls({
  camera,
  hasPdCells,
  baseLabel,
  showLocationLabels,
  onLocationLabelsChange,
  children,
  modeInDisplay = false,
  renderControls,
}: {
  camera: ReturnType<typeof useFloorMapCamera>;
  hasPdCells: boolean;
  baseLabel: string;
  showLocationLabels: boolean;
  onLocationLabelsChange: (show: boolean) => void;
  children: ReactNode;
  modeInDisplay?: boolean;
  renderControls?: (controls: FloorMapControlSlots) => ReactNode;
}) {
  const t = useTranslations("StorageLayouts");
  const displayTrigger = useRef<HTMLButtonElement>(null);
  const previousModeInDisplay = useRef(modeInDisplay);
  useLayoutEffect(() => {
    // A breakpoint can move the focused mode control into or out of the portal.
    // Keep focus at the persistent disclosure if its old node was removed.
    if (
      previousModeInDisplay.current !== modeInDisplay &&
      document.activeElement === document.body
    )
      displayTrigger.current?.focus({ preventScroll: true });
    previousModeInDisplay.current = modeInDisplay;
  }, [modeInDisplay]);
  const mode = (
    <StorageViewModeToggle
      value={camera.view}
      onChange={camera.changeView}
      label={t("viewMode")}
      planLabel={t("planView")}
      threeDLabel={t("threeDView")}
    />
  );
  const zoom = (
    <>
      <IconButton
        type="button"
        label={t("mapZoomOut")}
        onClick={camera.zoomOut}
        disabled={camera.zoom <= 1}
      >
        <ZoomOut />
      </IconButton>
      <IconButton
        type="button"
        label={t("mapZoomIn")}
        onClick={camera.zoomIn}
        disabled={camera.zoom >= 8}
      >
        <ZoomIn />
      </IconButton>
      <IconButton type="button" label={t("mapFit")} onClick={camera.fit}>
        <Maximize />
      </IconButton>
    </>
  );
  const display = (
    <Popover.Root>
      <Popover.Trigger asChild>
        <IconButton
          ref={displayTrigger}
          type="button"
          label={t("mapDisplayOptions")}
        >
          <MoreHorizontal />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className={`${styles.theme} ${modeInDisplay ? styles.phoneDisplay : ""} z-50 flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-lg border border-border bg-surface p-2 shadow-lg`}
        >
          {modeInDisplay && mode}
          <DisplayOption
            name={t("mapShowLocationLabels")}
            icon={<Tags />}
            onClick={() => onLocationLabelsChange(!showLocationLabels)}
            disabled={camera.view === "3d" && hasPdCells}
            pressed={showLocationLabels}
          />
          <DisplayOption
            name={t("mapShowPackages")}
            icon={<QrCode />}
            onClick={camera.togglePackages}
            disabled={camera.view === "3d"}
            pressed={camera.showPackages}
          />
          <DisplayOption
            name={t("mapRotate")}
            icon={<RotateCw />}
            onClick={camera.rotate}
            disabled={camera.view === "plan"}
          />
          <DisplayOption
            name={baseLabel}
            icon={<Layers3 />}
            onClick={camera.toggleReference}
            pressed={camera.reference}
          />
          {showLocationLabels && hasPdCells && camera.zoom < 2 && (
            <p className="px-3 py-2 text-xs text-muted">
              {t("floorZoomForLabels")}
            </p>
          )}
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
  const controls = { mode: modeInDisplay ? null : mode, zoom, display };
  return renderControls ? (
    renderControls(controls)
  ) : (
    <>
      {controls.mode}
      {zoom}
      {display}
    </>
  );
}
