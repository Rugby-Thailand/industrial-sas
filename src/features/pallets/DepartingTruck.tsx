"use client";

import { CircleCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { mayMove } from "@/lib/browser/motion";
import { cn } from "@/lib/utils";
import { TruckPicture, type TruckDrawing } from "./TruckPicture";

/**
 * It shuts its doors and drives off, where it stood a moment ago. The next tap
 * anywhere ends it and does what it does: the page below never moves.
 */
export function DepartingTruck({ truck }: { readonly truck: TruckDrawing }) {
  const [gone, setGone] = useState(() => !mayMove());
  useEffect(() => {
    if (gone) return;
    const skip = () => setGone(true);
    document.addEventListener("pointerdown", skip, true);
    document.addEventListener("keydown", skip, true);
    return () => {
      document.removeEventListener("pointerdown", skip, true);
      document.removeEventListener("keydown", skip, true);
    };
  }, [gone]);
  return (
    <div
      aria-hidden="true"
      className="-mx-3 grid place-items-center overflow-hidden px-3 *:col-start-1 *:row-start-1 md:-mx-4 md:px-4"
    >
      <div
        className={cn("w-full", gone && "invisible")}
        onAnimationEnd={({ animationName }) => {
          if (animationName === "drive-away") setGone(true);
        }}
      >
        <TruckPicture {...truck} leaves={!gone} label="" />
      </div>
      {gone ? <CircleCheck className="sent-tick size-16 text-success" /> : null}
    </div>
  );
}
