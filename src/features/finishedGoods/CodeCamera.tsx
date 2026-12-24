"use client";

import { useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { BarcodeCameraBox } from "./BarcodeCameraBox";
import { useBarcodeScannerText } from "./scopedText";

/**
 * A button that opens the camera and reads one code or, with `keepOpen`, one
 * after the other. What the last code did is said under the picture.
 */
export function CodeCameraButton({
  label,
  hint,
  onCode,
  keepOpen = false,
  disabled = false,
  className,
}: {
  readonly label: string;
  readonly hint: string;
  /** Answers with what the code did, for `keepOpen`. */
  readonly onCode: (code: string) => string | void;
  readonly keepOpen?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
}) {
  const t = useBarcodeScannerText();
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<string>();
  const completion = useRef<DialogCompletionHandle>(null);
  function read(code: string) {
    if (keepOpen) setSaid(onCode(code) ?? undefined);
    else
      completion.current?.complete(() => {
        setOpen(false);
        onCode(code);
      });
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setSaid(undefined);
        setOpen(next);
      }}
      completionRef={completion}
    >
      <DialogTrigger asChild>
        <IconButton
          label={label}
          variant="ghost"
          disabled={disabled}
          {...(className === undefined ? {} : { className })}
        >
          <ScanIcon aria-hidden="true" />
        </IconButton>
      </DialogTrigger>
      <DialogContent size="camera" closeLabel={t("closeCamera")}>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{hint}</DialogDescription>
        </DialogHeader>
        <BarcodeCameraBox
          mode="LOCATION"
          presentation="fullscreen"
          guide="label"
          closeControl={false}
          stopAfterScan={!keepOpen}
          onCode={read}
          videoLabel={label}
          feedback={said}
        />
      </DialogContent>
    </Dialog>
  );
}
