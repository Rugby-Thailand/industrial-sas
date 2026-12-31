# The customer's orders

The server of the orders is in `convex/sales/orders*.ts`, the pure rules in `convex/model/sales/orders.ts`. An order comes from an accepted [quotation](quotations.md) or is typed. The server compares it with what we quoted or sold before. **Each difference is one question to one role.** With no open question Customer contact confirms it, and the pallet jobs are made. Units are as with quotations: satang, `E4`, `Bps`, `{ units, scale }`, ISO days.

## Roles

| Role (key)                         | Right                     | Step      | In an order                                                               |
| ---------------------------------- | ------------------------- | --------- | ------------------------------------------------------------------------- |
| Customer contact (`SALES_CONTACT`) | `sales.quotation.contact` | `CONTACT` | Writes it, asks, confirms, says what the customer answered                |
| Price setter (`SALES_PRICE`)       | `sales.quotation.price`   | `PRICE`   | Answers questions about prices                                            |
| Planner (`SALES_PLANNER`)          | `sales.order.plan`        | `PLAN`    | Answers questions about days and how it is made. **Gets no money at all** |
| Price approver (`SALES_APPROVER`)  | `sales.quotation.approve` | `APPROVE` | Only looks, until the credit limit (O4)                                   |

Nobody has the Planner's role after a deploy; an administrator gives it in Access (feature `quotations`, action `planDeliveries`). The Cost maker has no part in an order. One person may have several roles.

## Statuses

| Status    | `group`   | Meaning                                                                            |
| --------- | --------- | ---------------------------------------------------------------------------------- |
| `CHECK`   | `OPEN`    | Written down, compared, asked and answered                                         |
| `SENT`    | `OPEN`    | Confirmed. We kept something they wrote otherwise, so the work waits for their yes |
| `RUNNING` | `RUNNING` | The jobs are made. `agreement` is `NOT_NEEDED`, `AGREED` or `STARTED_ANYWAY`       |
| `DROPPED` | `DONE`    | Not an order after all; its quotation is `ACCEPTED` again                          |

`agreement` is `WAITING` while the status is `SENT`.

## Questions

| `kind`          | `step`    | Asked when                                                                                                                                       | Carries                                   | Choices of the role                               | Customer contact |
| --------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- | ------------------------------------------------- | ---------------- |
| `PRICE_DIFFERS` | `PRICE`   | They wrote another price than we know                                                                                                            | `price{theirSatang, ourSatang, from}`     | `TAKE`, `KEEP`, `OTHER` + `eachSatang`            | `KEEP`           |
| `PRICE_NEEDED`  | `PRICE`   | No price known, the quotation ran out, its discount was for another number, at least twice the pieces, or Customer contact asked for a new price | `price`, each part only when there is one | `TAKE` (theirs), `KEEP` (ours), `OTHER`           | —                |
| `NEW_ITEM`      | `CONTACT` | Not in the quotation, but sold or offered to them before                                                                                         | `price{ourSatang, from}`                  | `KEEP`; the Price setter also `OTHER`             | `KEEP`           |
| `DISCOUNT`      | `PRICE`   | The quotation had a discount on the whole, and the order is another                                                                              | `discount`                                | `KEEP`, `OTHER` + `discount` (`value: 0` is none) | —                |
| `DAY`           | `PLAN`    | They wrote a day before the quoted one, or their first day is later than it. One question for each day                                           | `day{theirs, ours}`                       | `TAKE`, `KEEP`, `OTHER` + `on`                    | `KEEP`           |
| `DAYS`          | `PLAN`    | Customer contact asked if all days are possible                                                                                                  |                                           | `KEEP` (yes), `OTHER` + `days[{delivery, on}]`    | —                |
| `MAKE`          | `PLAN`    | An item is no product of ours yet (`NO_PRODUCT`), or its product has no pieces per pallet (`NO_PIECES_PER_PALLET`)                               | `reason`                                  | `OTHER` + `productId?, perPallet?`, `NO_JOB`      | —                |

- `key` names a question (`price:1`, `day:2027-01-13`, `make:2`, `discount`, `days`); the number is the line's `no`.
- `state` is `NEW` (with Customer contact, who answers it or asks), `ASKED` (with its role) or `ANSWERED`. A role may also answer a `NEW` one.
- An answer counts for what was asked. When the price, number, day or product behind it changes, the question is open again. Other answers stay.
- `choices` in `ordersReads.get` is what this person may answer now. Show buttons by it, and by `actions` for the order as a whole.

## Two numbers against stale pages

- `revision` counts saves of the order. `save`, `confirm`, `drop`, `agree`, `startAnyway` and `refuseOrder` send it as `expectedRevision`.
- Each question has its own `revision`, sent as `expectedRevision` with `answer` and `reopen`. Two people who answer different questions are never in each other's way, nor in the way of an open page.
- `answers` counts everything that happened to the questions. Only `confirm` sends it, as `expectedAnswers`: who confirms has seen all answers.

## Changing something

Everything is under `api.sales`, and all take `requestId`. Those marked • take `orderId` and `expectedRevision`, those marked ◦ only `orderId`. All are for `CONTACT`, except `answer` and `reopen`.

| Function                        | From          | Arguments besides                                                             | Then                                                           |
| ------------------------------- | ------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `orders.create`                 |               | `customerId, poNumber?, cameBy?, said?, lines[]`                              | `CHECK`                                                        |
| `orders.fromQuotation`          |               | `quotationId, expectedRevision` (of the quotation, `ACCEPTED`), `cameBy?`     | `CHECK`, filled as it was accepted; the quotation is `ORDERED` |
| `orders.save` •                 | `CHECK`       | `poNumber?, cameBy?, said?, lines[]`: all of it, what is left out goes away   | same                                                           |
| `orders.drop` •                 | `CHECK`       |                                                                               | `DROPPED`                                                      |
| `ordersQuestions.ask` ◦         | `CHECK`       | `keys?`; without them, all `NEW` ones that this person cannot decide          | `ASKED`                                                        |
| `ordersQuestions.askNewPrice` ◦ | `CHECK`       | `line`                                                                        | A `PRICE_NEEDED`                                               |
| `ordersQuestions.askDays` ◦     | `CHECK`       |                                                                               | A `DAYS`, asked again by itself when a day changes             |
| `ordersQuestions.answer` ◦      | `CHECK`       | `key, expectedRevision` (of the question)`, choice` and what the choice needs | `ANSWERED`; also changes an earlier answer                     |
| `ordersQuestions.reopen` ◦      | `CHECK`       | `key, expectedRevision`                                                       | Open again. By `CONTACT` or the role of the question           |
| `ordersConfirm.confirm` •       | `CHECK`       | `expectedAnswers, way: LINE, EMAIL or PRINT`                                  | `RUNNING` with its jobs, or `SENT` when `differs` is not empty |
| `ordersConfirm.agree` •         | `SENT`        | `versionNo, name?`                                                            | `RUNNING` with its jobs. Also later, after `startAnyway`       |
| `ordersConfirm.startAnyway` •   | `SENT`        |                                                                               | `RUNNING` with its jobs, before they agreed                    |
| `ordersConfirm.refuseOrder` •   | `SENT`        | `versionNo, name?, message?`                                                  | `CHECK`, `versionNo` + 1; what they refused is open again      |
| `ordersFiles.start`             | not `DROPPED` | `orderId, title, contentType, size` (no `requestId`)                          | `uploadUrl`, then `finish`                                     |
| `ordersFiles.finish` ◦          | not `DROPPED` | `documentId`                                                                  | same                                                           |
| `ordersFiles.remove` ◦          | not `DROPPED` | `documentId`                                                                  | same                                                           |

- A line is `{no?, kind: PRODUCT or TEXT, productId?, text, unit, quantity, theirSatang?, deliveries: [{no?, quantity, wantedOn?, place?}]}`. Send back the `no` of a line and of a delivery that were there; leave it out for a new one. Numbers are never used twice.
- `theirSatang` is the price each on their paper, `wantedOn` the day they wrote. **Leave them out when they did not say.** Nothing fills in a day. Pieces that no delivery has come back as `later`.
- `fromQuotation` gives a day only when the quotation promises one. An accepted answer that came by the customer's link gives `cameBy: LINK`.
- `confirm` does not send anything: it records how it went out. LINE comes with part S4.

- `actions` has `save`, `ask` (also for `askNewPrice` and `askDays`), `confirm`, `drop`, `agree`, `refuse` (`refuseOrder`) and `startAnyway`.

**The answer.** `{ok: true, orderId, revision, answers, status, versionNo, replayed}`, or `{ok: false, code, field?, reason?, changedBy?}`. The same `requestId` again gives the first answer with `replayed: true`.

| `code`                                                          | Meaning                                                                                                           |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `VERSION_CONFLICT`                                              | Somebody saved or answered first (`changedBy`); with `field: answers`, there are answers the page did not show    |
| `STEP_IS_OVER`, `NOT_FOUND`                                     | Past this step; not there or in another organization                                                              |
| `QUESTIONS_OPEN`                                                | Cannot confirm yet. Also when a product was taken out of use since: that question is on the page then             |
| `QUESTION_IS_GONE`                                              | The question is no longer asked, or is not this person's to know of                                               |
| `CHOICE_NOT_YOURS`                                              | Not one of `choices`                                                                                              |
| `FIELD_INVALID`                                                 | `field` says which: `lines.0.deliveries.1.wantedOn`, `eachSatang`, `on`, `days`, `productId`, `perPallet`         |
| `MORE_THAN_ORDERED`                                             | The deliveries of `field` add up to more than the item                                                            |
| `JOB_NOT_POSSIBLE`                                              | No job was made. `field` is the line, `reason` the stock's code, such as `DATE_INVALID` or `JOB_TOO_MANY_PALLETS` |
| `WAREHOUSE_NOT_YOURS`                                           | Who confirms has no access to the warehouse of `field`'s product                                                  |
| `LINE_MISSING`, `NO_DAYS`, `CUSTOMER_ARCHIVED`                  | Nothing to confirm; no day to ask about; choose an active customer                                                |
| `TOO_MANY_LINES`, `TOO_MANY_DELIVERIES`, `TOO_LARGE`            | More than `ORDER_LIMITS.lines`, more than 60 deliveries in one order, or a sum that is too large                  |
| `TOO_MANY_FILES`, `UPLOAD_EXPIRED`, `REQUEST_ARGUMENT_CONFLICT` | As with quotations                                                                                                |

## Reading

| Function                                      | Who     | Answer                                                                                                       |
| --------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `ordersReads.waiting {}`                      | any     | `{orders: (row + waitsSince)[], more}`: one list for all my roles, the longest wait first, at most 50        |
| `ordersReads.waitingCount {}`                 | any     | `{count, more}` for Home                                                                                     |
| `ordersReads.list {group, pageSize, cursor?}` | any     | `{orders: row[], cursor?}`, without what waits for me                                                        |
| `ordersReads.find {text}`                     | any     | `row[]`, at most 20, by the start of our number, theirs, or the customer's name                              |
| `ordersReads.get {orderId, versionNo?}`       | any     | One order in full, or `null`. An older version has no `actions` and no `questions`                           |
| `ordersReads.history {orderId, cursor?}`      | any     | `{events, cursor?}`, the newest first                                                                        |
| `ordersReads.people {at}`                     | any     | `[{step, names, more}]`                                                                                      |
| `ordersReads.products {customerId}`           | any     | `{products: [{productId, sku, name, unit, perPallet or null}], more}` for the choice of a product            |
| `ordersReads.known {customerId, today}`       | CONTACT | What they bought or were offered before: `{kind, productId?, text, unit, quantity, paysSatang, from, ask}[]` |
| `ordersFiles.sign {orderId, documentIds}`     | any     | Links; an empty list for the Planner                                                                         |

A row is `{orderId, number, status, versionNo, updatedAt, customer, poNumber?, quotation?, items (3 at most), moreItems, open: [{step, count}], agreement?, totalSatang?}`.

## Who gets what

A part somebody may not have is **not in the answer at all**, and is not read from its table.

| Part of `ordersReads.get`                                                                                                                                             | Planner                    | Customer contact | Price setter, approver |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------- | ---------------------- |
| `number, status, revision, answers, customer, quotation, poNumber, cameBy, agreement, contact, actions, versions, lines` (with `deliveries`, `later`, `make`), `jobs` | yes                        | yes              | yes                    |
| `questions`                                                                                                                                                           | `DAY`, `DAYS`, `MAKE` only | yes              | yes                    |
| `differs.days`                                                                                                                                                        | yes                        | yes              | yes                    |
| `differs.prices`, `offer{lines, said, discount, terms, money, paper, files}`, `totalSatang` in a row                                                                  | never                      | yes              | yes                    |
| `costs`, `profit`                                                                                                                                                     | never                      | never            | yes                    |

- In the history the Planner gets no line about a price or a file, and nobody's own words (`text`).
- Files of an order show prices, so they are not on the customer's page. They are customer documents with the state `SALES`, which only `convex/sales` opens.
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

## Where the next parts join

| Part                              | Where                                                                                                                                                                               |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new question (credit limit, O4) | A kind in `QUESTIONS` with its `step` and `money`, its choices in `choicesFor`, its rule in `compareOrder`, its facts in `OrderFacts`, read in `judgeOrder`. Lists and waits follow |
| From stock, make when needed (O3) | `planWork` in `ordersWork.ts` decides what becomes a job. A choice for each delivery is a field on `salesOrderDeliveries`                                                           |
| Send some of it, a day later (O3) | Give a delivery its `on`, and move its job with `changeJob` from `convex/stock`; `salesOrderJobs` finds it                                                                          |
| When they pay (O3)                | `terms` in `salesOrderSums`                                                                                                                                                         |
| Deposit before the work (O4)      | Before `startWork`, in `confirm` and `begin` (`ordersConfirm.ts`), with a status between `SENT` and `RUNNING`. `depositSatang` is already worked out                                |
| Change a running order (O4)       | The copy to a new version in `refuseOrder`, then compare the new jobs of `planWork` with `readJobs` and use `changeJob`                                                             |
| Closed orders (O4)                | A status with `GROUP` `DONE`                                                                                                                                                        |

## Screens

`src/features/sales/orders` has the list, a new order and one order, on `/sales/orders`. What an order shares with a quotation is one folder up: choosing the customer (`ChooseCustomer`), files (`SalesFiles`), the bar at the bottom (`DeskBar`), the groups of a list (`listParts`), the paper (`paper/`) and one write at a time (`useSalesCommand`).

- `useOrderDesk` holds one open order: the tab, what is typed, and which questions are for the reader. A tab is a value of `OrderTab`; splitting and moving deliveries gets its own between Check and Confirm.
- `QuestionCard` shows only the `choices` of the server. A new kind of question needs its words in `SalesOrders.question`, its facts and labels in `QuestionCard`, and its answer in `useAnswerWords`.
- Nothing may stand for a part that was not sent. The Planner gets no `offer`, so there is no Confirm tab, no sum and no word about a paper.
- `orderPaperOf` makes the confirmation from `ordersReads.get`. A version that is not confirmed has the draft mark on it, and cannot be printed.
- The app does not send the confirmation. `confirm` only keeps how somebody gives it, and the page says so.
- Every code above has its own sentence in `SalesOrders.errors`, or the general one in `Sales.errors`. An unknown one gets a plain sentence.
