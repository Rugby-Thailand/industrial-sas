<p align="center">
  <img src="docs/readme/hero.svg" width="100%" alt="Yongkit: warehouse and people operations in one workspace" />
</p>

<p align="center">
  <a href="https://github.com/Rugby-Thailand/industrial-sas/actions/workflows/quality.yml"><img alt="Planner quality" src="https://github.com/Rugby-Thailand/industrial-sas/actions/workflows/quality.yml/badge.svg?branch=main" /></a>
  <img alt="Next.js on Bun" src="https://img.shields.io/badge/Next.js-on%20Bun%201.4-0f172a?logo=nextdotjs" />
  <img alt="Convex" src="https://img.shields.io/badge/Convex-realtime%20backend-ee342f" />
  <img alt="Clerk" src="https://img.shields.io/badge/Clerk-organizations-6c47ff?logo=clerk" />
  <img alt="Thai and English" src="https://img.shields.io/badge/UI-Thai%20%C2%B7%20English-1d4ed8" />
</p>

**Yongkit** (โยงกิจ, said "yong-kit") is an industrial ERP. It brings
warehouse operations, purchasing, customers and HR into one workspace. You plan
buildings, floors and storage locations, then track finished goods from packing
to pallet placement, stacking, moves and job-ticket scanning. Purchase requests
go through approval to emailed orders and receiving, and each customer's LINE
group is linked to their record. Attendance, leave and payslips sit in the same
workspace.

<p align="center">
  <img src="https://github.com/Rugby-Thailand/industrial-sas/raw/readme-media/tour.webp" width="100%" alt="Product tour: the finished goods catalogue, a building in 2D and 3D, and the scanned job-ticket records" />
</p>

## What it does

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="https://github.com/Rugby-Thailand/industrial-sas/raw/readme-media/storage.webp" width="100%" alt="A warehouse floor plan showing pallet footprints, then the same floor in 3D, zoomed and rotated" />
      <h3>Plan storage in 2D and 3D</h3>
      Draw buildings, floors, zones and racks to scale. Every storage spot gets
      its own code and QR label. The 2D plan and the 3D scene share one model,
      so pallets show up in the same place in both.
    </td>
    <td width="50%" valign="top">
      <img src="https://github.com/Rugby-Thailand/industrial-sas/raw/readme-media/goods.webp" width="100%" alt="Searching the finished goods catalogue, then opening a pallet to see its exact rack position in 3D" />
      <h3>Track finished goods</h3>
      Products, batches, packing, pallets, stacking and moves, with per-unit
      totals that stay correct under retries. Search the catalogue and open any
      pallet to see its exact location in 3D.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="https://github.com/Rugby-Thailand/industrial-sas/raw/readme-media/scan.webp" width="100%" alt="On a phone: choosing a location, scanning both QR codes on a job ticket with the camera, and saving the ticket" />
      <h3>Scan job tickets on the floor</h3>
      Pick where you are, then point the phone at a job ticket. The camera reads
      the job number and product barcode, and the ticket is saved at that
      location.
    </td>
    <td width="50%" valign="top">
      <img src="https://github.com/Rugby-Thailand/industrial-sas/raw/readme-media/hr.webp" width="100%" alt="On a phone: today's clock-in and clock-out, leave balances, and a leave request with its charges previewed" />
      <h3>Run attendance and leave</h3>
      Staff clock in and out, check leave balances and request leave from their
      phone. HR reviews days, rosters, shifts and periods, then closes and
      exports a period.
    </td>
  </tr>
</table>

## How each module works

Each card below loops through one workflow with fictional data. Anything tagged
**Coming next** is planned and not in the app yet.

### Storage layouts

<p align="center"><img src="docs/readme/modules/storage.svg" width="100%" alt="A warehouse floor is drawn to scale, racks and floor spots appear in a 2D plan and a 3D view, spot A-03-12 gets a code and QR label, a pallet is placed there in both views, and zone occupancy rises from 64% to 67%. An aisle count check is marked as coming next" /></p>

Storage layouts turn each warehouse building into a measured map. You draw
floors, zones, racks and unavailable areas to scale, and every storage spot gets
a code and a printable QR label. The 2D plan and the 3D view come from one
model, so a pallet appears in the same place in both. Staff find any spot by
code or QR, and managers see how full each zone is without walking the floor.

- Draw buildings, floors, zones, racks (bay, level and slot) and unavailable
  areas to scale, then review and activate the layout.
- Every storage spot and exact rack position has a stable code and a printable
  QR label.
- Switch between the 2D plan and the 3D view of the same floor, with pallet
  footprints in both.
- Zone occupancy updates live as pallets are reserved, stored and moved.
- Access is set per warehouse: managers edit layouts, other staff view them.

**Coming next:** an aisle count check, where you scan each spot along an aisle
and see any mismatches.

### Finished goods

<p align="center"><img src="docs/readme/modules/goods.svg" width="100%" alt="A batch of 960 rice crackers is split into four pallets. One pallet is packed, labelled and stored at A-03-12, a second is stacked on top and opened in 3D, while the catalogue total, audit trail and inventory dashboard update. Low-stock alerts to purchasing are marked as coming next" /></p>

Finished goods follows stock from a production batch to an exact place in the
warehouse. A batch is split into labelled storage units such as pallets or
boxes, and each unit is stored, stacked or moved to a measured position. Every
change updates the per-unit totals in the same transaction and writes an audit
row, and a retried save never counts stock twice.

- Create products and batches, choose a packing format, and split each batch
  into storage units with their own QR labels.
- Store, stack and move pallets to exact positions. Footprint, height,
  collision and stack-level checks run before a pallet is placed.
- Search and filter the catalogue by name, SKU, lot or measurement, with live
  totals per counting unit.
- Open any pallet to see its exact location and stack level in 3D.
- Track stock age, late and soon-due jobs, and space use on the inventory
  dashboard.

**Coming next:** low-stock alerts that feed into purchasing.

### Job-ticket scanning

<p align="center"><img src="docs/readme/modules/scan.svg" width="100%" alt="On a phone, choosing Dock 2 · Bay 4, photographing job ticket JT-5521, reading both QR codes while AI fills the other fields, saving the ticket at that location and seeing it at the top of the scanned records, followed by a coming-next note to the customer's LINE group" /></p>

Staff on the floor pick where they are, then point a phone at the job ticket.
Yongkit reads the job number and product barcode from the ticket's QR codes,
fills the other fields from the photo, and saves the ticket at that location.
Every ticket is recorded where it was seen, without typing codes by hand.

- Choose the location by searching, scanning its label, or reading a label
  photo with AI. An unregistered location can be saved as text and set later.
- Add tickets with the barcode and QR camera, or with Photo AI, which reads
  both codes and fills part name, customer, quantity and dates for you to check.
- Save up to 50 tickets in one group, with a warning for repeated job numbers
  and barcodes.
- Ticket photos are stored in Cloudflare R2 with small thumbnails and blurred
  placeholders, so the records list loads fast.
- Search scanned records by code, AI search or a ticket photo, then correct a
  ticket, change its location, ship it out or return it to stock.

**Coming next:** a message to the customer's LINE group when one of their job
tickets is scanned.

### Purchasing

<p align="center"><img src="docs/readme/modules/purchasing.svg" width="100%" alt="Purchase request PR-0311 for 8,400 baht is routed to an approver by rule, approved in LINE (coming next), becomes purchase order PO-2291 emailed to the supplier's verified address, and is received in two deliveries against the order. Receipts that update warehouse stock are marked as coming next" /></p>

Staff raise purchase requests with line items and an estimated total, and each
request goes to the right approver by rule. Approved items become purchase
orders that are authorized, sent to the supplier and received against the
order. Every decision, revision and receipt is kept, so you can see who
approved what, what was ordered and what actually arrived.

- Purchase requests move from Draft to Awaiting approval, then to Approved,
  Returned for changes or Rejected.
- Approval rules match on department, category and total. Requests that match
  no rule go to the purchasing policy owner.
- Approved items become purchase orders with revisions. A revision above the
  approved amount needs the policy owner's re-approval.
- Authorized orders are emailed to the supplier's verified contact, or recorded
  as sent by hand.
- Each delivery is recorded against the order for its destination warehouse,
  including partial deliveries, corrections and items held for review.

**Coming next:** approving purchase requests from the staff LINE chat, and
receipts that update warehouse stock automatically.

### Customers and LINE groups

<p align="center"><img src="docs/readme/modules/customer-line.svg" width="100%" alt="The Yongkit bot joins the Siam Foods LINE group, staff link the group to the customer, a member asks about order 1187, a reply is drafted from the customer's stored chili paste pallets (coming next), staff approve it, and the reply appears in the group" /></p>

Yongkit keeps one directory of the customers you make and deliver for, and
shows each customer's stored pallets and storage zones. Your company's LINE
Official Account bot is invited once into each customer company's LINE group,
and staff link that group to the right customer. Members ask by mentioning the
bot, and staff review and approve every reply before it is sent. Replies are
visible to the whole group, so orders, invoices and restricted details stay out.

- Customer directory with codes, registered names, tax IDs, delivery addresses
  and contacts, plus archive and restore.
- Names read from job tickets that match no customer go to a review queue with
  suggested matches, and can be saved as aliases for later tickets.
- Each customer page shows its job tickets, linked products, stored pallets and
  storage zones.
- New bot joins wait for staff review. Staff link each group to a customer and
  can pause, resume or disconnect it later.
- Questions arrive in a staff inbox, and each reply goes out only after staff
  confirm the whole group may see it.

**Coming next:** replies drafted from the customer's live stock for staff to
check and approve.

### Attendance, leave and pay

<p align="center"><img src="docs/readme/modules/attendance.svg" width="100%" alt="A worker clocks in on the phone, a day with a missing clock-out is corrected and certified, a day of annual leave is previewed and approved, HR closes the period, downloads the CSV and publishes payslips. Leave in the staff LINE chat and payroll calculation are marked as coming next" /></p>

Staff clock in and out on their phone against their planned shift. Days that
need attention, such as a missing clock-out or unplanned work, are flagged, and
staff fix them with correction requests that a supervisor certifies or
returns. When every day is ready, HR closes the period and exports it, so pay
is based on checked attendance.

- "My day" shows today's planned shift with Clock in and Clock out. Each day is
  Ready, Needs review, In progress or Upcoming, with the reason for review.
- Correction requests keep the original records and move from Pending to
  Certified or Returned.
- Leave requests preview the charged days, paid days and pay before they are
  sent. Balances count only scheduled working days.
- HR builds fixed shifts and a monthly roster, closes attendance periods as
  numbered versions, and downloads each version as a CSV recorded in the audit
  history.
- HR imports payslips from a payroll CSV and one PDF per employee, then
  publishes them. Staff see amounts only after they verify their account.

**Coming next:** working out pay inside Yongkit from the closed period, so
payslips no longer need to be imported, and checking your leave in the staff
LINE chat.

Also included: an inventory dashboard, AI Search, organization roles and
warehouse-level access.

## How it fits together

```mermaid
flowchart LR
  user(["Browser or phone<br/>Thai · English"])
  subgraph vercel["Vercel"]
    next["Next.js app<br/>running on Bun"]
  end
  fns["Convex functions<br/>tenant queries and mutations<br/>authorization · idempotency · audit"]
  db[("Convex database<br/>documents, projections<br/>and search indexes")]
  clerk["Clerk<br/>users and organizations"]
  files["Cloudflare R2<br/>job-ticket photos"]
  ai["OpenRouter<br/>AI Search"]
  line["LINE<br/>customer and staff bots"]

  user -->|pages| next
  user <-->|realtime queries and mutations| fns
  user -->|sign in| clerk
  user -->|photo upload and view| files
  next -->|AI Search route| fns
  clerk -.->|JWT · webhooks| fns
  fns --> db
  fns -->|signed links| files
  fns --> ai
  fns <--> line
```

Every finished-goods and storage-layout write goes through a tenant mutation
that checks the organization and warehouse, records an audit row and an
idempotency receipt, and updates totals, occupancy and search in the same
transaction. The [module map](docs/architecture/module-map.md) shows where a
change belongs.

### The warehouse model

```mermaid
flowchart LR
  W["Warehouse"] --> B["Building"] --> F["Floor"] --> Z["Storage spot<br/>code and QR"]
  P["Product"] --> BA["Batch"] --> U["Packed units"] --> PL["Pallet"]
  PL -->|placed or stacked at| Z
  J["Job ticket"] -->|saved at| Z
```

### A pallet from scan to shelf

```mermaid
sequenceDiagram
  autonumber
  actor S as Warehouse staff
  participant A as Yongkit
  participant C as Convex
  S->>A: Scan the package label QR
  A->>C: Resolve the code
  C-->>A: Product, batch and pallet
  A->>C: Ask for a location
  C-->>A: Suggested zone with free space
  S->>A: Scan the location QR at the shelf
  A->>C: Verify the destination, then confirm stored
  C-->>A: Stored. Totals and occupancy update live
```

## Quick start

You need Node.js 24 and pnpm 10.33.2. Pinned Bun installs itself.

Working in a linked Git worktree? Run `pnpm worktree:setup` first. It links the
env files, installs dependencies and pinned Bun, and gives the worktree its own
ports and local Convex data.

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local   # then fill in the Clerk values
pnpm exec convex dev --once  # first time only: choose to run Convex locally
pnpm dev                     # wait for "[dev] Ready: http://localhost:<port>"
```

In a second terminal:

```sh
pnpm dev:seed --hr           # local demo warehouse and HR fixtures
pnpm dev:login               # opens the app signed in as the shared test user
```

In the main checkout, seeding needs `ALLOW_LOCAL_TEST_SEED=true` in both
`.env.local` and the local Convex deployment. Worktrees turn it on for you. The details are in [Development](docs/operations/development.md).

## Checks

| When             | Run                                                    |
| ---------------- | ------------------------------------------------------ |
| After each edit  | `pnpm check:fast`, which checks only the changed files |
| Before a release | `pnpm check`, `pnpm build` and `pnpm audit:prod`       |
| Camera scanning  | A check on a real device                               |

## Shipping

```mermaid
flowchart LR
  PR["Pull request<br/>or push to main"] --> V["Validate<br/>static · contracts"]
  PR --> T["Tests<br/>3 shards"]
  PR --> BR["Browser (smoke)"]
  PR -.->|pull requests only| DR["Dependency review"]
  V & T & BR & DR --> CK{"check"}
  CK -->|on main| DP["Deploy production<br/>convex deploy + Vercel build"]
  DP --> PROD(["Production"])
```

`check` and CodeQL gate merges. A merge to `main` runs the suite again, then
deploys Convex and Next.js together in one Vercel production build. See
[CI/CD, merging and deployment](docs/operations/ci-cd.md).

## Go deeper

| Topic                                                            | Read                                                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Where a change belongs, import rules, command policies, HR sizes | [Module map](docs/architecture/module-map.md)                                                                      |
| UI components and colours                                        | [Component lookup](docs/design/component-lookup.md), [Colours](docs/design/colors.md)                              |
| Setup, typecheck, Next.js on Bun                                 | [Development](docs/operations/development.md), [Bun runtime](docs/operations/bun-runtime.md)                       |
| CI, merging, deployment and telemetry                            | [CI/CD](docs/operations/ci-cd.md)                                                                                  |
| AI Search request path                                           | [AI Search](docs/operations/ai-search.md)                                                                          |
| Summaries, catalogue paging and occupancy                        | [Inventory reads](docs/operations/inventory-reads.md), [Zone occupancy](docs/operations/storage-zone-occupancy.md) |
| HR                                                               | [HR foundation](docs/operations/hr-foundation.md)                                                                  |
| Photo storage                                                    | [File storage](docs/operations/file-storage-operations.md)                                                         |
| Thai how-to videos for staff                                     | [How-to videos](docs/operations/how-to-videos.md)                                                                  |
| Contributor and agent rules                                      | [AGENTS.md](AGENTS.md)                                                                                             |

The demo clips above use fictional data and are recorded with
[`scripts/readme-assets`](scripts/readme-assets). The module cards are built
with `pnpm readme:modules`.
