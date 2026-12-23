import { describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as catalogue from "../../convex/customers/catalogue";
import * as places from "../../convex/customers/places";
import * as placesBackfill from "../../convex/customers/placesBackfill";
import * as records from "../../convex/customers/records";
import * as requirements from "../../convex/customers/requirements";
import * as writes from "../../convex/customers/writes";
import { NAVIGATION_PERMISSION } from "../../convex/model/authorization/navigationPermissions";
import { customerWorld, FLOOR_STAFF } from "../fixtures/customer-world";
import { call, expectDenied } from "../fixtures/domain-results";

type Places = {
  sites: {
    siteId?: string;
    label?: string;
    isDefault: boolean;
    version: number;
  }[];
  contacts: {
    contactId?: string;
    name?: string;
    position?: string;
    role: string;
    isPrimary: boolean;
    version: number;
  }[];
};
const ADDRESS = { line: "88 Moo 4", province: "Rayong" };
const CONTACT = { name: "Somchai", role: "หัวหน้าคลัง", phone: "02 111 2222" };

describe("customer requirements", () => {
  it("saves, keeps who set an unchanged rule, and clears what an edit leaves out", async () => {
    const { world, customerId, run, save } = await customerWorld();
    const read = () =>
      run<Record<string, unknown>>(requirements.getCustomerRequirements, {
        customerId,
      });
    expect(
      await save(requirements.saveCustomerRequirements, {
        expectedVersion: 0,
        palletType: "PLASTIC",
        labelNote: " Lot on two sides ",
        rules: [{ text: "No staples", appliesTo: "ALWAYS" }],
      }),
    ).toMatchObject({ ok: true, replayed: false });
    // The first rule was set by someone who has since left.
    await world.t.run(async (ctx) => {
      const row = await ctx.db.query("customerRequirements").first();
      await ctx.db.patch(row!._id, {
        rules: row!.rules.map((rule) => ({ ...rule, setAt: 5 })),
      });
    });
    expect(
      await save(requirements.saveCustomerRequirements, {
        expectedVersion: 1,
        palletType: "WOOD",
        rules: [
          { text: "No staples", appliesTo: "ALWAYS" },
          { text: "Photograph the load", appliesTo: "SHIPPING" },
        ],
      }),
    ).toMatchObject({ ok: true });
    const saved = await read();
    expect(saved).toMatchObject({
      palletType: "WOOD",
      version: 2,
      updatedBy: "Fixture A",
      rules: [
        { text: "No staples", setAt: 5, setBy: "Fixture A" },
        { text: "Photograph the load" },
      ],
    });
    expect(saved).not.toHaveProperty("labelNote");
  });

  it("refuses a stale version, an archived customer and a bad field", async () => {
    const { world, customerId, save } = await customerWorld();
    const attempt = (fields: object) =>
      save(requirements.saveCustomerRequirements, {
        expectedVersion: 0,
        rules: [],
        ...fields,
      });
    expect(await attempt({ expectedVersion: 3 })).toMatchObject({
      ok: false,
      code: "VERSION_CONFLICT",
    });
    expect(await attempt({ maxStackHeightMm: 5 })).toEqual({
      ok: false,
      code: "FIELD_INVALID",
      field: "maxStackHeightMm",
    });
    await world.t.run((ctx) =>
      ctx.db.patch(customerId, { status: "ARCHIVED" }),
    );
    expect(await attempt({})).toMatchObject({ code: "CUSTOMER_ARCHIVED" });
  });

  it("repeats a request without writing twice, and needs customer access", async () => {
    const { customerId, save } = await customerWorld();
    const args = { requestId: "same", expectedVersion: 0, rules: [] };
    await save(requirements.saveCustomerRequirements, args);
    expect(
      await save(requirements.saveCustomerRequirements, args),
    ).toMatchObject({ ok: true, replayed: true });

    const staff = await customerWorld(FLOOR_STAFF);
    expectDenied(
      await call(staff.world, requirements.getCustomerRequirements, {
        customerId,
      }),
    );
    expectDenied(
      await call(staff.world, requirements.saveCustomerRequirements, {
        ...args,
        customerId: staff.customerId,
      }),
    );
  });
});

describe("sites and contacts", () => {
  it("shows an old address and contact as the default site and primary contact", async () => {
    const { world, customerId, run } = await customerWorld();
    await world.t.run((ctx) =>
      ctx.db.patch(customerId, { deliveryAddress: ADDRESS, contact: CONTACT }),
    );
    const read = () => run<Places>(places.getCustomerPlaces, { customerId });
    const before = await read();
    expect(before.sites).toEqual([{ ...ADDRESS, isDefault: true, version: 0 }]);
    expect(before.contacts).toEqual([
      {
        name: "Somchai",
        position: "หัวหน้าคลัง",
        phone: "02 111 2222",
        role: "RECEIVING",
        isPrimary: true,
        version: 0,
      },
    ]);

    const backfill = (args: object = {}) =>
      world.t.run((ctx) =>
        (
          placesBackfill.run as unknown as {
            _handler(ctx: unknown, args: object): Promise<{ created: number }>;
          }
        )._handler(ctx, args),
      );
    // A dry run counts the same rows and leaves the customer as it was.
    expect(await backfill({ dryRun: true })).toMatchObject({
      customers: 1,
      created: 2,
    });
    expect(await read()).toEqual(before);
    expect(await backfill()).toMatchObject({ created: 2, isDone: true });
    expect(await backfill()).toMatchObject({ created: 0 });
    const after = await read();
    expect(after.sites).toMatchObject([
      { siteId: expect.any(String), ...ADDRESS, isDefault: true, version: 1 },
    ]);
    expect(after.contacts).toMatchObject([
      { contactId: expect.any(String), name: "Somchai", role: "RECEIVING" },
    ]);
  });

  it("saves three sites and four contacts, with one default and one primary", async () => {
    const { customerId, run, save } = await customerWorld();
    const read = () => run<Places>(places.getCustomerPlaces, { customerId });
    const profile = () =>
      run<Record<string, unknown>>(catalogue.getCustomer, { customerId });
    for (const label of ["Plant 1", "Plant 2", "Plant 3"])
      expect(
        await save(places.saveCustomerSite, {
          expectedVersion: 0,
          label,
          isDefault: false,
        }),
      ).toMatchObject({ ok: true });
    for (const name of ["A", "B", "C", "D"])
      expect(
        await save(places.saveCustomerContact, {
          expectedVersion: 0,
          name,
          role: "QA",
          isPrimary: false,
        }),
      ).toMatchObject({ ok: true });
    const saved = await read();
    // The first of each is used until someone picks another.
    expect(
      saved.sites.map(({ label, isDefault }) => [label, isDefault]),
    ).toEqual([
      ["Plant 1", true],
      ["Plant 2", false],
      ["Plant 3", false],
    ]);
    expect(saved.contacts.filter(({ isPrimary }) => isPrimary)).toHaveLength(1);

    const third = saved.sites[2]!;
    await save(places.saveCustomerSite, {
      siteId: third.siteId,
      expectedVersion: third.version,
      label: "Plant 3",
      line: "9 Gate Road",
      isDefault: true,
    });
    const moved = await read();
    expect(
      moved.sites.map(({ label, isDefault }) => [label, isDefault]),
    ).toEqual([
      ["Plant 3", true],
      ["Plant 1", false],
      ["Plant 2", false],
    ]);
    expect(await profile()).toMatchObject({
      deliveryAddress: { label: "Plant 3", line: "9 Gate Road" },
      contact: { name: "A" },
    });
    expect(
      await save(places.saveCustomerSite, {
        siteId: third.siteId,
        expectedVersion: third.version,
        label: "Late edit",
        isDefault: true,
      }),
    ).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
    expect(
      await save(places.removeCustomerSite, {
        siteId: third.siteId,
        expectedVersion: moved.sites[0]!.version,
      }),
    ).toMatchObject({ code: "SITE_IS_DEFAULT" });
    expect(
      await save(places.removeCustomerSite, {
        siteId: moved.sites[2]!.siteId,
        expectedVersion: moved.sites[2]!.version,
      }),
    ).toMatchObject({ ok: true });
    expect((await read()).sites).toHaveLength(2);
  });

  it("carries a customer form edit to the default site and primary contact", async () => {
    const { customerId, run, save } = await customerWorld();
    const read = () => run<Places>(places.getCustomerPlaces, { customerId });
    const edit = async (fields: object) => {
      const { version } = await run<{ version: number }>(
        catalogue.getCustomer,
        { customerId },
      );
      return save(writes.updateCustomer, {
        expectedVersion: version,
        name: "Acme Parts",
        ...fields,
      });
    };
    expect(
      await edit({ deliveryAddress: ADDRESS, contact: CONTACT }),
    ).toMatchObject({ ok: true });
    expect(await read()).toMatchObject({
      sites: [{ ...ADDRESS, version: 1 }],
      contacts: [{ name: "Somchai", role: "RECEIVING", version: 1 }],
    });
    await edit({
      deliveryAddress: { ...ADDRESS, postcode: "21000" },
      contact: CONTACT,
    });
    expect(await read()).toMatchObject({
      sites: [{ postcode: "21000", version: 2 }],
      contacts: [{ version: 1 }],
    });
    await edit({});
    expect(await read()).toMatchObject({ sites: [], contacts: [] });
  });
});

/** The customer form, opened fresh for each save. */
async function profileForm() {
  const base = await customerWorld();
  const { world, customerId, run, save } = base;
  const profile = () =>
    run<{ version: number; deliveryAddress?: object; contact?: object }>(
      catalogue.getCustomer,
      { customerId },
    );
  const edit = async (fields: object) =>
    expect(
      await save(writes.updateCustomer, {
        expectedVersion: (await profile()).version,
        name: "Acme Parts",
        ...fields,
      }),
    ).toMatchObject({ ok: true });
  const site = (fields: object) =>
    save(places.saveCustomerSite, {
      expectedVersion: 0,
      isDefault: false,
      ...fields,
    });
  const contact = (fields: object) =>
    save(places.saveCustomerContact, {
      expectedVersion: 0,
      role: "RECEIVING",
      isPrimary: false,
      ...fields,
    });
  const stored = () =>
    world.t.run(async (ctx) => ({
      sites: await ctx.db.query("customerSites").collect(),
      contacts: await ctx.db.query("customerContacts").collect(),
      generation: (await ctx.db.query("customerCatalogueSignals").first())
        ?.generation,
    }));
  return { ...base, profile, edit, site, contact, stored };
}

describe("a customer form edit and its places", () => {
  it("leaves the places alone when neither the address nor contact changed", async () => {
    const { world, customerId, edit, stored } = await profileForm();
    // Saved before sites and contacts existed, so it has no rows yet.
    await world.t.run((ctx) =>
      ctx.db.patch(customerId, { deliveryAddress: ADDRESS, contact: CONTACT }),
    );
    await edit({
      name: "Acme Renamed",
      deliveryAddress: { province: "Rayong", line: "88 Moo 4" },
      contact: CONTACT,
    });
    expect(await stored()).toMatchObject({ sites: [], contacts: [] });
    // Only the side that changed gets its row.
    await edit({
      deliveryAddress: ADDRESS,
      contact: { ...CONTACT, phone: "02 999 9999" },
    });
    expect(await stored()).toMatchObject({
      sites: [],
      contacts: [{ phone: "02 999 9999", isPrimary: true }],
    });
  });

  it("keeps what a site says about deliveries when its address is cleared", async () => {
    const { profile, edit, site, stored } = await profileForm();
    await site({ ...ADDRESS, maxVehicle: "TRUCK_6W", siteRules: "Helmets" });
    await edit({});
    const {
      sites: [kept],
    } = await stored();
    expect(kept).toMatchObject({
      status: "ACTIVE",
      isDefault: true,
      maxVehicle: "TRUCK_6W",
      siteRules: "Helmets",
      version: 2,
    });
    expect(kept).not.toHaveProperty("line");
    expect(kept).not.toHaveProperty("province");
    expect(await profile()).not.toHaveProperty("deliveryAddress");
    // The next address goes to the same site.
    await edit({ deliveryAddress: ADDRESS });
    expect((await stored()).sites).toMatchObject([
      { ...ADDRESS, maxVehicle: "TRUCK_6W" },
    ]);
  });

  it("hands over to the oldest place left and drops links to the one cleared", async () => {
    const { profile, edit, site, contact, stored } = await profileForm();
    const first = await site({ label: "Plant 1" });
    await site({ label: "Plant 2" });
    await site({ label: "Plant 3" });
    await contact({ name: "Somchai" });
    const second = await contact({ name: "Malee", siteId: first.documentId });
    const before = await stored();
    const contactOnly = (await profile()).contact;

    await edit({ contact: contactOnly });
    const after = await stored();
    expect(
      after.sites.map(({ label, status, isDefault }) => [
        label,
        status,
        isDefault,
      ]),
    ).toEqual([
      ["Plant 1", "ARCHIVED", false],
      ["Plant 2", "ACTIVE", true],
      ["Plant 3", "ACTIVE", false],
    ]);
    const malee = after.contacts.find(({ _id }) => _id === second.documentId)!;
    expect(malee.siteId).toBeUndefined();
    expect(malee.version).toBe(2);
    expect(await profile()).toMatchObject({
      deliveryAddress: { label: "Plant 2" },
      contact: { name: "Somchai" },
    });
    // The customer list filters on this copy.
    expect(after.generation).toBeGreaterThan(before.generation ?? 0);
  });

  it("clears a contact and the site that held only that contact", async () => {
    const { profile, edit, site, contact, stored } = await profileForm();
    const receiver = await contact({ name: "Somchai" });
    await contact({ name: "Malee" });
    await site({ label: "Plant 1", receivingContactId: receiver.documentId });
    await edit({ deliveryAddress: (await profile()).deliveryAddress });
    const kept = await stored();
    expect(kept.sites).toMatchObject([{ label: "Plant 1", status: "ACTIVE" }]);
    expect(kept.sites[0]!.receivingContactId).toBeUndefined();
    expect(kept.contacts).toMatchObject([
      { name: "Somchai", status: "ARCHIVED", isPrimary: false },
      { name: "Malee", status: "ACTIVE", isPrimary: true },
    ]);
    expect(await profile()).toMatchObject({ contact: { name: "Malee" } });

    // Cleared together, the site has nothing left once the contact is gone.
    await site({
      siteId: kept.sites[0]!._id,
      expectedVersion: kept.sites[0]!.version,
      label: "Plant 1",
      receivingContactId: kept.contacts[1]!._id,
    });
    await edit({});
    expect((await stored()).sites).toMatchObject([{ status: "ARCHIVED" }]);
    expect(await profile()).not.toHaveProperty("contact");
  });

  it("refuses a second row for the address or contact on the profile", async () => {
    const { world, customerId, site, contact, stored } = await profileForm();
    await world.t.run((ctx) =>
      ctx.db.patch(customerId, { deliveryAddress: ADDRESS, contact: CONTACT }),
    );
    const conflict = { ok: false, code: "VERSION_CONFLICT" };
    const fromProfile = { fromProfile: true };
    // Two people opened the same profile address before it had a row.
    const line = { ...ADDRESS, ...fromProfile, isDefault: true };
    expect(await site(line)).toMatchObject({ ok: true });
    expect(await site({ ...line, line: "9" })).toMatchObject(conflict);
    const name = { name: "Somchai", ...fromProfile, isPrimary: true };
    expect(await contact(name)).toMatchObject({ ok: true });
    expect(await contact({ ...name, name: "S." })).toMatchObject(conflict);
    const { sites, contacts } = await stored();
    expect([sites.length, contacts.length]).toEqual([1, 1]);
  });
});

describe("notes, complaints and containers", () => {
  it("adds and removes a note", async () => {
    const { world, save, seed } = await customerWorld();
    const note = await save(records.addCustomerNote, { text: " Call first " });
    expect(note).toMatchObject({ ok: true });
    expect(await save(records.addCustomerNote, { text: " " })).toMatchObject({
      code: "FIELD_INVALID",
      field: "text",
    });
    const remove = (requestId: string, fields: object = {}) =>
      save(records.removeCustomerNote, {
        noteId: note.documentId,
        requestId,
        ...fields,
      });
    const other = await seed((_ctx, { customer }) => customer("B", "Beta"));
    expect(await remove(" ")).toMatchObject({ code: "REQUEST_ID_INVALID" });
    expect(await remove("theirs", { customerId: other })).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(await remove("first")).toMatchObject({ ok: true, replayed: false });
    // The same request again is answered from its receipt; a new one is not.
    expect(await remove("first")).toEqual({
      ok: true,
      documentId: note.documentId,
      replayed: true,
    });
    expect(await remove("first", { customerId: other })).toMatchObject({
      code: "REQUEST_ARGUMENT_CONFLICT",
    });
    expect(await remove("second")).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(
      await world.t.run((ctx) => ctx.db.query("customerNotes").collect()),
    ).toEqual([]);
  });

  it("keeps the notes of an archived customer, and another tenant's", async () => {
    const { world, customerId, save } = await customerWorld();
    const { documentId } = await save(records.addCustomerNote, { text: "A" });
    const foreign = await world.t.run((ctx) =>
      ctx.db.insert("customerNotes", {
        orgId: world.orgB,
        customerId,
        text: "Theirs",
        createdAt: 1,
        createdByUserId: world.userA,
      }),
    );
    expect(
      await save(records.removeCustomerNote, { noteId: foreign }),
    ).toMatchObject({ code: "NOT_FOUND" });
    await world.t.run((ctx) =>
      ctx.db.patch(customerId, { status: "ARCHIVED" }),
    );
    expect(
      await save(records.removeCustomerNote, { noteId: documentId }),
    ).toMatchObject({ code: "CUSTOMER_ARCHIVED" });
    expect(
      await world.t.run((ctx) => ctx.db.query("customerNotes").collect()),
    ).toHaveLength(2);
  });

  it("neither names nor links a product without Buildings read", async () => {
    const { world, customerId, run, save, product } = await customerWorld({
      roleA: "CUSTOMER_EDITOR",
      extraRoles: [
        {
          key: "CUSTOMER_EDITOR",
          permissionCodes: [
            NAVIGATION_PERMISSION.customers,
            NAVIGATION_PERMISSION.customerManage,
          ],
        },
      ],
    });
    const [linked, fresh] = [await product("P-1"), await product("P-2")];
    const complaint = {
      receivedOn: "2026-12-01",
      words: "Wet",
      status: "OPEN",
      jobs: [],
    };
    const { documentId } = await save(records.saveCustomerComplaint, {
      ...complaint,
      expectedVersion: 0,
      productIds: [],
    });
    await world.t.run((ctx) =>
      ctx.db.patch(documentId as Id<"customerComplaints">, {
        productIds: [linked],
      }),
    );
    expect(
      await run(records.listCustomerComplaints, { customerId }),
    ).toMatchObject([{ products: [{ productId: linked }] }]);
    expect(
      JSON.stringify(await run(records.listCustomerComplaints, { customerId })),
    ).not.toContain("Product P-1");
    const edit = (productIds: string[]) =>
      save(records.saveCustomerComplaint, {
        ...complaint,
        complaintId: documentId,
        expectedVersion: 1,
        productIds,
      });
    expect(await edit([linked, fresh])).toMatchObject({
      code: "FIELD_INVALID",
      field: "productIds",
    });
    expect(await edit([linked])).toMatchObject({ ok: true });
  });

  it("does not bring back or remove again what was removed", async () => {
    const { world, save } = await customerWorld();
    const container = { name: "Crate", owner: "US" };
    const site = { label: "Gate", isDefault: false };
    const contact = { name: "A", role: "QA", isPrimary: false };
    for (const [saveFn, removeFn, id, fields] of [
      [
        records.saveCustomerContainer,
        records.removeCustomerContainer,
        "containerId",
        container,
      ],
      [places.saveCustomerSite, places.removeCustomerSite, "siteId", site],
      [
        places.saveCustomerContact,
        places.removeCustomerContact,
        "contactId",
        contact,
      ],
    ] as const) {
      const { documentId } = await save(saveFn, {
        ...fields,
        expectedVersion: 0,
      });
      const target = { [id]: documentId };
      expect(
        await save(removeFn, { ...target, expectedVersion: 1 }),
      ).toMatchObject({ ok: true });
      const again = { ...target, expectedVersion: 2 };
      const gone = { ok: false, code: "NOT_FOUND" };
      expect(await save(removeFn, again)).toMatchObject(gone);
      expect(await save(saveFn, { ...fields, ...again })).toMatchObject(gone);
    }
    const names = await world.t.run((ctx) =>
      ctx.db.query("customerContainers").collect(),
    );
    expect(names.map(({ normalizedName }) => normalizedName)).toEqual([
      expect.stringMatching(/^[^#]+#[^#]+$/),
    ]);
  });

  it("dates a movement as its container was dated", async () => {
    const { world, save } = await customerWorld();
    const { documentId } = await save(records.saveCustomerContainer, {
      expectedVersion: 0,
      name: "Crate",
      owner: "US",
    });
    let clock = 1_000;
    const tick = vi.spyOn(Date, "now").mockImplementation(() => (clock += 1));
    await save(records.moveCustomerContainer, {
      containerId: documentId,
      direction: "OUT",
      quantity: 1,
      expectedVersion: 1,
    });
    tick.mockRestore();
    const [move, container] = await world.t.run(async (ctx) => [
      await ctx.db.query("customerContainerMoves").first(),
      await ctx.db.query("customerContainers").first(),
    ]);
    expect(move).toMatchObject({
      createdAt: (container as { updatedAt: number }).updatedAt,
    });
  });

  it("moves a complaint from open to closed with its jobs and products", async () => {
    const { customerId, run, save, seed, product } = await customerWorld();
    const mine = await product("P-1");
    const theirs = await product("P-2", {
      customerId: await seed((_ctx, { customer }) => customer("B", "Beta")),
    });
    const complaint = {
      receivedOn: "2026-12-01",
      words: "Boxes arrived wet",
      status: "OPEN",
      jobs: [" FO-1 ", "FO-1", ""],
      productIds: [mine],
    };
    expect(
      await save(records.saveCustomerComplaint, {
        ...complaint,
        expectedVersion: 0,
        productIds: [theirs],
      }),
    ).toMatchObject({ code: "FIELD_INVALID", field: "productIds" });
    const saved = await save(records.saveCustomerComplaint, {
      ...complaint,
      expectedVersion: 0,
    });
    expect(saved).toMatchObject({ ok: true });
    const close = (fields: object) =>
      save(records.saveCustomerComplaint, {
        ...complaint,
        complaintId: saved.documentId,
        expectedVersion: 1,
        status: "CLOSED",
        containment: "Sorted",
        rootCause: "Leak",
        correctiveAction: "Truck check",
        ...fields,
      });
    expect(await close({})).toMatchObject({ field: "closedOn" });
    expect(await close({ closedOn: "2026-12-05" })).toMatchObject({ ok: true });
    expect(
      await run(records.listCustomerComplaints, { customerId }),
    ).toMatchObject([
      {
        status: "CLOSED",
        closedOn: "2026-12-05",
        jobs: ["FO-1"],
        products: [{ productId: mine, name: "Product P-1" }],
        version: 2,
      },
    ]);
  });

  it("counts containers held on each side and never below zero", async () => {
    const { customerId, run, save } = await customerWorld();
    const add = (owner: "CUSTOMER" | "US") =>
      save(records.saveCustomerContainer, {
        expectedVersion: 0,
        name: "Blue crate",
        owner,
      });
    const theirs = await add("CUSTOMER");
    const ours = await add("US");
    expect(await add("US")).toMatchObject({
      code: "DUPLICATE_KEY",
      field: "name",
    });
    const move = (
      containerId: string | undefined,
      direction: "IN" | "OUT",
      quantity: number,
      expectedVersion: number,
    ) =>
      save(records.moveCustomerContainer, {
        containerId,
        direction,
        quantity,
        expectedVersion,
      });
    // Theirs coming in and ours going out both raise what is out on loan.
    expect(await move(theirs.documentId, "IN", 12, 1)).toMatchObject({
      ok: true,
    });
    expect(await move(theirs.documentId, "OUT", 13, 2)).toMatchObject({
      code: "FIELD_INVALID",
      field: "quantity",
    });
    expect(await move(ours.documentId, "OUT", 5, 1)).toMatchObject({
      ok: true,
    });
    expect(await move(ours.documentId, "IN", 5, 2)).toMatchObject({ ok: true });
    expect(
      await run(records.listCustomerContainers, { customerId }),
    ).toMatchObject([
      { owner: "CUSTOMER", balance: 12, moves: [{ balanceAfter: 12 }] },
      {
        owner: "US",
        balance: 0,
        moves: [
          { direction: "IN", balanceAfter: 0 },
          { direction: "OUT", balanceAfter: 5 },
        ],
      },
    ]);
    const remove = (containerId: string | undefined, expectedVersion: number) =>
      save(records.removeCustomerContainer, { containerId, expectedVersion });
    expect(await remove(theirs.documentId, 2)).toMatchObject({
      code: "CONTAINER_NOT_EMPTY",
    });
    expect(await remove(ours.documentId, 3)).toMatchObject({ ok: true });
    expect(await add("US")).toMatchObject({ ok: true });
  });

  it("keeps one tenant's records out of another customer's", async () => {
    const { save, seed, customerId } = await customerWorld();
    const other = await seed((_ctx, { customer }) => customer("B", "Beta"));
    const site = await save(places.saveCustomerSite, {
      expectedVersion: 0,
      label: "Plant 1",
      isDefault: true,
    });
    expect(
      await save(places.saveCustomerSite, {
        customerId: other as Id<"customers">,
        siteId: site.documentId,
        expectedVersion: 1,
        label: "Taken",
        isDefault: true,
      }),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(customerId).not.toBe(other);
  });
});
