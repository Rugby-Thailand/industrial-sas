/** `planWorld` with codes at the door, and phones that nobody signed in on. */
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { ChosenFlow } from "../../convex/model/stock/flow";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as driverCodes from "../../convex/stock/driverCodes";
import { planWorld } from "./plan-world";
import type { LoadId, PalletId, Values } from "./truck-world";

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/_generated/*.{js,ts}",
      "../../convex/stock/*.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../", "../"), load]),
);
export const SOMEBODY = {
  subject: "user_fixture_a",
  org_id: "org_fixture_a",
} as const;

export interface CodeView {
  readonly id: Id<"stockDriverCodes">;
  readonly rev: number;
  readonly truckId: LoadId | null;
  readonly no: number | null;
  readonly time: string;
  readonly by: { readonly name: string };
  readonly note: {
    readonly pallets: number;
    readonly besides: number;
    readonly truck: string;
    readonly customers: readonly {
      readonly customer: { readonly name: string } | null;
      readonly pallets: readonly {
        readonly id: PalletId;
        readonly code: string;
        readonly place: string;
        readonly day: string | null;
        readonly part: number | null;
      }[];
    }[];
  } | null;
}

/** The codes of a world that somebody else made, such as `planPage`. */
export async function atTheDoor<
  Own extends Awaited<ReturnType<typeof planWorld>>,
>(own: Own) {
  const { world, warehouseId, buildingId, done, ask, read } = own;
  const rule = (driver: boolean) =>
    done(dayChecks.saveSettings, { set: { driver } });
  await rule(true);

  /** Somebody signed in makes a code, for the next truck unless one is given. */
  const making = async (shipmentId?: LoadId, args: Values = {}) =>
    (await world.t.withIdentity(SOMEBODY).action(api.stock.driverCodes.make, {
      warehouseId,
      buildingId,
      ...(shipmentId ? { shipmentId } : {}),
      ...args,
    })) as {
      ok: boolean;
      value: Values & {
        written: boolean;
        code: string;
        time: string;
        documentId: Id<"stockDriverCodes">;
        error?: { code: string };
      };
    };
  const make = async (shipmentId?: LoadId) => {
    const { value } = await making(shipmentId);
    if (!value.written) throw new Error(JSON.stringify(value));
    return value.code;
  };
  // Without `withIdentity`: a phone that nobody signed in on.
  const look = (code: string) => world.t.query(api.stock.driver.look, { code });
  const say = (code: string, pallets: readonly string[], rev: number) =>
    world.t.mutation(api.stock.driver.say, {
      code,
      pallets: [...pallets],
      rev,
    });
  const numbers = (ids: readonly PalletId[]) =>
    Promise.all(ids.map(async (id) => (await world.get(id))!.code));
  /** Says it on top of what the phone shows now. */
  const says = async (code: string, ids: readonly PalletId[]) =>
    say(code, await numbers(ids), (await look(code))!.rev);
  /** The codes that are open, and whether this truck can have one. */
  const offers = (shipmentId?: LoadId) =>
    read<{ readonly on: boolean; readonly codes: readonly CodeView[] }>(
      driverCodes.open,
      { buildingId, ...(shipmentId ? { shipmentId } : {}) },
    );
  const codes = async () => (await offers()).codes;
  const yes = async (
    more: Values = {},
    requestId?: string,
    code?: Pick<CodeView, "id" | "rev"> & Partial<Pick<CodeView, "note">>,
  ) => {
    const { id, rev, note } = code ?? (await codes())[0]!;
    const truck = note?.truck ?? "";
    return ask(driverCodes.yes, { codeId: id, rev, truck, ...more }, requestId);
  };
  const no = async (code?: Pick<CodeView, "id" | "rev">) => {
    const { id, rev } = code ?? (await codes())[0]!;
    return ask(driverCodes.no, { codeId: id, rev });
  };
  return {
    ...own,
    ...{ rule, making, make, look, say, says, numbers, offers, codes, yes, no },
  };
}
export const driverWorld = async (flow: ChosenFlow = { plan: "skip" }) =>
  atTheDoor(await planWorld(flow, { modules: MODULES }));
export type DriverWorld = Awaited<ReturnType<typeof driverWorld>>;
