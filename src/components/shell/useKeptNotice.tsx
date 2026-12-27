"use client";

import { CloudUpload, RefreshCw, TriangleAlert, WifiOff } from "lucide-react";
import { useTranslations } from "next-intl";

import { useConnectionStall } from "@/components/system/connectionStall";
import {
  useIsOldScan,
  useKeptScans,
  useSenderMissing,
} from "@/components/system/keptScans";
import { Link, usePathname } from "@/i18n/navigation";
import type { KeptScan } from "@/lib/browser/scanOutbox";
import { ROUTES } from "@/lib/navigation";

import type { ShellNotice } from "./ConnectionNotice";

const pageOf = ({ kind }: KeptScan) =>
  kind === "put" ? ROUTES.palletLoading : ROUTES.palletStore;

/**
 * What the strip says while scans wait on this phone: how many there are, and
 * with a signal the way to the page that has something to ask. It is null when
 * nothing waits.
 */
export function useKeptNotice(): ShellNotice | null {
  const t = useTranslations("App");
  const scans = useKeptScans();
  const signal = useConnectionStall() === null;
  const isOld = useIsOldScan();
  const missing = useSenderMissing();
  const pathname = usePathname();
  const [first] = scans;
  if (!first) return null;
  const count = scans.length;
  if (!signal)
    return {
      Icon: WifiOff,
      title: t("keptNoSignal", { count }),
      // The page they belong to says it below its lines.
      hint: pathname === pageOf(first) ? undefined : t("keptStayOpen"),
    };
  const asks = scans.find((scan) => scan.stopped || isOld(scan));
  if (!asks)
    return missing
      ? {
          Icon: RefreshCw,
          title: t("keptNewVersion"),
          hint: t("keptReload", { count }),
          reload: true,
        }
      : { Icon: CloudUpload, title: t("keptSending", { count }) };
  return {
    Icon: TriangleAlert,
    title: t(asks.stopped ? "keptAsks" : "keptOld"),
    hint: t("keptCount", { count }),
    action:
      pathname === pageOf(asks) ? null : (
        <Link
          href={pageOf(asks)}
          className="inline-flex min-h-9 items-center text-sm font-semibold text-link underline focus-ring"
        >
          {t("keptLook")}
        </Link>
      ),
  };
}
