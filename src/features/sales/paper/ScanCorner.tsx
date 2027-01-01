"use client";

import { QrCode } from "@/components/ui/QrCode";

/** The customer's link on a printed paper, for the camera of their phone. */
export function ScanCorner({
  address,
  onDrawn,
}: {
  readonly address: string;
  readonly onDrawn: () => void;
}) {
  return (
    <div>
      <QrCode
        value={address}
        label="สแกนเพื่อดูและตอบรับ"
        size={104}
        padding={4}
        level="M"
        onDrawn={onDrawn}
      />
      <b>สแกนเพื่อดูและตอบรับ</b>
      <br />
      <small>Scan to view and accept</small>
    </div>
  );
}
