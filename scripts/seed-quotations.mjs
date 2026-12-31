#!/usr/bin/env node
/**
 * Quotations to open in the local app: the test user gets the roles named on
 * the command line, all four without one, and there is a quotation in most
 * states. Run it again with other roles to see the pages as somebody else.
 *
 *   pnpm dev:quotations
 *   pnpm dev:quotations SALES_COST
 *   pnpm dev:quotations none
 */
import { connectLocalSeed } from "./lib/local-seed.mjs";

const ROLES = ["SALES_CONTACT", "SALES_COST", "SALES_PRICE", "SALES_APPROVER"];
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
const cost = (quotation, line) =>
  write("sales/costs:save", {
    ...on(quotation),
    lines: [{ kind: "PRODUCT", unit: "ใบ", extras: [], ...line }],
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
  cost(request("Rayong Wiring Systems", mailer, true), mailerLine);

  const costed = cost(
    request("สยามที แพ็กเกจจิ้ง", { ...mailer, cameBy: "PHONE" }, true),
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
  write("sales/sending:send", { ...on(ready), way: "EMAIL" });
  console.log("Made four quotations.");
}
const roles = none || asked.length > 0 ? asked : ROLES;
setRoles(roles);
console.log(
  roles.length > 0
    ? `The test user has ${roles.join(", ")}. Open /sales/quotations.`
    : "The test user has no role for quotations.",
);
