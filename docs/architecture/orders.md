# The customer's orders

The server of the orders is in `convex/sales/orders*.ts`, the pure rules in `convex/model/sales/orders.ts`, `orderSums.ts` (credit limit, deposit) and `orderChange.ts` (what a change does to the jobs). An order comes from an accepted [quotation](quotations.md) or is typed. The server compares it with what we quoted or sold before. **Each difference is one question to one role.** With no open question Customer contact confirms it, and the pallet jobs are made. Units are as with quotations: satang, `E4`, `Bps`, `{ units, scale }`, ISO days.

## Roles

| Role (key)                         | Right                     | Step      | In an order                                                               |
| ---------------------------------- | ------------------------- | --------- | ------------------------------------------------------------------------- |
| Customer contact (`SALES_CONTACT`) | `sales.quotation.contact` | `CONTACT` | Writes it, asks, confirms, says what the customer answered                |
| Price setter (`SALES_PRICE`)       | `sales.quotation.price`   | `PRICE`   | Answers questions about prices                                            |
| Planner (`SALES_PLANNER`)          | `sales.order.plan`        | `PLAN`    | Answers questions about days and how it is made. **Gets no money at all** |
| Price approver (`SALES_APPROVER`)  | `sales.quotation.approve` | `APPROVE` | Sets credit limits; answers a low price, the limit and a smaller deposit  |

Nobody has the Planner's role after a deploy; an administrator gives it in Access (feature `quotations`, action `planDeliveries`). The Cost maker has no part in an order. One person may have several roles.

## Statuses

| Status    | `group`   | Meaning                                                                                                          |
| --------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| `CHECK`   | `OPEN`    | Written down, compared, asked and answered                                                                       |
| `SENT`    | `OPEN`    | Confirmed. We kept something they wrote otherwise, so the work waits for their yes                               |
| `DEPOSIT` | `OPEN`    | Agreed. The jobs wait until the deposit came                                                                     |
| `RUNNING` | `RUNNING` | The jobs are made. `agreement` is `NOT_NEEDED`, `AGREED` or `STARTED_ANYWAY`. It stays so while a change is made |
| `CLOSED`  | `DONE`    | Over. `closed{because, at}`: `ALL_ARRIVED` by itself, `REST_CLOSED` by hand. `list {group: "DONE"}` finds it     |
| `DROPPED` | `DONE`    | Not an order after all; its quotation is `ACCEPTED` again                                                        |

`agreement` is `WAITING` while the status is `SENT`.

## Questions

| `kind`          | `step`    | Asked when                                                                                                                                       | Carries                                                    | Choices of the role                               | Customer contact |
| --------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------- | ---------------- |
| `PRICE_DIFFERS` | `PRICE`   | They wrote another price than we know                                                                                                            | `price{theirSatang, ourSatang, from}`                      | `TAKE`, `KEEP`, `OTHER` + `eachSatang`            | `KEEP`           |
| `PRICE_NEEDED`  | `PRICE`   | No price known, the quotation ran out, its discount was for another number, at least twice the pieces, or Customer contact asked for a new price | `price`, each part only when there is one                  | `TAKE` (theirs), `KEEP` (ours), `OTHER`           | —                |
| `NEW_ITEM`      | `CONTACT` | Not in the quotation, but sold or offered to them before                                                                                         | `price{ourSatang, from}`                                   | `KEEP`; the Price setter also `OTHER`             | `KEEP`           |
| `DISCOUNT`      | `PRICE`   | The quotation had a discount on the whole, and the order is another                                                                              | `discount`                                                 | `KEEP`, `OTHER` + `discount` (`value: 0` is none) | —                |
| `DAY`           | `PLAN`    | They wrote a day before the quoted one, or their first day is later than it. One question for each day                                           | `day{theirs, ours}`                                        | `TAKE`, `KEEP`, `OTHER` + `on`                    | `KEEP`           |
| `DAYS`          | `PLAN`    | Customer contact asked if all days are possible                                                                                                  |                                                            | `KEEP` (yes), `OTHER` + `days[{delivery, on}]`    | —                |
| `MAKE`          | `PLAN`    | An item is no product of ours yet (`NO_PRODUCT`), or its product has no pieces per pallet (`NO_PIECES_PER_PALLET`)                               | `reason`                                                   | `OTHER` + `productId?, perPallet?`, `NO_JOB`      | —                |
| `LOW_PRICE`     | `APPROVE` | The profit of the whole order is under the low-price limit. Asks itself                                                                          | `own?`, see below                                          | `ALLOW`, `REFUSE` + `words`                       | not told         |
| `CREDIT`        | `APPROVE` | With this order the customer owes more than their credit limit                                                                                   | `credit{limitSatang, owedSatang, totalSatang, overSatang}` | `ALLOW`, `DEPOSIT` + `depositBps?`                | `DEPOSIT`        |

- `key` names a question (`price:1`, `day:2027-01-13`, `make:2`, `discount`, `days`, `lowPrice`, `credit`); the number is the line's `no`.
- `state` is `NEW` (with Customer contact, who answers it or asks), `ASKED` (with its role) or `ANSWERED`. A role may also answer a `NEW` one.
- An answer counts for what was asked. When the price, number, day or product behind it changes, the question is open again. Other answers stay.
- `choices` in `ordersReads.get` is what this person may answer now. Show buttons by it, and by `actions` for the order as a whole.

## The credit limit

- One optional sum for each customer, with VAT. Without it nothing is asked. `0` asks about every order. Only the Price approver reads and sets it, and every change is kept (`salesCreditLimits`).
- **What counts as owed**: the whole total, with VAT, of the customer's other confirmed orders (`SENT`, `DEPOSIT`, `RUNNING`) that are not closed. Of an order that is changed, the larger of what is agreed and what is confirmed. A deposit that came is not taken off. The app has no invoices and no payments: `owedBy` in `ordersSums.ts` is the one place where they go later.
- Over the limit, the order asks `CREDIT`. The Price approver lets it go (`ALLOW`) or wants a deposit first: 30% (`DEPOSIT_BPS`), or their own `depositBps`. Customer contact may choose the 30% without asking. A deposit is never less than the one already agreed.
- An answer counts for every total up to the one it was given for. Only a bigger order asks again: not a smaller one, and not when another order comes after it. It is asked once every item has a price.
- `confirm` looks at the limit once more. If another order took the room meanwhile, it answers `QUESTIONS_OPEN` and the question is on the page.
- Everyone who sees prices gets the numbers of the question, as drawn. The Planner only sees `open: [{step: "APPROVE", count}]`.

## A low price in an order

- The rule is the one of a [quotation](quotations.md): the profit of the whole order against `sales.settings`, for exactly these prices, costs, discounts and numbers. An item without a cost counts in the total and not in the profit. An order of which no cost is known asks nobody.
- An order exactly as quoted does not ask: the quotation had its yes, or needed none.
- Nobody says `ALLOW` to a price they made themselves (`own: true`, refusal `OWN_LOW_PRICE`), unless they are the only Price approver. `REFUSE` puts it back to the Price setter with `words`.
- Who may not see profit is never told: the question is not in `questions`, its key answers `QUESTION_IS_GONE`, `open` says `PRICE`, and history has no line of it.

## The deposit

- It is `depositBps` of the terms, or what was answered to `CREDIT`. With one, `confirm`, `agree` and `startAnyway` from `SENT` end in `DEPOSIT` and no job is made.
- `ordersDeposit.came` writes down money. When all of it came, the jobs are made in the same step. If a job is not possible the money stays written down and the order waits; `startAnyway` then says why.
- `startAnyway` from `DEPOSIT` starts before anything came, and the history says so. It answers `DEPOSIT_NEEDS_YES` when less than agreed came, or when the deposit was the way past the credit limit. Then `askLess` asks the Price approver and `answerLess {yes}` starts it.
- `ordersReads.get` has `deposit{dueSatang, cameSatang, complete, needsYes, ask?, came[]}` for who sees prices. A mistake is taken back with `takeBack`; its line stays with `takenBack`.

## Changing a running order

- `ordersChange.start` makes the next version while **the order keeps running as agreed**. The order has `change{status, versionNo}` then. The change goes through `CHECK`, `SENT` and `DEPOSIT` with the functions of a new order: `save`, `ask`, `answer`, `confirm`, `agree` and so on, all with the same `orderId`.
- `get {orderId}` is what is agreed, without questions, and with no action but `deposit`. `get {orderId, versionNo: change.versionNo}` is the change with its `questions` and `actions`. In a row, `open` is what the change waits for; the rest is what is agreed.
- Send all lines and deliveries with their `no`, and `wantedOn` = the `on` they have. Send `theirSatang` only when they name a price now, or an old difference is asked again.
- Asked is only what is changed: another day than agreed, a new delivery before the first agreed day, another price, a new item, at least twice the pieces. `LOW_PRICE` and `CREDIT` only when the prices are others or the total is bigger.
- An item cannot get fewer pieces than are packed or sent: `LESS_THAN_PACKED`, with `packed`. `start`, `save` and `confirm` look at it, as more may be packed meanwhile.
- `ordersChange.work` says before confirming what happens to the jobs. A day that stays leaves its job alone. A job whose day went takes a new day before a job is added. Jobs without a day in the change are closed, never one with something packed.
- **A job somebody changed on the Jobs page** is in `work` with `byHand{told, cancelled, rev}`: `told` is what the order said last, `now` what is there. `confirm` (`agree`, `startAnyway`) answers `JOB_CHANGED_BY_HAND` until it gets `jobsSeen: [{jobId, rev}]` for each of them. Jobs the change does not touch are not looked at.
- Agreed: the version is the order's, the jobs change in the same step or not at all, and history has `CHANGE_APPLIED` and `JOBS_CHANGED`.
- `ordersChange.giveUp` leaves everything as it was. The version keeps its number, with `givenUp`.

## Closing

- **By itself**, when each item with a job has left in full and, where the warehouse wants a word on arrivals (`flow.arrive: "must"`), somebody said that the truck arrived. Items without a job do not hold it back. Not while a change is open.
- **The rest by hand**: `ordersClose.rest` gives for each item `ordered, sent, here, toMake, noJob`. `closeRest` takes the items to close, for each the `here` that was shown and, when it is not 0, `made`: `KEEP` (they still get these) or `FREE` (anybody may have them; the pallets keep their place and sticker). Send all items for the whole order.
- That is a new version with the smaller numbers, at the same prices and with the whole discount in full. Nothing is asked. When nothing stays there is no new version, and the order is `CLOSED`.
- With `KEEP` it runs on until those boxes left. An order with only items without a job is closed by naming all of them.
- **Nobody opens a closed order by hand.** Its jobs are ended and the boxes may be with others, so more pieces are a new order. It runs again by itself when a truck is taken back or something comes back to its jobs (`OPENED_AGAIN`).
- Stock tells the order through `stock/ordersTold.ts`, after its own change is saved. Work on the floor never waits for an order and never fails because of one.

## Two numbers against stale pages

- `revision` counts saves of the order. Every function marked • sends it as `expectedRevision`.
- Each question has its own `revision`, sent as `expectedRevision` with `answer` and `reopen`. Two people who answer different questions are never in each other's way, nor in the way of an open page.
- `answers` counts everything that happened to the questions. Only `confirm` sends it, as `expectedAnswers`: who confirms has seen all answers.

## Changing something

Everything is under `api.sales`, and all take `requestId`. Those marked • take `orderId` and `expectedRevision`, those marked ◦ only `orderId`. All are for `CONTACT`, except `answer`, `reopen`, `answerLess` and `creditLimits`. "From" is the status of the change while there is one.

| Function                        | From                 | Arguments besides                                                             | Then                                                                                            |
| ------------------------------- | -------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `orders.create`                 |                      | `customerId, poNumber?, cameBy?, said?, lines[]`                              | `CHECK`                                                                                         |
| `orders.fromQuotation`          |                      | `quotationId, expectedRevision` (of the quotation, `ACCEPTED`), `cameBy?`     | `CHECK`, filled as it was accepted; the quotation is `ORDERED`                                  |
| `orders.save` •                 | `CHECK`              | `poNumber?, cameBy?, said?, lines[]`: all of it, what is left out goes away   | same                                                                                            |
| `orders.drop` •                 | `CHECK`              |                                                                               | `DROPPED`                                                                                       |
| `ordersQuestions.ask` ◦         | `CHECK`              | `keys?`; without them, all `NEW` ones that this person cannot decide          | `ASKED`                                                                                         |
| `ordersQuestions.askNewPrice` ◦ | `CHECK`              | `line`                                                                        | A `PRICE_NEEDED`                                                                                |
| `ordersQuestions.askDays` ◦     | `CHECK`              |                                                                               | A `DAYS`, asked again by itself when a day changes                                              |
| `ordersQuestions.answer` ◦      | `CHECK`              | `key, expectedRevision` (of the question)`, choice` and what the choice needs | `ANSWERED`; also changes an earlier answer                                                      |
| `ordersQuestions.reopen` ◦      | `CHECK`              | `key, expectedRevision`                                                       | Open again. By `CONTACT` or the role of the question                                            |
| `ordersConfirm.confirm` •       | `CHECK`              | `expectedAnswers, way: LINE, EMAIL or PRINT, jobsSeen?`                       | `RUNNING` with its jobs, `DEPOSIT`, or `SENT` when `differs` is not empty                       |
| `ordersConfirm.agree` •         | `SENT`               | `versionNo, name?, jobsSeen?`                                                 | `RUNNING` with its jobs, or `DEPOSIT`. Also later, after `startAnyway`                          |
| `ordersConfirm.startAnyway` •   | `SENT`, `DEPOSIT`    | `jobsSeen?`                                                                   | `RUNNING` with its jobs, before they agreed or paid; from `SENT` with a deposit first `DEPOSIT` |
| `ordersConfirm.refuseOrder` •   | `SENT`, `DEPOSIT`    | `versionNo, name?, message?`                                                  | `CHECK`, `versionNo` + 1; what they refused is open again                                       |
| `ordersDeposit.came` •          | `DEPOSIT`, `RUNNING` | `amountSatang, on, way, note?`                                                | With all of it: `RUNNING` with its jobs                                                         |
| `ordersDeposit.takeBack` •      | `DEPOSIT`, `RUNNING` | `depositId`                                                                   | same                                                                                            |
| `ordersDeposit.askLess` •       | `DEPOSIT`            | `reason?`                                                                     | The Price approver is asked                                                                     |
| `ordersDeposit.answerLess` •    | `DEPOSIT`            | `yes, words?`. For `APPROVE`                                                  | `RUNNING` with its jobs, or `DEPOSIT` still                                                     |
| `ordersChange.start` •          | `RUNNING`            | as `orders.save`                                                              | `changing: CHECK`, the next `versionNo`                                                         |
| `ordersChange.giveUp` •         | a change             |                                                                               | `RUNNING` as agreed, or `CLOSED` when all has arrived                                           |
| `ordersClose.closeRest` •       | `RUNNING`            | `lines: [{line, here, made?: KEEP or FREE}], way`                             | `RUNNING` with less, or `CLOSED`                                                                |
| `ordersFiles.start`             | not `DROPPED`        | `orderId, title, contentType, size` (no `requestId`)                          | `uploadUrl`, then `finish`                                                                      |
| `ordersFiles.finish` ◦          | not `DROPPED`        | `documentId`                                                                  | same                                                                                            |
| `ordersFiles.remove` ◦          | not `DROPPED`        | `documentId`                                                                  | same                                                                                            |

- A line is `{no?, kind: PRODUCT or TEXT, productId?, text, unit, quantity, theirSatang?, deliveries: [{no?, quantity, wantedOn?, place?}]}`. Send back the `no` of a line and of a delivery that were there; leave it out for a new one. Numbers are never used twice.
- `theirSatang` is the price each on their paper, `wantedOn` the day they wrote. **Leave them out when they did not say.** Nothing fills in a day. Pieces that no delivery has come back as `later`.
- `fromQuotation` gives a day only when the quotation promises one. An accepted answer that came by the customer's link gives `cameBy: LINK`.
- `confirm` does not send anything: it records how it went out. LINE comes with part S4.

- `creditLimits.set {requestId, customerId, limitSatang or null, expectedVersion}` is for `APPROVE` and answers like other master data (`{written, documentId}` or `{written: false, error}`). Orders and changes in `CHECK` ask again by themselves.

- `actions` has `save`, `ask` (also for `askNewPrice` and `askDays`), `confirm`, `drop`, `agree`, `refuse` (`refuseOrder`), `startAnyway`, `deposit` (`came` and `takeBack`), `askLess`, `answerLess`, `change`, `giveUp` and `closeRest`.

**The answer.** `{ok: true, orderId, revision, answers, status, changing?, versionNo, replayed}`, or `{ok: false, code, field?, reason?, packed?, changedBy?}`. `changing` is the status of the change while there is one; `versionNo` is the one that was worked on. The same `requestId` again gives the first answer with `replayed: true`.

| `code`                                                          | Meaning                                                                                                                                                   |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERSION_CONFLICT`                                              | Somebody saved or answered first (`changedBy`); with `field: answers`, there are answers the page did not show                                            |
| `STEP_IS_OVER`, `NOT_FOUND`                                     | Past this step; not there or in another organization                                                                                                      |
| `QUESTIONS_OPEN`                                                | Cannot confirm yet. Also when a product was taken out of use since: that question is on the page then                                                     |
| `QUESTION_IS_GONE`                                              | The question is no longer asked, or is not this person's to know of                                                                                       |
| `CHOICE_NOT_YOURS`                                              | Not one of `choices`                                                                                                                                      |
| `FIELD_INVALID`                                                 | `field` says which: `lines.0.deliveries.1.wantedOn`, `eachSatang`, `on`, `days`, `productId`, `perPallet`                                                 |
| `MORE_THAN_ORDERED`                                             | The deliveries of `field` add up to more than the item                                                                                                    |
| `JOB_NOT_POSSIBLE`                                              | No job was made. `field` is the line, `reason` the stock's code, such as `DATE_INVALID` or `JOB_TOO_MANY_PALLETS`                                         |
| `WAREHOUSE_NOT_YOURS`                                           | Who confirms has no access to the warehouse of `field`'s product                                                                                          |
| `LESS_THAN_PACKED`                                              | `packed` pieces of `field` are packed or sent; a change cannot go under that                                                                              |
| `JOB_CHANGED_BY_HAND`                                           | Show `ordersChange.work` and send `jobsSeen`                                                                                                              |
| `MADE_SINCE`, `SAY_WHAT_WITH_MADE`                              | Closing: `packed` are made and here now, not the `here` that was sent; or `made` is missing                                                               |
| `BOXES_NOT_FREE`                                                | Closing: `reason` is `PALLET_BOOKED` (planned or on a truck), `PALLET_ON_THE_WAY`, `PALLET_IS_SHARED` (with another job) or `TOO_MANY_PALLETS` (over 200) |
| `NOTHING_LEFT`                                                  | Closing: nothing of these items is still to come                                                                                                          |
| `OWN_LOW_PRICE`                                                 | They made this price themselves                                                                                                                           |
| `DEPOSIT_NEEDS_YES`, `TOO_MANY_DEPOSITS`                        | See [the deposit](#the-deposit)                                                                                                                           |
| `LINE_MISSING`, `NO_DAYS`, `CUSTOMER_ARCHIVED`                  | Nothing to confirm; no day to ask about; choose an active customer                                                                                        |
| `TOO_MANY_LINES`, `TOO_MANY_DELIVERIES`, `TOO_LARGE`            | More than `ORDER_LIMITS.lines`, more than 60 deliveries in one order, or a sum that is too large                                                          |
| `TOO_MANY_FILES`, `UPLOAD_EXPIRED`, `REQUEST_ARGUMENT_CONFLICT` | As with quotations                                                                                                                                        |

## Reading

| Function                                      | Who     | Answer                                                                                                                                  |
| --------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `ordersReads.waiting {}`                      | any     | `{orders: (row + waitsSince)[], more}`: one list for all my roles, the longest wait first, at most 50                                   |
| `ordersReads.waitingCount {}`                 | any     | `{count, more}` for Home                                                                                                                |
| `ordersReads.list {group, pageSize, cursor?}` | any     | `{orders: row[], cursor?}`, without what waits for me                                                                                   |
| `ordersReads.find {text}`                     | any     | `row[]`, at most 20, by the start of our number, theirs, or the customer's name                                                         |
| `ordersReads.get {orderId, versionNo?}`       | any     | One order in full, or `null`. An older version has no `actions` and no `questions`; for a change see [above](#changing-a-running-order) |
| `ordersReads.history {orderId, cursor?}`      | any     | `{events, cursor?}`, the newest first                                                                                                   |
| `ordersReads.people {at}`                     | any     | `[{step, names, more}]`                                                                                                                 |
| `ordersReads.products {customerId}`           | any     | `{products: [{productId, sku, name, unit, perPallet or null}], more}` for the choice of a product                                       |
| `ordersReads.known {customerId, today}`       | CONTACT | What they bought or were offered before: `{kind, productId?, text, unit, quantity, paysSatang, from, ask}[]`                            |
| `ordersChange.work {orderId}`                 | any     | `null` without a change, or `{refused?, jobs: [{kind: ADD, CHANGE or CLOSE, line, jobId?, number, now?, will?, byHand?}]}`              |
| `ordersClose.rest {orderId}`                  | any     | `null` unless it runs, or `{line, text, unit, ordered, sent, here, toMake, noJob}[]`, in pieces                                         |
| `creditLimits.get {customerId}`               | APPROVE | `{limitSatang or null, version, owedSatang, orders, more, changes: [{limitSatang, by, at}]}`                                            |
| `ordersFiles.sign {orderId, documentIds}`     | any     | Links; an empty list for the Planner                                                                                                    |

A row is `{orderId, number, status, versionNo, updatedAt, customer, poNumber?, quotation?, items (3 at most), moreItems, open: [{step, count}], change?, agreement?, totalSatang?}`.

## Who gets what

A part somebody may not have is **not in the answer at all**, and is not read from its table.

| Part of `ordersReads.get`                                                                                                                                                             | Planner                    | Customer contact | Price setter, approver |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------- | ---------------------- |
| `number, status, revision, answers, customer, quotation, poNumber, cameBy, agreement, contact, change, closed, actions, versions, lines` (with `deliveries`, `later`, `make`), `jobs` | yes                        | yes              | yes                    |
| `questions`                                                                                                                                                                           | `DAY`, `DAYS`, `MAKE` only | yes              | yes                    |
| `differs.days`                                                                                                                                                                        | yes                        | yes              | yes                    |
| `differs.prices`, `offer{lines, said, discount, terms, money, paper, files}`, `deposit`, `totalSatang` in a row                                                                       | never                      | yes              | yes                    |
| `LOW_PRICE` in `questions` and history, `costs`, `profit`                                                                                                                             | never                      | never            | yes                    |

- In the history the Planner gets no line about a price or a file, and nobody's own words (`text`).
- Files of an order show prices, so they are not on the customer's page. They are customer documents with the state `SALES`, which only `convex/sales` opens.
- New kinds of a line in the history: `DEPOSIT_CAME`, `DEPOSIT_TAKEN_BACK`, `LESS_DEPOSIT_ASKED`, `LESS_DEPOSIT_ALLOWED`, `LESS_DEPOSIT_REFUSED` (none of them for the Planner), `STARTED_BEFORE_DEPOSIT`, `CHANGE_STARTED`, `CHANGE_APPLIED`, `CHANGE_GIVEN_UP`, `JOBS_CHANGED`, `REST_CLOSED` (with `pieces` that were freed), `CLOSED`, `OPENED_AGAIN`.
- `offer.lines[].price` is missing until somebody says a price; the sum counts it as 0. Say that the total is not whole yet.
- The Planner's `open` counts say that a price question exists, never what it is.
- `tests/integration/sales-order-who-sees-what.integration.test.ts` reads every answer as each role, at every step. Add a new read there.

## The jobs

- `ordersWork.ts` makes one job for each line and day, and one without a day for `later` and for deliveries without one (`deliveryOn: null`). Two deliveries of a line on one day are one job.
- All jobs or none: each is checked with the stock's `jobProblem` before the first write. Later calls make no second job.
- Numbers are `SO-0388-1` and up. A job has `source: ORDER` and `orderId`; `salesOrderJobs` is the way back, by line and day.
- A `TEXT` line makes no job. A `PRODUCT` line needs a product with pieces per pallet, or the Planner's `NO_JOB`.
- The job goes to the product's own warehouse. Who confirms needs access to it, and no right on the Jobs page.

## Rules to keep

- Everything that changes an order ends in `judgeOrder` and `writeOrder` (`ordersContent.ts`), so no question can be forgotten. A write goes through `runOrderCommand` or `changeOrder` (`ordersShared.ts`).
- No price is in `salesOrders`, `salesOrderLines` or `salesOrderDeliveries`. Prices are in `salesOrderPrices` and `salesOrderSums`, costs in `salesOrderCosts`.
- A confirmed version never changes. The next change copies it.
- Lines and deliveries keep their `no` in every version. Jobs, questions and answers go by it.

- A change of a running order is worked on through `atWork(order)`, a view with the change on top, and `saveOrder` writes it back into `order.change` until it is agreed. Never patch `salesOrders` yourself.
- The questions of what is agreed are kept under `old:` keys during a change. Read them with `readOldQuestions`.
- What a customer's order does to the stock goes through `convex/stock` (`addJob`, `changeJob`, `finishJob`, `freePallets`), so the book, the plans and the floor lists follow.

## Where the next parts join

| Part                              | Where                                                                                                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new question                    | A kind in `QUESTIONS` with its `step` and `money`, its choices in `choicesFor`, its rule in `compareOrder`, its facts in `OrderFacts`, read in `judgeOrder`     |
| From stock, make when needed (O3) | `planWork` in `ordersWork.ts` decides what becomes a job. `planChange` (`ordersChangeWork.ts`), `rest` and `allArrived` have to count what comes from stock too |
| Send some of it, a day later (O3) | Give a delivery its `on`, and move its job with `changeJob`; `salesOrderJobs` finds it, and `deliveryOn` there is what the order told the job last              |
| Stock tells an order (O3)         | One hook: `internal.sales.ordersClosing.follow`                                                                                                                 |
| Invoices and payments             | `owedBy` in `ordersSums.ts`                                                                                                                                     |
