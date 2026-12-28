import { api } from "../../../convex/_generated/api";
import { typedClientRef, type RefValue } from "./clientRef";

/**
 * The driver's own phone. In a file of its own, as the page without a login
 * loads it and nothing else.
 */
export const driverRefs = {
  look: typedClientRef(api.stock.driver.look),
  say: typedClientRef(api.stock.driver.say),
};
export type DriverLook = NonNullable<(typeof driverRefs.look)["_returnType"]>;

/** The codes at the door, for whoever is signed in. */
export const driverCodeRefs = {
  make: typedClientRef(api.stock.driverCodes.make),
  open: typedClientRef(api.stock.driverCodes.open),
  yes: typedClientRef(api.stock.driverCodes.yes),
  no: typedClientRef(api.stock.driverCodes.no),
};
export type DriverCodes = RefValue<typeof driverCodeRefs.open>;
export type DriverCode = DriverCodes["codes"][number];
export type DriverNote = NonNullable<DriverCode["note"]>;
