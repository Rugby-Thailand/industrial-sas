#!/usr/bin/env node
/**
 * Quotations and orders to open in the local app: the test user gets the
 * roles named on the command line, all five without one, and there is a
 * quotation in most states and two orders with open questions. It needs what
 * `pnpm dev:seed` writes down. Run it again with other roles to see the pages
 * as somebody else.
 *
 *   pnpm dev:quotations
 *   pnpm dev:quotations SALES_COST
 *   pnpm dev:quotations none
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { connectLocalSeed, root } from "./lib/local-seed.mjs";

const ROLES = [
  "SALES_CONTACT",
  "SALES_COST",
  "SALES_PRICE",
  "SALES_APPROVER",
  "SALES_PLANNER",
];
const named = process.argv.slice(2);
const none = named.length === 1 && named[0] === "none";
const asked = none ? [] : named;
const unknown = asked.filter((role) => !ROLES.includes(role));
if (unknown.length > 0)
  throw new Error(
    `No such role: ${unknown.join(", ")}. Use ${ROLES.join(", ")}`,
  );

const { run, clerkUserId, clerkOrganizationId } = await connectLocalSeed();
const setLocalRoles = (roleKeys) =>
  run("staging/hrDemo:setLocalTestRoles", {
    clerkUserId,
    clerkOrganizationId,
    roleKeys,
    confirmation: "LOCAL_HR_FIXTURES_V1",
  }).previous;
// The answer says which roles there were, so the others stay.
const others = setLocalRoles(["ORG_ADMIN", ...ROLES]).filter(
  (role) => !ROLES.includes(role),
);
const setRoles = (roles) => setLocalRoles([...others, ...roles]);

const identity = {
  subject: clerkUserId,
  org_id: clerkOrganizationId,
  issuer: "quotation-demo",
  tokenIdentifier: `quotation-demo|${clerkUserId}`,
};
/** Calls the app as the test user and stops when it refuses. */
function call(name, args) {
  const answer = run(name, args, identity);
  if (!answer.ok || answer.value?.ok === false)
    throw new Error(`${name}: ${JSON.stringify(answer)}`);
  return answer.value;
}
let sent = 0;
const write = (name, args) =>
  call(name, { requestId: `quotation-demo-${Date.now()}-${sent++}`, ...args });
const on = ({ quotationId, revision }) => ({
  quotationId,
  expectedRevision: revision,
});
const pieces = (...counts) => counts.map((units) => ({ units, scale: 0 }));
const day = (from) =>
  new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);

const customer = (name) =>
  write("customers/writes:createCustomer", { name }).customerId;
const request = (name, wants, askForCost = false) =>
  write("sales/requests:create", {
    customerId: customer(name),
    request: wants,
    askForCost,
  });
const cost = (quotation, line, note) =>
  write("sales/costs:save", {
    ...on(quotation),
    lines: [{ kind: "PRODUCT", unit: "ใบ", extras: [], ...line }],
    ...(note ? { note } : {}),
    finish: true,
  });

const mailer = {
  what: "Mailer box 260 × 180 × 60 mm, 2 colours",
  quantities: "8,000, 12,000, 20,000",
  hopedSatang: 400,
  neededOn: day(15),
  conditions: "Must hold 3 kg. Pay in 30 days.",
  cameBy: "LINE",
};
const mailerLine = {
  text: "กล่องไดคัทฝาเสียบ / Mailer box\nขนาด / Size: 260 × 180 × 60 mm\nพิมพ์ / Print: 2 สี (2 colours)",
  quantities: pieces(8000, 12_000, 20_000),
  eachE4: [37_720, 34_440, 31_900],
};

/** Mailer boxes at 4.20, sent and not answered. */
function sentTo(name) {
  const costed = cost(
    request(name, { ...mailer, cameBy: "PHONE" }, true),
    mailerLine,
  );
  const { lines } = call("sales/reads:get", {
    quotationId: costed.quotationId,
  });
  const ready = write("sales/prices:save", {
    ...on(costed),
    lines: lines.map(({ lineId, kind, text, unit, quantities }) => ({
      lineId,
      kind,
      text,
      unit,
      quantities: quantities.map((quantity, index) => ({
        ...quantity,
        eachSatang: [460, 420, 389][index],
      })),
      chosen: 1,
    })),
    terms: {
      paymentDays: 30,
      depositBps: 3000,
      deliveryOn: day(15),
      validUntil: day(30),
    },
    ready: true,
  });
  return write("sales/sending:send", { ...on(ready), way: "EMAIL" });
}

setRoles(ROLES);
const known = call("sales/reads:list", { group: "OPEN", pageSize: 1 });
const waits = call("sales/reads:waitingCount", {});
if (known.quotations.length === 0 && waits.count === 0) {
  request("Chonburi Auto Parts", {
    what: "Same shipping box as August, 300 × 200 × 200 mm",
    quantities: "5,000",
    cameBy: "EMAIL",
  });
  request(
    "Bang Na Bakery",
    {
      what: "Cake box 220 × 160 × 90 mm, 1 colour",
      quantities: "3,000",
      neededOn: day(21),
      cameBy: "PAPER",
    },
    true,
  );
  cost(
    request("Rayong Wiring Systems", mailer, true),
    mailerLine,
    "Board price is good until Friday.\nAbove 20,000 ask me again.",
  );

  sentTo("สยามที แพ็กเกจจิ้ง");
  console.log("Made four quotations.");
}

const hasOrders = ["OPEN", "RUNNING", "DONE"].some(
  (group) =>
    call("sales/ordersReads:list", { group, pageSize: 1 }).orders.length > 0,
);
if (!hasOrders && call("sales/ordersReads:waitingCount", {}).count === 0) {
  // They said yes to 4.20 on day 15. Their paper says 4.00 and day 13.
  const accepted = write("sales/sending:answer", {
    ...on(sentTo("Laem Chabang Spare Parts")),
    versionNo: 1,
    kind: "YES",
    name: "Khun Malee",
  });
  const order = write("sales/orders:fromQuotation", {
    ...on(accepted),
    cameBy: "EMAIL",
  });
  // One product to choose, so that confirming makes real jobs.
  const { warehouseId } = JSON.parse(
    readFileSync(resolve(root, "output/local-test-data.json"), "utf8"),
  );
  write("finishedGoods/workflow:saveProduct", {
    warehouseId,
    sku: "MB-260",
    name: "Mailer box 260 × 180 × 60",
    unit: "ชิ้น",
    storageFormat: "PALLET",
    defaultQuantity: 1200,
    storageCondition: "Dry",
    customerLink: {
      action: "SET",
      customerId: call("sales/reads:get", { quotationId: accepted.quotationId })
        .customer.customerId,
    },
    draft: false,
  });
  const { orderId } = write("sales/orders:save", {
    orderId: order.orderId,
    expectedRevision: order.revision,
    poNumber: "PO-7781",
    cameBy: "EMAIL",
    lines: [
      {
        no: 1,
        kind: "PRODUCT",
        text: mailerLine.text,
        unit: "ใบ",
        quantity: { units: 12_000, scale: 0 },
        theirSatang: 400,
        deliveries: [
          { quantity: { units: 8000, scale: 0 }, wantedOn: day(13) },
          { quantity: { units: 4000, scale: 0 }, wantedOn: day(20) },
        ],
      },
    ],
  });
  // Now it waits for the Price setter and the Planner.
  write("sales/ordersQuestions:ask", {
    orderId,
    keys: ["price:1", `day:${day(13)}`, "make:1"],
  });
  // By phone, without a quotation: no price is known, and nobody is asked yet.
  write("sales/orders:create", {
    customerId: customer("Samut Prakan Foods"),
    cameBy: "PHONE",
    said: "Same tray as last year, please.",
    lines: [
      {
        kind: "PRODUCT",
        text: "Food tray 200 × 140 × 45 mm",
        unit: "ใบ",
        quantity: { units: 6000, scale: 0 },
        deliveries: [
          { quantity: { units: 6000, scale: 0 }, wantedOn: day(10) },
        ],
      },
    ],
  });
  console.log("Made two orders.");
}
const roles = none || asked.length > 0 ? asked : ROLES;
setRoles(roles);
console.log(
  roles.length > 0
    ? `The test user has ${roles.join(", ")}.`
    : "The test user has no role for quotations and orders.",
);
// The Planner has orders only, and the Cost maker quotations only.
if (roles.some((role) => role !== "SALES_PLANNER"))
  console.log("Open /sales/quotations.");
if (roles.some((role) => role !== "SALES_COST"))
  console.log("Open /sales/orders.");
