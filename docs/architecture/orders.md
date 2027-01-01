# The customer's orders

The server of the orders is in `convex/sales/orders*.ts`, the pure rules in `convex/model/sales/orders.ts`, `orderSums.ts` (credit limit, deposit) and `orderChange.ts` (what a change does to the jobs). An order comes from an accepted [quotation](quotations.md) or is typed. The server compares it with what we quoted or sold before. **Each difference is one question to one role.** With no open question Customer contact confirms it, and the pallet jobs are made. Units are as with quotations: satang, `E4`, `Bps`, `{ units, scale }`, ISO days. Turning it on after a deploy, and going back: [sales launch](../operations/sales-launch.md).

## Where it is

| In `convex/sales`                                                                                                                                                   | What                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `orders.ts`, `ordersChange.ts`, `ordersClose.ts`, `ordersConfirm.ts`, `ordersDeposit.ts`, `ordersFiles.ts`, `ordersKept.ts`, `ordersQuestions.ts`, `ordersSends.ts` | The functions people call, and what only they need                                                                 |
| `ordersReads.ts`, `ordersFollow.ts`                                                                                                                                 | What the pages read. `ordersDetail.ts` is the shape of one order in full, `ordersDetailRead.ts` fills it           |
| `ordersShared.ts`                                                                                                                                                   | One command on an order (`runOrderCommand`, `changeOrder`), its refusals, saving the row and who it waits for      |
| `ordersContent.ts`, `ordersJudge.ts`, `ordersWrite.ts`                                                                                                              | Read a version, compare it and find its questions, save it                                                         |
| `ordersPrices.ts`, `ordersLowPrice.ts`, `ordersCredit.ts`, `ordersDepositRows.ts`, `ordersOffer.ts`                                                                 | Known prices, the low price, what a customer owes, the deposit, the paper                                          |
| `ordersNow.ts`, `ordersProgress.ts`                                                                                                                                 | The jobs and shipments of an order as the stock has them, and how far each delivery is                             |
| `ordersWork.ts`, `ordersChangePlan.ts`, `ordersChangeStock.ts`, `ordersChangeWork.ts`, `ordersSendPlan.ts`                                                          | The first jobs; what a change does to jobs and to booked boxes, planned and then done; what a later delivery takes |
| `ordersClosing.ts`                                                                                                                                                  | What happens when stock says that something moved                                                                  |
| `common.ts`, `lists.ts`, `people.ts`                                                                                                                                | Shared with quotations: one idempotent command, lists and names                                                    |

## Roles

| Role (key)                         | Right                     | Step      | In an order                                                               |
| ---------------------------------- | ------------------------- | --------- | ------------------------------------------------------------------------- |
| Customer contact (`SALES_CONTACT`) | `sales.quotation.contact` | `CONTACT` | Writes it, asks, confirms, says what the customer answered                |
| Price setter (`SALES_PRICE`)       | `sales.quotation.price`   | `PRICE`   | Answers questions about prices                                            |
| Planner (`SALES_PLANNER`)          | `sales.order.plan`        | `PLAN`    | Answers questions about days and how it is made. **Gets no money at all** |
| Price approver (`SALES_APPROVER`)  | `sales.quotation.approve` | `APPROVE` | Sets credit limits; answers a low price, the limit and a smaller deposit  |

Nobody has the Planner's role after a deploy; an administrator gives it in Access (feature `quotations`, action `planDeliveries`). The Cost maker has no part in an order. One person may have several roles.

## Statuses

| Status    | `group`   | Meaning                                                                                                                                                        |
| --------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CHECK`   | `OPEN`    | Written down, compared, asked and answered                                                                                                                     |
| `SENT`    | `OPEN`    | Confirmed. We kept something they wrote otherwise, so the work waits for their yes                                                                             |
| `DEPOSIT` | `OPEN`    | Agreed. The work waits until the deposit came                                                                                                                  |
| `RUNNING` | `RUNNING` | The work started: jobs are made and boxes from stock are booked. `agreement` is `NOT_NEEDED`, `AGREED` or `STARTED_ANYWAY`. It stays so while a change is made |
| `CLOSED`  | `DONE`    | Over. `closed{because, at, empty?}`: `ALL_ARRIVED` by itself, `REST_CLOSED` by hand, `empty` when nothing of it was sent. `list {group: "DONE"}` finds it      |
| `DROPPED` | `DONE`    | Not an order after all; its quotation is `ACCEPTED` again                                                                                                      |

`agreement` is `WAITING` while the status is `SENT`.

## Questions

| `kind`          | `step`    | Asked when                                                                                                         | Carries                                                    | Choices of the role                               | Customer contact |
| --------------- | --------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------- | ---------------- |
| `PRICE_DIFFERS` | `PRICE`   | They wrote another price than we know                                                                              | `price{theirSatang, ourSatang, from}`                      | `TAKE`, `KEEP`, `OTHER` + `eachSatang`            | `KEEP`           |
| `PRICE_NEEDED`  | `PRICE`   | No price known, or the one we know does not count here (see below), or Customer contact asked for a new price      | `price`, each part only when there is one; `price.madeFor` | `TAKE` (theirs), `KEEP` (ours), `OTHER`           | —                |
| `NEW_ITEM`      | `CONTACT` | Not in the quotation, but sold or offered to them before                                                           | `price{ourSatang, from}`                                   | `KEEP`; the Price setter also `OTHER`             | `KEEP`           |
| `DISCOUNT`      | `PRICE`   | The quotation had a discount on the whole, and the order is another                                                | `discount`                                                 | `KEEP`, `OTHER` + `discount` (`value: 0` is none) | —                |
| `DAY`           | `PLAN`    | They wrote a day before the quoted one, or their first day is later than it. One question for each day             | `day{theirs, ours}`                                        | `TAKE`, `KEEP`, `OTHER` + `on`                    | `KEEP`           |
| `DAYS`          | `PLAN`    | Customer contact asked if all days are possible                                                                    |                                                            | `KEEP` (yes), `OTHER` + `days[{delivery, on}]`    | —                |
| `MAKE`          | `PLAN`    | An item is no product of ours yet (`NO_PRODUCT`), or its product has no pieces per pallet (`NO_PIECES_PER_PALLET`) | `reason`                                                   | `OTHER` + `productId?, perPallet?`, `NO_JOB`      | —                |
| `LOW_PRICE`     | `APPROVE` | The profit of the whole order is under the low-price limit, or an item with a known cost was replaced. Asks itself | `own?`, `replaced?`, see below                             | `ALLOW`, `REFUSE` + `words`                       | not told         |
| `CREDIT`        | `APPROVE` | With this order the customer owes more than their credit limit                                                     | `credit{limitSatang, owedSatang, totalSatang, overSatang}` | `ALLOW`, `DEPOSIT` + `depositBps?`                | `DEPOSIT`        |
| `SEND`          | `PLAN`    | The order runs, and some of what waits goes on a day before it is all packed                                       | `send{no, quantity, on, place?}`, `line`                   | `TAKE` (yes), `OTHER` + `on`                      | —                |

- `SEND` is the only question of an order that runs, also while it is changed. Its key is `send:<no>`. The answer takes the question away; it cannot be reopened, only the delivery can be taken back.
- `key` names a question (`price:1`, `day:2027-01-13`, `make:2`, `discount`, `days`, `lowPrice`, `credit`, `send:1`); the number is the line's `no`.
- `state` is `NEW` (with Customer contact, who answers it or asks), `ASKED` (with its role) or `ANSWERED`. A role may also answer a `NEW` one.
- The history has one line `ASKED` for each kind, with `question`, `step`, and `item` (the name) when all questions of that kind are about one item. `askNewPrice` has it always.
- Each quoted line keeps its own price, including free samples. A whole discount follows the items and quantities in any order. An answer counts for what was asked. When the price, number, day or product behind it changes, the question is open again. A yes to a day is for the pieces of each item that were asked about on it, and for fewer: more of them, or another item, is asked again. Our own day (`KEEP`) stays whatever goes on it. Other answers stay. A price that was said for an item we know none for is for that product, or else for its words, and for its unit (`itemKey`, compared as `sameItem` does): another space or capital letter does not ask again.
- **The price of an earlier order** comes with its discount. A percentage counts for any number. An amount off, or a price after it, was given for one number of pieces: for another one `PRICE_NEEDED` is asked. When the rest of an order was closed, that is the whole discount with the first number, not the part that was left: 10,000 again cost what they did, and 1,000 are asked. `madeFor` in `ordersPrices.ts` finds both.
- **A price we know does not count**, and `PRICE_NEEDED` is asked, when:
  - the quotation ran out, or its discount was for another number;
  - the order is for at least twice the pieces it was made for, or for half or fewer (`isNotFor`). `price.madeFor` is that number, when it is another one than is ordered. Each price row keeps it (`madeFor`), so small steps do not get around it;
  - it is 0. Something for nothing was given once: it stays only for the same number in the quotation of this order, or as it is agreed;
  - it was for words, and Customer contact chose a product with another name for them. Price and cost stay, and the Price setter says `KEEP` for that product. What the Planner chooses with `MAKE` asks nothing.
- `OTHER` for a price may be `0`, for a free sample. `theirSatang` may not: nobody writes that they pay nothing.
- What they pay for one (`paysSatang`) is `paysEach`, from the line as it is on the paper. See [what one costs them](quotations.md#what-one-costs-them).
- `choices` in `ordersReads.get` is what this person may answer now. Show buttons by it, and by `actions` for the order as a whole.

## The credit limit

- One optional sum for each customer, with VAT. Without it nothing is asked. `0` asks about every order. Only the Price approver reads and sets it, and every change is kept (`salesCreditLimits`).
- **What counts as owed**: the whole total, with VAT, of the customer's other confirmed orders (`SENT`, `DEPOSIT`, `RUNNING`) that are not closed. Of an order that is changed, the larger of what is agreed and what is confirmed. A deposit that came is not taken off. The app has no invoices and no payments: `owedBy` in `ordersCredit.ts` is the one place where they go later.
- Over the limit, the order asks `CREDIT`. The Price approver lets it go (`ALLOW`) or wants a deposit first: 30% (`DEPOSIT_BPS`), or their own `depositBps`. Customer contact may choose the 30% without asking. A deposit is never less than the one already agreed.
- An answer counts while neither the total nor what is over the limit (`overSatang`) is more than it was given for. So a bigger order asks again, and so does one of a customer who owes more meanwhile. Less of either does not. It is asked once every item has a price.
- `confirm` looks at the limit once more. If another order came before it, it answers `QUESTIONS_OPEN` and the question is on the page.
- Everyone who sees prices gets the numbers of the question, as drawn. The Planner only sees `open: [{step: "APPROVE", count}]`.

## A low price in an order

- The rule is the one of a [quotation](quotations.md): the profit of the whole order against `sales.settings`, for exactly these prices, costs, discounts and numbers. An item without a cost counts in the total and not in the profit. An order of which no cost is known asks nobody. The discount for paying early counts when the order has it from its quotation.
- **An item with a known cost that was replaced** asks too, whatever the profit, as with a line of the Cost maker in a quotation (`replacesCost`). It was in the quotation, or in what is agreed for a change, and is not in the order any more, and an item without a known cost has a price that somebody said in this order. It may be the same box under another word or unit. Only taking an item away asks nothing. The question has `replaced: true`, and the yes is for that (`priceKeyOf`). After a no, those items go back to the Price setter as well. Each change is held against what is agreed when it starts, so an item taken away in one change and added under other words in the next one does not count as replaced.
- An order exactly as quoted does not ask: the quotation had its yes, or needed none.
- A limit somebody lowered does not count for an order whose prices they made, as with a quotation. Who made them: whoever set a price, a discount or a cost there, asked for the yes, or changes the items now, and who made a price that came from a quotation or an earlier order. Each price keeps that person (`by`): in a quotation whoever finished the price of that version (`readyBy`). An old row has nobody. No answer of the server has it (`priceMakers` and `lowPriceLimit` in `ordersLowPrice.ts`).
- Nobody says `ALLOW` to a price they made themselves (`own: true`, refusal `OWN_LOW_PRICE`), unless they are the only Price approver. `REFUSE` puts it back to the Price setter with `words`.
- Who may not see profit is never told: the question is not in `questions`, its key answers `QUESTION_IS_GONE`, `open` says `PRICE`, and history has no line of it.

## The deposit

- It is `depositBps` of the terms, or what was answered to `CREDIT`. With one, `confirm`, `agree` and `startAnyway` from `SENT` end in `DEPOSIT` and no job is made.
- `ordersDeposit.came` writes down money. When all of it came, the jobs are made in the same step. If a job is not possible the money stays written down and the order waits; `startAnyway` then says why.
- `startAnyway` from `DEPOSIT` starts before anything came, and the history says so. It answers `DEPOSIT_NEEDS_YES` when less than agreed came, or when the deposit was the way past the credit limit. Then `askLess` asks the Price approver for this version and these deposit amounts only. `answerLess {yes: true}` starts nothing: the order stays in `DEPOSIT` and is in Customer contact's `waiting`, who starts it with `startAnyway`.
- `ordersReads.get` has `deposit{dueSatang, cameSatang, complete, needsYes, mayStart, ask?, came[]}` for who sees prices. `mayStart`: the deposit does not stop the work. It came, or `startAnyway` may go without it, also after the yes. A mistake is taken back with `takeBack`; its line stays with `takenBack`.
- `depositFirst: true` in `get`, for who sees prices: confirmed or agreed as it is now, the order waits for a deposit. Only in `CHECK` and `SENT`; from `DEPOSIT` on the status says it. `mayBegin` is the one rule for this and for `confirm`. A change waits only for a deposit that was the way past the credit limit.

## Changing a running order

- `ordersChange.start` makes the next version while **the order keeps running as agreed**. The order has `change{status, versionNo}` then. The change goes through `CHECK`, `SENT` and `DEPOSIT` with the functions of a new order: `save`, `ask`, `answer`, `confirm`, `agree` and so on, all with the same `orderId`.
- `get {orderId}` is what is agreed, with no action but `deposit` and `sendSome`, and no question but `SEND`. `get {orderId, versionNo: change.versionNo}` is the change with its `questions` and `actions`. In a row, `change.open` is what the change waits for; the rest is what is agreed.
- **What waits can still be sent, taken back or kept** while it is changed. That is saved on the order that runs, and the change is worked out with it when it is confirmed. It counts in `revision`, so an open page of the change has to load again.
- Send all lines and deliveries with their `no`, and `wantedOn` = the `on` they have. Send `theirSatang` only when they name a price now, or an old difference is asked again.
- Asked is only what is changed: another day than agreed, a new delivery before the first agreed day, another price, a new item, at least twice the pieces or half and fewer. An item that still has the price of the order's quotation gets for another number the price and the cost the quotation has for that one (`agreedItems`). `LOW_PRICE` and `CREDIT` only when the prices are others or the total is bigger.
- An item cannot get fewer pieces than are packed or sent, from stock too: `LESS_THAN_PACKED`, with `packed`. Later deliveries, and boxes that left without a day or for a day that goes away, need room beside the days: `HAS_LATER_DAYS`, with `numbers{wanted, left}`: so many have no day then, and so many need that. `start`, `save` and `confirm` look at it, as more may be packed meanwhile. An item that the change took out is not in the sent lines: then `field` is `lines`, and `item` is its name.
- `ordersChange.work` says before confirming what happens. It has `jobs: [{kind: ADD, CHANGE or CLOSE, line, jobId?, number, from?, now?, will?, byHand?}]` and `stock: [{line, delivery?, shipmentId?, number?, now?, will?, byHand?}]`, or `refused` with what `confirm` would answer.
- **Jobs.** A day that stays leaves its jobs alone. A job whose day went takes a new day before a job is added. When more is packed for a day than it has now, or boxes that waited get a day, a new job gets those boxes: `ADD` with `from`. When most of them go, the old job goes with them and the new one has what stays; `work` says it like that. A kept job can split across several days, including days with room beside another job. What left stays on its job. A pallet on a truck blocks the split (`ON_A_TRUCK`). Jobs without a day in the change are closed, never one with something packed.
- **Boxes from stock.** A delivery with the same day, place and `fromStock` keeps its shipment. Another day or place moves it with its pallets. Fewer pieces give the last pallets back, and the same change may book them for another day; more are booked beside it, and less than chosen is `STOCK_IS_LESS`. What left stays where it is. What stands on a truck cannot be moved (`ON_A_TRUCK`).
- **Without a day.** More `fromStock` keeps more whole pallets with the job. What is kept stays kept when the number gets smaller. With `whenNeeded` nothing is made any more, and what is packed is kept.
- **What somebody changed by hand**, on the Jobs page or the storage map, has `byHand{told, cancelled, otherProduct?, rev}`: `told` is what the order said last, `now` what is there. `confirm` (`agree`, `startAnyway`) answers `JOB_CHANGED_BY_HAND` until it gets `jobsSeen: [{jobId, rev}]` and `shipmentsSeen: [{shipmentId, rev}]` for each of them. Only what the change does something to counts: a job or shipment that `jobs` or `stock` of `work` shows. Another job of the day, one that is already as the change wants it, or a shipment that stays is left as somebody made it. A truck that left or stands loaded with another number than the order booked is shown too: it stays as it is, and the order counts what is on it. So all that `confirm` waits for is in `work`, and with that as seen it goes through.
- Agreed: the version is the order's, the jobs and shipments change in the same step or not at all, and history has `CHANGE_APPLIED`, `JOBS_CHANGED`, `JOBS_MADE` and `STOCK_USED`.
- `ordersChange.giveUp` leaves everything as it was. The version keeps its number, with `givenUp`.

## Closing

- **By itself**, when each item that is made or comes from stock has left in full and, where the warehouse wants a word on arrivals (`flow.arrive: "must"`), somebody said that the truck arrived. When that rule is switched off, orders that only waited for it end (`recheckArrivals`). Items without either do not hold it back. Not while a change is open.
- **The rest by hand**: `ordersClose.rest` gives for each item `ordered, sent, here, toMake, noJob`. `closeRest` takes the items to close, for each the `here` that was shown and, when it is not 0, `made`: `KEEP` (they still get these) or `FREE` (anybody may have them; the pallets keep their place and sticker). Send all items for the whole order.
- That is a new version with the smaller numbers. Nothing is asked. When nothing stays there is no new version, and the order is `CLOSED`. With `closed.empty` nothing of it was sent: its last version still has the old sums, so its row has no `totalSatang`. No closed order counts for the credit limit. Older closed orders have no `empty`.
- **They pay for one what was agreed**, so a discount in baht gets smaller. On an item by its number: of 10,000 at 10.00 with 50,000 baht off, 1,000 stay with 5,000 off, at 5.00 each (`priceAt`). On the whole order by what is left of the sums of the items after their own discounts. Both half up, and always counted from what was agreed before the first closing (`known` of the item, `discountWas` of the sums), so closing twice is the same as once. A percentage, and a price for one after the discount, stay.
- A change after that starts from the smaller discount. An item back at its first number has its first discount again, without a question; another number is asked. A discount on the whole is asked when an item changes, as in any change.
- `ordersClose.moneyAfter` gives the sums of that version before the last tap, for the items as `closeRest` would get them. `null` when it would refuse.
- Closing never waits for a low price. A cost that is paid once is the same for fewer pieces, so the profit can come under the limit: who sees profit sees it on the order, and nobody is asked. Fewer pieces do not ask for their price again either. The next change of a price or a number asks `LOW_PRICE`, and a later order has the price with the number it was made for.
- Booked boxes count as `here`. `FREE` cancels their shipments; with `KEEP` they go on their day. A later delivery gets the smaller number too, and one the Planner has not answered yet is taken back: with `KEEP` its boxes wait, and can be sent at once.
- With `KEEP` it runs on until those boxes left. An item without a job does not keep an order open: name all items, and with nothing of the others left to come it is closed at once. The page names them all when nobody leaves one out.
- **Nobody opens a closed order by hand.** Its jobs are ended and the boxes may be with others, so more pieces are a new order. It runs again by itself when a truck is taken back, something comes back to its jobs, or somebody says later that less arrived than was ordered (`OPENED_AGAIN`). One that was closed by hand does not run again for what was missing.
- When it is over, its reminders end and it waits for nobody.
- Stock tells the order through `stock/ordersTold.ts`, after its own change is saved. There is one hook, `ordersClosing.follow`: it looks if the order is over, and else what waits ready. Work on the floor never waits for an order and never fails because of one.

## Two numbers against stale pages

- `revision` counts saves of the order. Every function marked • sends it as `expectedRevision`.
- A question that comes back has a higher revision. Each question has its own `revision`, sent as `expectedRevision` with `answer` and `reopen`. Two people who answer different questions are never in each other's way, nor in the way of an open page.
- What the stock does (a pallet is packed, a truck leaves, the reminder comes) changes neither number, so an open page still saves.
- `answers` counts everything that happened to the questions. Only `confirm` sends it, as `expectedAnswers`: who confirms has seen all answers.

## Changing something

Everything is under `api.sales`, and all take `requestId`. Those marked • take `orderId` and `expectedRevision`, those marked ◦ only `orderId`. All are for `CONTACT`, except `answer`, `reopen`, `answerLess` and `creditLimits`. "From" is the status of the change while there is one.

| Function                        | From                                | Arguments besides                                                             | Then                                                                                            |
| ------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `orders.create`                 |                                     | `customerId, poNumber?, cameBy?, said?, lines[]`                              | `CHECK`                                                                                         |
| `orders.fromQuotation`          |                                     | `quotationId, expectedRevision` (of the quotation, `ACCEPTED`), `cameBy?`     | `CHECK`, filled as it was accepted; the quotation is `ORDERED`                                  |
| `orders.save` •                 | `CHECK`                             | `poNumber?, cameBy?, said?, lines[]`: all of it, what is left out goes away   | same                                                                                            |
| `orders.drop` •                 | `CHECK`                             |                                                                               | `DROPPED`                                                                                       |
| `ordersQuestions.ask` ◦         | `CHECK`                             | `keys?`; without them, all `NEW` ones that this person cannot decide          | `ASKED`                                                                                         |
| `ordersQuestions.askNewPrice` ◦ | `CHECK`                             | `line`                                                                        | A `PRICE_NEEDED`                                                                                |
| `ordersQuestions.askDays` ◦     | `CHECK`                             |                                                                               | A `DAYS`, asked again by itself when a day changes                                              |
| `ordersQuestions.answer` ◦      | `CHECK`, and `SEND` while `RUNNING` | `key, expectedRevision` (of the question)`, choice` and what the choice needs | `ANSWERED`; also changes an earlier answer                                                      |
| `ordersQuestions.reopen` ◦      | `CHECK`                             | `key, expectedRevision`                                                       | Open again. By `CONTACT` or the role of the question                                            |
| `ordersConfirm.confirm` •       | `CHECK`                             | `expectedAnswers, way: LINE, EMAIL or PRINT, pays?`, and ◊                    | `RUNNING` with its jobs, `DEPOSIT`, or `SENT` when `differs` is not empty                       |
| `ordersConfirm.agree` •         | `SENT`                              | `versionNo, name?`, and ◊                                                     | `RUNNING` with its jobs, or `DEPOSIT`. Also later, after `startAnyway`                          |
| `ordersConfirm.startAnyway` •   | `SENT`, `DEPOSIT`                   | ◊                                                                             | `RUNNING` with its jobs, before they agreed or paid; from `SENT` with a deposit first `DEPOSIT` |
| `ordersConfirm.refuseOrder` •   | `SENT`, `DEPOSIT`                   | `versionNo, name?, message?`                                                  | `CHECK`, `versionNo` + 1; what they refused is open again                                       |
| `ordersDeposit.came` •          | `DEPOSIT`, `RUNNING`                | `amountSatang, on, way, note?`                                                | With all of it: `RUNNING` with its jobs                                                         |
| `ordersDeposit.takeBack` •      | `DEPOSIT`, `RUNNING`                | `depositId`                                                                   | same                                                                                            |
| `ordersDeposit.askLess` •       | `DEPOSIT`                           | `reason?`                                                                     | The Price approver is asked                                                                     |
| `ordersDeposit.answerLess` •    | `DEPOSIT`                           | `yes, words?`. For `APPROVE`                                                  | `DEPOSIT` still. After a yes Customer contact starts it with `startAnyway`                      |
| `ordersChange.start` •          | `RUNNING`                           | as `orders.save`                                                              | `changing: CHECK`, the next `versionNo`                                                         |
| `ordersChange.giveUp` •         | a change                            |                                                                               | `RUNNING` as agreed, or `CLOSED` when all has arrived                                           |
| `ordersClose.closeRest` •       | `RUNNING`                           | `lines: [{line, here, made?: KEEP or FREE}], way`                             | `RUNNING` with less, or `CLOSED`                                                                |
| `ordersSends.send` •            | `RUNNING`                           | `line, quantity, on, place?, siteId?, fromStock?`                             | Some of what waits goes on a day                                                                |
| `ordersSends.takeBack` •        | `RUNNING`                           | `send` (its `no`)                                                             | It waits again                                                                                  |
| `ordersKept.keep` •             | `RUNNING`                           | `line, until?`                                                                | The reminder starts again, or comes on the day `until`                                          |
| `ordersFiles.start`             | not `DROPPED`                       | `orderId, title, contentType, size` (no `requestId`)                          | `uploadUrl`, then `finish`                                                                      |
| `ordersFiles.finish` ◦          | not `DROPPED`                       | `documentId`                                                                  | same                                                                                            |
| `ordersFiles.remove` ◦          | not `DROPPED`                       | `documentId`                                                                  | same                                                                                            |

◊ `makeMissing?, jobsSeen?, shipmentsSeen?`: see `STOCK_IS_LESS` and `JOB_CHANGED_BY_HAND`.

- A line is `{no?, kind: PRODUCT or TEXT, productId?, text, unit, quantity, theirSatang?, deliveries: [{no?, quantity, wantedOn?, place?, siteId?, fromStock?}], whenNeeded?}`. Send back the `no` of a line and of a delivery that were there; leave it out for a new one. Numbers are never used twice.
- `theirSatang` is the price each on their paper, `wantedOn` the day they wrote. **Leave them out when they did not say.** Nothing fills in a day. Pieces that no delivery has come back as `later`.
- `fromQuotation` gives a day only when the quotation promises one. An accepted answer that came by the customer's link gives `cameBy: LINK`.
- `confirm` does not send anything: it records how it went out.
- `creditLimits.set {requestId, customerId, limitSatang or null, expectedVersion}` is for `APPROVE` and answers like other master data (`{written, documentId}` or `{written: false, error}`). Orders and changes in `CHECK` ask again by themselves.
- `actions` has `save`, `ask` (also for `askNewPrice` and `askDays`), `confirm`, `drop`, `agree`, `refuse` (`refuseOrder`), `startAnyway`, `deposit` (`came` and `takeBack`), `askLess`, `answerLess`, `change`, `giveUp`, `closeRest` and `sendSome` (`send`, `takeBack` and `keep`).

**The answer.** `{ok: true, orderId, revision, answers, status, changing?, versionNo, replayed}`, or `{ok: false, code, field?, reason?, packed?, numbers?: {wanted, left}, item?, changedBy?}`. `item` is the name of an item that a change took out, with `field: lines`. `changing` is the status of the change while there is one; `versionNo` is the one that was worked on. The same `requestId` again gives the first answer with `replayed: true`.

| `code`                                                          | Meaning                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VERSION_CONFLICT`                                              | Somebody saved or answered first (`changedBy`; missing when a product or something else outside of the order changed what is asked); with `field: answers`, there are answers the page did not show                                                                                                                |
| `STEP_IS_OVER`, `NOT_FOUND`                                     | Past this step; not there or in another organization                                                                                                                                                                                                                                                               |
| `QUESTIONS_OPEN`                                                | Cannot confirm yet. Also when a product was taken out of use since: that question is on the page then                                                                                                                                                                                                              |
| `QUESTION_IS_GONE`                                              | The question is no longer asked, is of the version that runs while the order is changed, or is not this person's to know of                                                                                                                                                                                        |
| `CHOICE_NOT_YOURS`                                              | Not one of `choices`                                                                                                                                                                                                                                                                                               |
| `FIELD_INVALID`                                                 | `field` says which: `lines.0.deliveries.1.wantedOn`, `eachSatang`, `on`, `days`, `productId`, `perPallet`. Also a part of a piece (`quantity`, `fromStock`) of a product that the stock counts whole                                                                                                               |
| `MORE_THAN_ORDERED`                                             | The deliveries of `field` add up to more than the item                                                                                                                                                                                                                                                             |
| `JOB_NOT_POSSIBLE`                                              | Nothing was made or booked. `field` is the line, `reason` the stock's code, such as `DATE_INVALID` or `JOB_TOO_MANY_PALLETS`                                                                                                                                                                                       |
| `STOCK_IS_LESS`                                                 | Fewer are free than was chosen. `numbers` in pieces: `wanted` and `left`. Nothing was saved. `field` is `lines.0.deliveries.1.fromStock`, or `fromStock` in `send`                                                                                                                                                 |
| `STOCK_NOT_ALL_SEEN`                                            | The products of this change stand in more places than one look opens, and what it found of this one is not enough. There may be more, so `numbers.left` is at least free and `makeMissing` does not help: nothing is made instead of boxes that may be here. Take fewer from stock                                 |
| `MORE_THAN_WAITS`                                               | `send` for more than waits; `numbers.left` is what there is                                                                                                                                                                                                                                                        |
| `KEPT_ARE_HERE`                                                 | `send` with `fromStock` while boxes that were made for them are here: send those. `numbers.left` is what may come from other stock. In a change: more would be kept than waits                                                                                                                                     |
| `TOO_MANY_PALLETS`                                              | More than 50 pallets from stock for one delivery, 100 in one change, or 200 that one change frees, moves and books together, where one that goes to another job counts for two. Also a change that splits jobs with so many pallets that it would read more than Convex allows (`MOST_READ`): one item always fits |
| `ALREADY_LEFT`, `ON_A_TRUCK`                                    | `takeBack` is too late. `ON_A_TRUCK` also in a change that moves boxes which stand on a truck, and in `send` when a pallet of its job is on one or booked for one (`field` is `quantity`)                                                                                                                          |
| `NOTHING_KEPT`                                                  | `keep` for a line of which nothing is ready and waits                                                                                                                                                                                                                                                              |
| `WAREHOUSE_NOT_YOURS`                                           | Who confirms has no access to the warehouse of `field`'s product                                                                                                                                                                                                                                                   |
| `LESS_THAN_PACKED`                                              | `packed` pieces of `field` are packed or sent; a change cannot go under that                                                                                                                                                                                                                                       |
| `JOB_CHANGED_BY_HAND`                                           | Show `ordersChange.work` and send `jobsSeen` and `shipmentsSeen`                                                                                                                                                                                                                                                   |
| `JOB_PRODUCT_DIFFERS`                                           | A change keeps boxes from stock for an item whose job makes another product now: only a job of the same product keeps them                                                                                                                                                                                         |
| `HAS_LATER_DAYS`                                                | A change leaves `numbers.wanted` pieces without a day, and `numbers.left` of them were sent later or have a day that came later. Take that delivery back first                                                                                                                                                     |
| `MADE_SINCE`, `SAY_WHAT_WITH_MADE`                              | Closing: `packed` are made and here now, not the `here` that was sent; or `made` is missing                                                                                                                                                                                                                        |
| `BOXES_NOT_FREE`                                                | Closing: `reason` is `PALLET_BOOKED` (planned by somebody or on a truck), `PALLET_ON_THE_WAY`, `PALLET_IS_SHARED` (with another job) or `TOO_MANY_PALLETS`, with `numbers` in pallets: `wanted` would come free and `left` can at once. Close fewer items then, one after the other                                |
| `NOTHING_LEFT`                                                  | Closing: nothing of these items is still to come                                                                                                                                                                                                                                                                   |
| `OWN_LOW_PRICE`                                                 | They made this price themselves                                                                                                                                                                                                                                                                                    |
| `DEPOSIT_NEEDS_YES`, `TOO_MANY_DEPOSITS`                        | See [the deposit](#the-deposit)                                                                                                                                                                                                                                                                                    |
| `LINE_MISSING`, `NO_DAYS`, `CUSTOMER_ARCHIVED`                  | Nothing to confirm; no day to ask about; choose an active customer, also for `fromQuotation` and `confirm`. A change that only makes a running order smaller is still confirmed, and its rest closed                                                                                                               |
| `TOO_MANY_LINES`, `TOO_MANY_DELIVERIES`, `TOO_LARGE`            | More than `ORDER_LIMITS.lines`, more than 60 deliveries in one order or 120 that came later, or a sum that is too large                                                                                                                                                                                            |
| `TOO_MANY_FILES`, `UPLOAD_EXPIRED`, `REQUEST_ARGUMENT_CONFLICT` | As with quotations                                                                                                                                                                                                                                                                                                 |

## Reading

| Function                                                             | Who     | Answer                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ordersReads.waiting {}`                                             | any     | `{orders: (row + waitsSince)[], more}`: one list for all my roles, the longest wait first, at most 50                                                                                                                                                 |
| `ordersReads.waitingCount {}`                                        | any     | `{count, more}` for Home                                                                                                                                                                                                                              |
| `ordersReads.list {group, pageSize, cursor?, onlyWaits?, withMine?}` | any     | `{orders: row[], cursor?}`, without what waits for me; `withMine: true` leaves nothing out, for when `waiting` has `more`. With `RUNNING`: `onlyWaits: true` gives those of which the rest only waits until the customer needs it, `false` the others |
| `ordersFollow.get {orderId}`                                         | any     | How far each delivery is, or `null`. See [Deliveries](#deliveries)                                                                                                                                                                                    |
| `ordersFollow.stock {productIds, today}`                             | any     | `{productId, pieces, more}[]`: what is here and free, of products in this person's warehouses. `more`: the products stand in more places than one look opens, so `pieces` is at least free                                                            |
| `ordersFollow.places {customerId}`                                   | any     | `{siteId, name, address}[]`: the customer's places in use, the usual one first                                                                                                                                                                        |
| `settings.reminder {}`                                               | any     | `{remindDays, version}`; `settings.saveReminder {requestId, remindDays, expectedVersion}` is for CONTACT                                                                                                                                              |
| `ordersReads.find {text}`                                            | any     | `row[]`, at most 20, by the start of our number, theirs, or the customer's name                                                                                                                                                                       |
| `ordersReads.get {orderId, versionNo?}`                              | any     | One order in full, or `null`. An older version has no `actions` and no `questions`; for a change see [above](#changing-a-running-order)                                                                                                               |
| `ordersReads.history {orderId, cursor?}`                             | any     | `{events, cursor?}`, the newest first                                                                                                                                                                                                                 |
| `ordersReads.people {at}`                                            | any     | `[{step, names, more}]`                                                                                                                                                                                                                               |
| `ordersReads.products {customerId}`                                  | any     | `{products: [{productId, sku, name, unit, perPallet or null}], more}` for the choice of a product                                                                                                                                                     |
| `ordersReads.known {customerId, today}`                              | CONTACT | What they bought or were offered before: `{kind, productId?, text, unit, quantity, paysSatang, from, ask}[]`                                                                                                                                          |
| `ordersChange.work {orderId, today, makeMissing?}`                   | any     | `null` without a change, or `{refused?, jobs, stock}`, see [above](#changing-a-running-order)                                                                                                                                                         |
| `ordersClose.rest {orderId}`                                         | any     | `null` unless it runs, or `{line, text, unit, ordered, sent, here, toMake, noJob}[]`, in pieces                                                                                                                                                       |
| `ordersClose.moneyAfter {orderId, lines: [{line, here, made?}]}`     | CONTACT | `null`, or the sums as in `offer.money`, when the rest of these items is closed                                                                                                                                                                       |
| `creditLimits.get {customerId}`                                      | APPROVE | `{limitSatang or null, version, owedSatang, orders, more, changes: [{limitSatang, by, at}]}`                                                                                                                                                          |
| `ordersFiles.sign {orderId, documentIds}`                            | any     | Links; an empty list for the Planner                                                                                                                                                                                                                  |

A row is `{orderId, number, status, versionNo, updatedAt, customer, poNumber?, quotation?, items (3 at most), moreItems, open: [{step, count}], onlyWaits?, change?, agreement?, totalSatang?}`. Without `totalSatang` for who sees prices, nothing of a closed order was sent. In a `RUNNING` order `open` has `PLAN` for each `SEND` question and `CONTACT` for each item that is ready so long that somebody asks the customer. Such an order is in `waiting` and `waitingCount` like any other. `change` is `{status, versionNo, open}`, with what is open of the change.

## Who gets what

A part somebody may not have is **not in the answer at all**, and is not read from its table.

| Part of `ordersReads.get`                                                                                                                                                             | Planner                            | Customer contact | Price setter, approver |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ---------------- | ---------------------- |
| `number, status, revision, answers, customer, quotation, poNumber, cameBy, agreement, contact, change, closed, actions, versions, lines` (with `deliveries`, `later`, `make`), `jobs` | yes                                | yes              | yes                    |
| `questions`                                                                                                                                                                           | `DAY`, `DAYS`, `MAKE`, `SEND` only | yes              | yes                    |
| `differs.days`                                                                                                                                                                        | yes                                | yes              | yes                    |
| `differs.prices`, `offer{lines, said, discount, terms, money, paper, files}`, `deposit`, `depositFirst`, `totalSatang` in a row                                                       | never                              | yes              | yes                    |
| All of `ordersFollow`, `ordersChange.work`, `ordersClose.rest` and `settings.reminder`; `whenNeeded`, `siteId`, `fromStock`, `jobs[].send` in `get`                                   | yes                                | yes              | yes                    |
| `offer.pays`, `offer.paysSuggested`                                                                                                                                                   | never                              | yes              | yes                    |
| `LOW_PRICE` in `questions` and history, `costs`, `profit`                                                                                                                             | never                              | never            | yes                    |

- In the history the Planner gets no line about a price or a file, and nobody's own words (`text`).
- Files of an order show prices, so they are not on the customer's page. They are customer documents with the state `SALES`, which only `convex/sales` opens.
- Once an order is confirmed, its history also has `DEPOSIT_CAME`, `DEPOSIT_TAKEN_BACK`, `LESS_DEPOSIT_ASKED`, `LESS_DEPOSIT_ALLOWED`, `LESS_DEPOSIT_REFUSED` (none of them for the Planner), `STARTED_BEFORE_DEPOSIT`, `CHANGE_STARTED`, `CHANGE_APPLIED`, `CHANGE_GIVEN_UP`, `JOBS_CHANGED`, `SEND_LESS`, `REST_CLOSED` (with `pieces` that were freed), `CLOSED`, `OPENED_AGAIN`.
- `offer.lines[].price` is missing until somebody says a price; the sum counts it as 0. Say that the total is not whole yet.
- The Planner's `open` counts say that a price question exists, never what it is.
- `tests/integration/sales-order-who-sees-what.integration.test.ts` reads every answer as each role, at every step. Add a new read there.

## The jobs

- `ordersWork.ts` makes one job for each line and day, and one without a day for `later` and for deliveries without one (`deliveryOn: null`). Two deliveries of a line on one day are one job.
- All jobs or none: each is checked with the stock's `jobProblem` before the first write. Later calls make no second job.
- Numbers are `SO-0388-1` and up. One that another job or a paper sheet has is passed (`numbersOf`), and the next one is after the last. Only `JOB_SHEETS_NOT_READY` stops it: too many old sheets have no number to compare yet, so no other number would help. A job has `source: ORDER` and `orderId`; `salesOrderJobs` is the way back, by line and day.
- A `TEXT` line makes no job. A `PRODUCT` line needs a product with pieces per pallet, or the Planner's `NO_JOB`.
- The job goes to the product's own warehouse. Who confirms needs access to it, and no right on the Jobs page.

## Deliveries

The rules are in `convex/model/sales/deliveries.ts`, how far each is in `ordersProgress.ts`. All numbers in `ordersFollow` are pieces.

**Written with the order.** An item has up to 60 deliveries (over the whole order), each with a day or without, and a place: `siteId` from `ordersFollow.places`, or words in `place`. With only `siteId` the place gets its name. `monthlyDays(from, times)` in the model gives the same day of each month; a month without that day gives its last one. Weekends stay, and holidays are not known.

**Where it comes from.** `fromStock` on a delivery says how many come from stock that is here; the rest is made. `ordersFollow.stock` says how many are free. Free is a pallet that has a place, and no job, shipment or move has it, nothing holds it back, and it is not too old. Boxes packed on paper sheets are not counted.

- With a day it becomes a **planned shipment** of the storage map (`stockShipments` with `orderId`), with its pallets booked, on its day, with the customer and the number of the order. It is the one thing in today's app that books pallets for a day, takes a part of a pallet, and is already on a list the warehouse opens. It makes no job, and the truck plan does not know it: that one plans jobs.
- Without a day whole pallets go to the order's job without a day, as if they were packed for it. So `fromStock: 2,500` on pallets of 1,000 is refused with `left: 2,000`. They come from one building when its whole pallets are enough, else from all. Pallets that had a job, or that hold more than is still needed, do not count.
- Nothing is booked while the order is in `CHECK` or `SENT`: the free number can go down. The start of the work (`confirm`, `agree`, `startAnyway`) then answers `STOCK_IS_LESS`. Show `numbers`, and either change the order or send it again with `makeMissing: true` (a new `requestId`), which makes what is missing.
- Two orders cannot get the same pallet: one of them is refused. A booked pallet has one shipment, also when only a part of it goes.

**Later, when they need it.** What has no day waits. By default it is made now, as one job without a day. With `whenNeeded: true` on the line no job is made until some is sent.

**Send some.** `ordersSends.send` takes a number, a day and a place from what waits. The order keeps its version.

- All of it is packed and here, besides what the deliveries need that the Planner was asked about already: it goes at once. Else the Planner gets a `SEND` question, and nothing changes until the yes. Who has both roles is not asked.
- A truck that takes a whole pallet may take more than was sent. What is asked then gets smaller to what still waits, the last one first: the question has the new `send.quantity` and a new `revision`, so an answer to the old number is a `VERSION_CONFLICT`. With nothing left the delivery and its question go. The history says it: `SEND_LESS` with the new number in `send`, or `SEND_TAKEN_BACK` with the number it had, both with `item`. `settle` does it, and the Planner's yes looks again.
- The job gives what is packed first, whole pallets before a part. Then there are two jobs: the part with fewer pallets gets the new number, so most stickers stay right. All of it: the job gets the day, unless some of it left before; that stays behind with the old job, which is closed then.
- `fromStock: true` takes all of it from other free stock, and the job makes so many fewer.
- `takeBack` lets it wait again, until something of it is on a truck. What was only made because they needed it is cancelled, when nothing of it is packed. It is refused with `WAREHOUSE_NOT_YOURS` when its jobs, its shipments or the job that makes them again are in a warehouse this person may not work with.

**The reminder.** When all that is made of an item is here and some of it waits, `salesOrderKept` gets a row, and the server calls itself after `remindDays` (30 until somebody saves another number; it counts for times that start later). Then the order is in Customer contact's list. The answers: `keep` (they asked; the same days again), `keep` with `until`, or `send`. A `send` before the reminder does not move it. No query reads the clock, and nothing goes through all orders.

**When they pay.** Only for an order in more than one part (`offer.paysSuggested` is there): `pays` in `confirm` is `EACH`, at each delivery, or `ORDER`, all when they order. Left out, it is what this customer had last time, else `EACH`. It is in `offer.pays` and on the confirmed version. There are no invoices yet.

### `ordersFollow.get`

`{revision, lines, more}`; a line is `{no, kind, productId?, text, unit, quantity, make?, whenNeeded?, tracked, left, arrived, returned?, deliveries, waits?, otherJobs}`.

- `deliveries`: `{kind, no, state, pieces, on, wantedOn?, place?, here, left, arrived, returned?, short, jobs, shipments, mayTakeBack}`, the first day first. `kind` is `DELIVERY` (`no` is that of the line's delivery) or `SEND` (`no` goes to `takeBack`). `wantedOn` is only there when the day became another one.
- `waits`: `{pieces, here, toMake, jobs, ready?: {since, remindAt, until?, due}}`, what has no day. `pieces - here - toMake` is not made by anybody yet.
- Boxes that left for a day that a change took away are in no delivery: they are in the line's `left` and its `arrived`, and are not in `waits`.
- A job in `deliveries`, `waits` and `otherJobs` is `{jobId, warehouseId, number, deliveryOn, status, cancelled, otherProduct?, ordered, here, left}`. `otherProduct{productId, sku, name}`: somebody gave it another product than the order has.
- `returned`, on a line, a delivery and a shipment: of what left, so many pieces the customer sent back later. Missing when none came back. They still count in `left` and `arrived`: nothing is made or sent again by itself, and a closed order stays closed. To send new ones, make a new order.
  - What they did not take at the door is not in it. It came back at once, never counted as sent, and is to be sent again.
  - Some of a pallet that several jobs share came back: nobody knows of which job, so it is left out until all of the pallet is back.
- `tracked: false`: a text line, or one without a job. The app knows only its days, so every state is `WAITING`; do not show it.
- `more`: more than 400 pallets left, so `arrived` may be too low.

| `state`   | Meaning                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| `NO_DAY`  | Not in an answer: it is `waits`                                                                            |
| `ASKED`   | The Planner has the question. `here` is what of it is packed already                                       |
| `WAITING` | Nothing of it is packed                                                                                    |
| `PACKED`  | `here` of `pieces` are packed                                                                              |
| `HERE`    | All packed or booked; some may have left                                                                   |
| `LEFT`    | All of it left                                                                                             |
| `ARRIVED` | Somebody said the customer has all of it. Only where the warehouse asks for arrivals; else it stays `LEFT` |

Two deliveries of an item on one day share a job: what is packed or left counts for the first of them, then the next.

### When somebody changes the work by hand

The order reads its jobs and shipments as they are now, and nobody changes them back.

- **The customer stays with the order.** A job of an unfinished order cannot change customer (`ORDER_JOB_CUSTOMER`). Its shipments can change dock within the customer only. A shipment to somebody else does not pick an order's pallets, and planning or sending one by hand is refused too (`ORDER_SHIPMENT_CUSTOMER`). Change the order, or cancel the shipment and plan a new one.
- **A job is made smaller, ended or cancelled, or a shipment is cancelled:** the delivery has `short`, so many that nobody makes or has. It is put right where it was changed: the Jobs page or the storage map.
- **Undo in the history of the storage map:** what an order did to a shipment (`byOrder` on the entry) is not undone there, it is changed in the order. What somebody did there by hand can be undone until the order counts on it: a shipment never comes back with more than the order has in it by now. Both are refused with `BY_ORDER` (`historyUndo.ts`).
- **A job gets another day:** `on` stays what was agreed; the job's own `deliveryOn` is beside it. Show both when they differ. A job without a day that got one there still keeps what waits.
- **A job gets another product:** that was on purpose, so its pieces still count. The job has `otherProduct`, and the history a line `JOBS_CHANGED` with `jobs` (its number) and `item` (what it makes now).
- **The job that kept what waits is cancelled:** it still waits, and `toMake` goes down. The next `send` asks the Planner and makes a new job.
- **An import makes the same work again under the factory's number:** the order does not know that job. It is in `otherJobs` of the line, to tell the person, when they may work with its warehouse. Nothing is guessed.

### Limits

Convex stops one call after 4,096 index ranges. `sales-order-size.integration.test.ts` keeps the largest orders below 3,500.

50 pallets from stock for a delivery and 100 in one change, and 200 that a change frees, moves and books together; 100 pallets that move when a job is split (`JOB_NOT_POSSIBLE` with `TOO_MANY_PALLETS`), each of which counts for two in the 200 of a change because it reads about 16 index ranges, while a whole job goes with all its pallets; 120 deliveries that came later in one order. Closing frees almost 200 pallets at once, and 100 in an order with the most jobs, deliveries and shipments (`READS` in `ordersClose.ts`).

One look for free stock opens 300 places. The products of one change share them, so each gets its part. When that was not enough, `more` and `STOCK_NOT_ALL_SEEN` say so, and no number is given as all there is.

## Rules to keep

- Everything that changes an order ends in `judgeOrder` (`ordersJudge.ts`) and `writeOrder` (`ordersWrite.ts`), so no question can be forgotten. A write goes through `runOrderCommand` or `changeOrder` (`ordersShared.ts`).
- No price is in `salesOrders`, `salesOrderLines` or `salesOrderDeliveries`. Prices are in `salesOrderPrices` and `salesOrderSums`, costs in `salesOrderCosts`.
- A confirmed version never changes. The next change copies it. What was sent of the rest is in `salesOrderSends`, not in the version.
- Every change of a running order ends in `settle` (`ordersKept.ts`): it gives the row's `open` and `onlyWaits`, who it waits for, and starts or ends the reminder.
- A new list of what is packed or left is never saved on the order. Read it with `readProgress`.
- Lines and deliveries keep their `no` in every version. Jobs, shipments, questions and answers go by it.
- A change of a running order is worked on through `atWork(order)`, a view with the change on top, and `saveOrder` writes it back into `order.change` until it is agreed. Never patch `salesOrders` yourself.
- The questions of what is agreed are kept under `old:` keys during a change. Read them with `readOldQuestions`.
- What a customer's order does to the stock goes through `convex/stock` (`addJob`, `changeJob`, `splitJob`, `finishJob`, `freePallets`, `bookFromStock`, `changeShipment`, `dropShipment`), so the book, the plans and the floor lists follow.

## A new question

Give it a kind in `QUESTIONS` with its `step` and `money`, its choices in `choicesFor`, its rule in `compareOrder`, and its facts in `OrderFacts`, which `judgeOrder` reads. Lists and waits follow.

## Screens

`src/features/sales/orders` has the list, a new order and one order, on `/sales/orders`. What an order shares with a quotation is one folder up: choosing the customer (`ChooseCustomer`), files (`SalesFiles`), the bar at the bottom (`DeskBar`), the groups of a list (`listParts`), the paper (`paper/`) and one write at a time (`useSalesCommand`).

- `useOrderDesk` holds one open order: the tab, what is typed, which version the tab is about, and which questions are for the reader. The tabs are `OrderTab`: Check, Deliveries, Confirm, Follow.
- **Deliveries** is a second view of the same typed order as Check (`deliveryDraft.ts` changes it), saved by the same `save` from the same bar. Who may not save reads the agreed days. Nothing fills in a day: a new delivery takes what waits and has no day until somebody gives one. "Every month" uses `monthlyDays`.
- **Confirm** asks when they pay only when the server suggests it (`offer.paysSuggested`). After `STOCK_IS_LESS` the bar offers to make the missing ones (`makeMissing`), and only a tap sends it. `confirm`, `agree` and `startAnyway` share this.
- **Follow** reads `ordersFollow.get` while the order runs, and after it closed. "Waits for a day" is the `waits` of a line, with the reminder of kept boxes on it (`keep`). Send some (`SendDialog`) opens filled in; the bar also has Change and Close, and only one of its buttons is the main one.
- The number of days of the reminder is on the quotation list (`ReminderSetting`), beside the low-price limit, for Customer contact. Both are one settings row with one version (`NumberSetting`).
- The list has the orders that only wait (`onlyWaits`) as their own group.
- A `SEND` question is no part of the check: `useOrderDesk` keeps it apart as `sends`, and it stands at the top of Follow with the same `QuestionCard`.
- `save` takes the whole order again, so `orderDraft` carries every field of a line and a delivery, also what Check does not show. A field that the server adds needs the same.
- `QuestionCard` shows only the `choices` of the server. A new kind of question needs its words in `SalesOrders.question`, its facts and labels in `QuestionCard`, and its answer in `useAnswerWords`.
- Nothing may stand for a part that was not sent. The Planner gets no `offer`, so there is no Confirm tab, no sum and no word about a paper.
- `orderPaperOf` makes the confirmation from `ordersReads.get`. A version that is not confirmed has the draft mark on it, and cannot be printed.
- The app does not send the confirmation. `confirm` only keeps how somebody gives it, and the page says so.
- The word of an order comes from `open` of the server, in the list and on its page. Somebody who may not see a question (`LOW_PRICE` for Customer contact) finds another role there (`PRICE`): `useOrderDesk` gives it as `hidden`, the band says only with whom it waits, and there is no button to confirm.
- The credit limit is `../CreditLimit`: one dialog, opened from the `CREDIT` question and from its card on the customer's page (`CustomerCreditLimit`, which the route puts into `CustomerWorkspace`). It renders nothing and asks nothing for anybody but the Price approver.
- The Price approver's parts of two questions are in `ApproverAnswers`: another deposit percent, and what is low about a low price, item by item. Customer contact has the one button with `firstDeposit` of the agreed percent and sends no `depositBps`.
- `Deposit` holds the panel (what is due, what came, take back, less than agreed) and the dialog for money that came. The panel is on Confirm, and on Follow while money is missing. The dialog is mounted by the page, so it survives the live change that starts the work.
- A change of a running order is a second version at work. `OrderScreen` reads it with `get {orderId, versionNo: change.versionNo}` and gives both to `useOrderDesk`: Check and Confirm show the change, Follow shows the order as it runs. Deliveries shows and edits the change too, as it uses `desk.order`; what belongs to the running order uses `desk.running`. When stock is less than the change takes, the bar of Confirm offers to make the missing ones, and `ChangeWork` then shows the jobs with them before anybody confirms.
- `ChangeOrder` writes a new change with its own draft (`changeDraftOf`: the agreed day of a delivery is the day asked for). `ChangeWork` shows `ordersChange.work`, and `useChangeWork` takes `jobsSeen` and `shipmentsSeen` from that same answer, so confirming sends back only what stood on the page. Confirm, agree and start are off until it is there.
- `ChangeOrder` and `CloseRest` are steps over the page (`useWorkflowStep`), so Back leaves them and asks when something was typed. Leave them after a write with `command.complete(() => step.complete(next))`. The same holds for a dialog that a write closes (`command.complete(() => setOpen(false))`): closing it while the write is pending asks whether to discard.
- When closing left nothing to send, the order keeps its last version. On Follow of a `CLOSED` order a delivery that did not leave reads as not sent, with no shortage warning.
- `CloseRest` shows the total after closing, and the discount on the whole when it changes, from `ordersClose.moneyAfter` with the same `lines` that `closeRest` gets. The button is off until it is there. The page works out no sum of its own.
- The low price card says "Counted with the discount for paying early." when a profit on it reads as enough. `profit.limitBps` is already the limit that counts, also when somebody lowered the setting.
- `OrderBand` says `desk.news` once after a step moved the order on (the deposit came, the change applies, part was closed).
- `useOrderCommand` says `ON_A_TRUCK` and `KEPT_ARE_HERE` otherwise when their `field` is an item of the order (`lines.N`), as in a change, than when a single delivery is sent or taken back.
- Every code above has its own sentence in `SalesOrders.errors`, or the general one in `Sales.errors`. An unknown one gets a plain sentence.
