"use client";

import { useLayoutEffect, useRef } from "react";
import { JobScanAcquisition, type AcquisitionPorts } from "./acquisition";
import type { RestoredPhoto } from "./useJobScanDraft";

/**
 * The keyed JobScanWorkflow gives this hook its actor/warehouse lifetime.
 * Photos restored with its draft are adopted once the controller exists.
 */
export function useJobScanAcquisition({
  restored = [],
  ...ports
}: AcquisitionPorts & { restored?: readonly RestoredPhoto[] | undefined }) {
  const adopted = useRef(restored);
  const committed = useRef(ports);
  const controller = useRef<JobScanAcquisition | null>(null);
  useLayoutEffect(() => {
    committed.current = ports;
  });
  useLayoutEffect(() => {
    const acquisition = new JobScanAcquisition(() => committed.current);
    controller.current = acquisition;
    for (const { key, photo, upload } of adopted.current)
      acquisition.adopt(key, photo, upload);
    return () => {
      controller.current = null;
      acquisition.dispose();
    };
  }, []);

  return {
    acquire: (file: File) => controller.current?.acquire(file),
    retryUpload: (key: string) => controller.current?.retryUpload(key),
    release: (key: string) => controller.current?.release(key),
  };
}
