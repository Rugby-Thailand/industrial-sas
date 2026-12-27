import { preferences } from "@/lib/browser/storage";

/**
 * "Print at once after Full", for the computer at the bay that prints without
 * asking. It is off unless somebody switched it on on this device.
 */
const KEY = "pallets:printAtOnce";

export const readPrintAtOnce = () =>
  preferences.read(KEY, (saved) => saved === true, false);
export const writePrintAtOnce = (on: boolean) => preferences.write(KEY, on);
