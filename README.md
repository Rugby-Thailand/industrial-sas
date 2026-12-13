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
warehouse operations and HR into one workspace. You plan buildings, floors and
storage locations, then track finished goods from packing to pallet placement,
stacking, moves and job-ticket scanning. Attendance, leave and payslips sit in
the same workspace.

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

<p align="center">
  <img src="docs/readme/modules.svg" width="100%" alt="Animated walkthroughs: a pallet moves into storage spot A-03-12 and zone occupancy rises; a batch is packed box by box onto pallet P-0142; a phone scans both QR codes on a job ticket and saves it at Dock 2; a purchase request is approved from LINE, ordered and received; a customer asks in their LINE group and staff approve the reply before it sends; an employee clocks in, the week's days are reviewed and the period is closed and exported" />
</p>

Also included: an inventory dashboard, customers with LINE groups, purchase
requests and orders, AI Search, organization roles and warehouse-level access.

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
| Contributor and agent rules                                      | [AGENTS.md](AGENTS.md)                                                                                             |

The demo clips above use fictional data and are recorded with
[`scripts/readme-assets`](scripts/readme-assets).
