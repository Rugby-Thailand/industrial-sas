"use client";

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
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

interface CodeCameraProps {
  readonly label: string;
  readonly hint: string;
  /** Answers with what the code did, for `keepOpen`. */
  readonly onCode: (code: string) => string | void;
  readonly keepOpen?: boolean;
  /** What people call the thing whose label only holds an ID. */
  readonly nameOf?: (code: string) => string | undefined;
}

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
}: CodeCameraProps & {
  readonly disabled?: boolean;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <CodeCameraDialog
      label={label}
      hint={hint}
      keepOpen={keepOpen}
      open={open}
      onOpenChange={setOpen}
      onCode={(code) => {
        if (!keepOpen) setOpen(false);
        return onCode(code);
      }}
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
    </CodeCameraDialog>
  );
}

/**
 * The same camera for a caller that opens it itself. Without `keepOpen` the
 * caller closes it when `onCode` answers; its Back entry is gone by then.
 */
export function CodeCameraDialog({
  label,
  hint,
  onCode,
  nameOf,
  keepOpen = false,
  said: answer,
  completionRef,
  open,
  onOpenChange,
  children,
}: CodeCameraProps & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** With `keepOpen`: what a code did, for a caller that knows it later. */
  readonly said?: string | undefined;
  /** For a caller that goes on elsewhere while the camera is still open. */
  readonly completionRef?: RefObject<DialogCompletionHandle | null>;
  /** What opens it, when that is a button of its own. */
  readonly children?: ReactNode;
}) {
  const t = useBarcodeScannerText();
  const [said, setSaid] = useState<string>();
  const own = useRef<DialogCompletionHandle>(null);
  const completion = completionRef ?? own;
  // Going Back for a code that was read is not the person closing the camera.
  const reading = useRef(false);
  useEffect(() => {
    reading.current = false;
  }, [open]);
  function read(code: string) {
    if (keepOpen) setSaid(onCode(code) ?? undefined);
    else {
      reading.current = true;
      completion.current?.complete(
        () => void onCode(code),
        () => {
          reading.current = false;
        },
      );
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setSaid(undefined);
        if (next || !reading.current) onOpenChange(next);
      }}
      completionRef={completion}
    >
      {children}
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
          nameOf={nameOf}
          videoLabel={label}
          feedback={said ?? answer}
        />
      </DialogContent>
    </Dialog>
  );
}
