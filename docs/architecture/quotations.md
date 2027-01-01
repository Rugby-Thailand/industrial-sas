# Quotations

The server of the quotations is in `convex/sales`, the pure rules in `convex/model/sales`, the [screens](#screens) in `src/features/sales`. A quotation goes Customer contact → Cost maker → Price setter → Customer contact → customer. A price under the limit goes to a Price approver before it is finished. Turning it on after a deploy, and going back: [sales launch](../operations/sales-launch.md).

In `convex/sales`, `reads.ts` is what the pages read, and `detail.ts` one quotation in full, part by part. `content.ts` opens the lines, prices and costs, `shared.ts` is one change of a quotation, and `common.ts` and `lists.ts` are shared with orders. The other files are named after their functions below.

## Roles and the switch

| Role (key)                         | Right                     | Step      |
| ---------------------------------- | ------------------------- | --------- |
| Customer contact (`SALES_CONTACT`) | `sales.quotation.contact` | `CONTACT` |
| Cost maker (`SALES_COST`)          | `sales.quotation.cost`    | `COST`    |
| Price setter (`SALES_PRICE`)       | `sales.quotation.price`   | `PRICE`   |
| Price approver (`SALES_APPROVER`)  | `sales.quotation.approve` | `APPROVE` |

- Nobody has these roles after a deploy, not even an Organization administrator. An administrator turns quotations on by giving people the roles in Access. Without a right every function below denies the call, so a screen or a menu shows only with one of the four.
- One person may have several roles and then gets all their parts together.
- The Planner has no part in a quotation and cannot open one. They get the [customer's orders](orders.md), without any money.

## Units

- `…Satang`: whole satang. `…E4`: ten-thousandths of a baht, for a cost each and extra costs. `…Bps`: hundredths of a percent (700 is 7%).
- A quantity is `{ units, scale }`: `units` is the quantity × 10^`scale`, with `scale` 0 to 3.
- Days are `YYYY-MM-DD`, times are epoch milliseconds.
- `quotationMoney` in `convex/model/sales/money.ts` works out all sums. A page uses the same function while somebody types; the server never takes a sum from the page. `priceForMargin` gives a price from a cost and a wanted profit.

### What one costs them

`paysForOne` (`convex/model/sales/paysEach.ts`) is the only place that works it out, in whole numbers: for the server, our screens, the customer's page and the orders. Without anything off it is the price. With `EACH` it is that price. Else it is the line after its discount, as on the paper, by its pieces, half up. The customer's page loads the file, so nothing about costs may go in it.

## Statuses

| Status         | Waits for  | Meaning                                                                |
| -------------- | ---------- | ---------------------------------------------------------------------- |
| `REQUEST`      | `CONTACT`  | Written down, no cost asked yet                                        |
| `COSTING`      | `COST`     | The cost is being worked out                                           |
| `QUESTION`     | `CONTACT`  | The Cost maker asked something                                         |
| `PRICING`      | `PRICE`    | The price is being set                                                 |
| `TO_APPROVE`   | `APPROVE`  | A Price approver is asked ([why](#a-low-price)). Others read `PRICING` |
| `READY`        | `CONTACT`  | Finished, not sent                                                     |
| `SENT`         | `CUSTOMER` |                                                                        |
| `CHANGE_ASKED` | `PRICE`    | The customer wants something else                                      |
| `ACCEPTED`     | `CONTACT`  | The customer said yes; `orders.fromQuotation` makes the order          |
| `ORDERED`      | `NOBODY`   | The [order](orders.md) was made; nothing changes here any more         |
| `LOST`         | `NOBODY`   |                                                                        |
| `DROPPED`      | `NOBODY`   | Not a price request after all                                          |

## Changing something

Every function is under `api.sales`. All take `requestId`. Those marked • also take `quotationId` and `expectedRevision`, the `revision` the page was opened with.

| Function                    | Who                | From                               | Arguments besides                                                                                                                                            | Then                                                                      |
| --------------------------- | ------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `requests.create`           | CONTACT            |                                    | `customerId, request, askForCost?`                                                                                                                           | `REQUEST` or `COSTING`                                                    |
| `requests.saveRequest` •    | CONTACT            | REQUEST, QUESTION                  | `request, customerId?`                                                                                                                                       | same                                                                      |
| `requests.askForCost` •     | CONTACT            | REQUEST, QUESTION                  | `request?, answer?`                                                                                                                                          | `COSTING`                                                                 |
| `requests.useEarlierCost` • | CONTACT            | REQUEST, QUESTION                  | `request?, earlierId`                                                                                                                                        | `PRICING`                                                                 |
| `requests.drop` •           | CONTACT            | REQUEST, QUESTION                  |                                                                                                                                                              | `DROPPED`                                                                 |
| `requests.bringBack` •      | CONTACT            | DROPPED                            |                                                                                                                                                              | `REQUEST`                                                                 |
| `costs.save` •              | COST               | COSTING; PRICING with PRICE too    | `lines[{lineId?, kind, productId?, text, unit, quantities, eachE4, extras}], note?, finish`                                                                  | same, `PRICING` on `finish`                                               |
| `costs.askContact` •        | COST               | COSTING                            | `question`                                                                                                                                                   | `QUESTION`                                                                |
| `costs.takeBack` •          | COST               | PRICING, TO_APPROVE                |                                                                                                                                                              | `COSTING`                                                                 |
| `prices.save` •             | PRICE              | PRICING                            | `lines[{lineId?, kind, productId?, text, unit, quantities[{units, scale, eachSatang?}], chosen, discount?, cost?}], discount?, terms, note?, ready, reason?` | same; on `ready` `READY`, or `TO_APPROVE` for a low price with a `reason` |
| `prices.startWithoutCost` • | PRICE              | REQUEST, QUESTION, COSTING         |                                                                                                                                                              | `PRICING`                                                                 |
| `prices.askCostMaker` •     | PRICE              | PRICING                            | `question`                                                                                                                                                   | `COSTING`                                                                 |
| `prices.takeBack` •         | PRICE              | READY, TO_APPROVE                  |                                                                                                                                                              | `PRICING`                                                                 |
| `prices.newVersion` •       | PRICE              | SENT, CHANGE_ASKED, ACCEPTED, LOST |                                                                                                                                                              | `PRICING`, `versionNo` + 1                                                |
| `approvals.answer` •        | APPROVE            | TO_APPROVE                         | `yes, words?` (a no needs `words`)                                                                                                                           | `READY`, `PRICING`                                                        |
| `sending.send` •            | CONTACT            | READY, SENT                        | `way: LINE, EMAIL or PRINT, groupId?`; see [LINE](#line)                                                                                                     | `SENT`                                                                    |
| `sending.answer` •          | CONTACT            | SENT, CHANGE_ASKED                 | `versionNo, kind: YES, NO or CHANGE, name?, poNumber?, message?, wishes?[{position, quantity?, eachSatang?}]`                                                | `ACCEPTED`, `LOST`, `CHANGE_ASKED`                                        |
| `lineSending.takeBack` •    | CONTACT            | SENT, before the message left      | `messageId`                                                                                                                                                  | `READY`, or same when it went another way too                             |
| `links.make` (an action)    | CONTACT            | once a version was sent            | `quotationId, linkNo`                                                                                                                                        | same                                                                      |
| `links.close`               | CONTACT            | any                                | `quotationId, linkNo`                                                                                                                                        | same                                                                      |
| `files.start`               | CONTACT/COST/PRICE | any open one                       | `quotationId, title, kind: DRAWING or OTHER, contentType, size` (no `requestId`)                                                                             | `uploadUrl`, then `finish`                                                |
| `files.finish`              | CONTACT/COST/PRICE | any open one                       | `quotationId, documentId`                                                                                                                                    | same                                                                      |
| `files.setForCustomer`      | CONTACT            | any open one                       | `quotationId, documentId, toCustomer`                                                                                                                        | same                                                                      |
| `files.remove`              | CONTACT/COST/PRICE | any open one                       | `quotationId, documentId`                                                                                                                                    | same                                                                      |
| `settings.save`             | APPROVE            |                                    | `lowPriceBps, expectedVersion`                                                                                                                               |                                                                           |

- `request` is `{what, quantities?, hopedSatang?, neededOn?, conditions?, cameBy?}`; `cameBy` is `LINE`, `EMAIL`, `PHONE`, `PAPER` or `OTHER`.
- A line is `PRODUCT` or `TEXT`. `eachE4` has one cost, or `null`, for each quantity in the same order. An extra is `{name, amountE4, per: ONCE or EACH}`.
- `chosen` is the place of the quantity that counts in the total. The other quantities print beside it.
- A discount is `{kind: PERCENT, value: bps}` or `{kind: AMOUNT, value: satang}`. A line may also have `{kind: EACH, value: satang}`, the price of one after the discount.
- A percentage counts for any quantity. Another discount was given for the chosen quantity: when `costs.save` takes that one away, the first is chosen and the discount goes too.
- A line that becomes `TEXT` loses its product.
- `terms` is `{paymentDays, depositBps?, earlyBps?, earlyDays?, toleranceBps?, validUntil?, deliveryOn?}`.
- `costs.save` and `prices.save` take the whole list of lines. A line that is left out goes away, except that the Price setter's own lines stay when a Cost maker leaves them out.
- The `note` of `costs.save` is the [note with the cost](#the-note-with-the-cost), the `note` of `prices.save` is the "Note on the paper", which the customer reads. Each save takes its note whole: left out, it goes away.
- In `prices.save`, `cost` is for the Price setter's own lines: left out keeps it, `null` clears it. Once a Cost maker gives such a line another cost, it is the Cost maker's (`addedBy: COST`).

**The answer.** `{ok: true, quotationId, revision, status, versionNo, replayed}`; send `revision` with the next save. Or `{ok: false, code, field?, changedBy?}`, and then nothing was saved. `settings.save` answers `{written: true, documentId, replayed}` or `{written: false, error: {code, field?}}`. The same `requestId` again gives the first answer with `replayed: true`.

| `code`                                                | Meaning                                                                                             |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `VERSION_CONFLICT`                                    | Somebody else saved first; `changedBy` is their name                                                |
| `STEP_IS_OVER`                                        | The quotation is past this step                                                                     |
| `NOT_FOUND`                                           | Not there, in another organization, or not theirs to open                                           |
| `FIELD_INVALID`                                       | `field` says which, such as `lines.0.text`                                                          |
| `REQUEST_ARGUMENT_CONFLICT`                           | One `requestId` was used for two different saves                                                    |
| `CUSTOMER_ARCHIVED`                                   | Choose an active customer                                                                           |
| `PRODUCTS_BELONG_TO_CUSTOMER`                         | The customer cannot change once an item is one of their products; make a new quotation              |
| `FILES_BELONG_TO_CUSTOMER`                            | The customer cannot change once there are files                                                     |
| `QUOTATION_CUSTOMER_FIXED`                            | The customer cannot change once a version was sent or a link was made                               |
| `NO_COST_TO_USE`                                      | The earlier quotation has no cost                                                                   |
| `COST_MISSING`                                        | Finish needs a cost on at least one line                                                            |
| `COST_MAKER_NEEDED`                                   | A product, kind, unit, quantity or cost of the Cost maker's line changed; use `prices.askCostMaker` |
| `LINE_MISSING`, `PRICE_MISSING`, `VALID_UNTIL_NEEDED` | Not ready: no line, a quantity without a price, no last day or one that is past                     |
| `LOW_PRICE_NEEDS_YES`                                 | [A low price](#a-low-price): save again with a `reason`                                             |
| `LINE_…`                                              | See [LINE](#line)                                                                                   |
| `OWN_LOW_PRICE`                                       | They asked for this yes themselves, and somebody else can give it                                   |
| `NOT_SENT`, `TOO_OFTEN`, `TOO_MANY_CODES`             | See [The customer's link](#the-customers-link)                                                      |
| `TOO_MANY_LINES`, `TOO_LARGE`                         | More than 20 lines; a sum that is too large                                                         |
| `TOO_MANY_FILES`, `UPLOAD_EXPIRED`, `FILE_WAS_SENT`   | More than 20 files; upload again; a file the customer has stays                                     |

## Reading

| Function                                           | Who                     | Answer                                                                                                                                                                       |
| -------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reads.waiting {}`                                 | any                     | For each of my steps `{step, quotations: row[], more}`, the longest wait first, at most 50                                                                                   |
| `reads.waitingCount {}`                            | any                     | `{count, more}` for Home                                                                                                                                                     |
| `reads.list {group, pageSize, cursor?, withMine?}` | any                     | `{quotations: row[], cursor?}`. `OPEN` leaves out what waits for me; `withMine: true` leaves nothing out, for when `waiting` has `more`. `DONE` is ordered, lost and dropped |
| `reads.find {text}`                                | any                     | `row[]`, at most 20, by the start of the number or the customer's name                                                                                                       |
| `reads.get {quotationId, versionNo?}`              | any                     | One quotation in full, or `null`. An older version has no `actions`                                                                                                          |
| `reads.history {quotationId, cursor?}`             | any                     | `{events: [{kind, versionNo, by, at, way?, text?}], cursor?}`, the newest first                                                                                              |
| `reads.people {at}`                                | any                     | `[{step, names, more}]`: who has each role. `at` is the page's time, rounded                                                                                                 |
| `reads.logo {}`                                    | any                     | `{mimeType, base64}` or `null`, for the paper                                                                                                                                |
| `reads.earlier {quotationId}`                      | CONTACT                 | Earlier quotations of this customer that have a cost, never what it is                                                                                                       |
| `lineSending.get {quotationId}`                    | CONTACT                 | `{groups, problem?, lastWay?, text?, hasLink, messages}`: where it can go in LINE, how this customer got the last one, and what happened, or `null`                          |
| `lineSending.checkLimit {quotationId, groupId}`    | CONTACT                 | `{room: ENOUGH, NOT_ENOUGH or NOT_KNOWN, left?, needs?}` (an action, as it asks LINE)                                                                                        |
| `links.get {quotationId}`                          | CONTACT, PRICE, APPROVE | `{linkNo, open, mayChange, madeBy?, madeAt?, opened?: {versionNo, at}}`, or `null` before a version was sent                                                                 |
| `settings.get {at?}`                               | PRICE, APPROVE          | `{lowPriceBps, mineBps, lowered?: {by, mine, fromBps}, version}`; 1,200 before anybody saved. `mineBps` is what counts for a price of the reader. `at` as in `reads.people`  |
| `files.sign {quotationId, documentIds}`            | any                     | `[{documentId, url, expiresAt}]` (a mutation, so an old link never comes from a cache)                                                                                       |

A row is `{quotationId, number, status, waitsFor, waitsSince, updatedAt, versionNo, customer, request, offer?: {totalSatang, validUntil?}}`.

## LINE

`sending.send` with `way: LINE` puts one message in the customer's LINE group. `convex/customerLine/messages.ts` sends, `convex/sales/lineSending.ts` decides what and when, and all the words are in `convex/model/sales/lineMessage.ts`.

- **Where.** The groups somebody connected with this customer on the organization's primary LINE account. With one usable group, `groupId` can be left out. With more, it is needed, and each group gets its own message.
- **When.** Nothing leaves for five seconds. While `canTakeBack` is true, `lineSending.takeBack` stops it; when nothing else of the version went out, the quotation is `READY` again with its earlier answer. The server decides, so the button follows `canTakeBack` and needs no clock.
- **Once.** One row in `customerLineMessages` for each version and LINE group. A try that may have reached LINE is only repeated with the same retry key, for 23 hours; LINE forgets a key after 24.
- **By itself.** When LINE is busy or silent it tries four times in about 11 minutes. Each time it asks again whether the group, the connection, the customer and the sender's right are still good, and whether this version is still the one that is `SENT`.
- **After a failure.** The quotation stays `SENT` but waits for `CONTACT`, `LINE` leaves `sentWays`, and the history gets `LINE_NOT_SENT` with the code as its text. `sending.send` again sends it again. With `LINE_NOT_SURE`, `LINE` stays in `sentWays`.
- **The right.** `sales.quotation.contact` is enough. It sends only these fixed words, to a group that somebody with the LINE right connected with this customer. Reading questions and writing replies keep their own LINE rights, and Customer contact gets neither.

A message is `{messageId, groupId, groupName, state, reason?, by, queuedAt, finishedAt?, canTakeBack, sendAgainUntil?}`; `state` is `WAITING`, `SENT`, `FAILED` or `TAKEN_BACK`.

| Code                                     | Where             | Meaning                                                                                                    |
| ---------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `LINE_NOT_CONNECTED`                     | `problem`, `send` | The organization has no LINE account                                                                       |
| `LINE_CONNECTION_CLOSED`                 | everywhere        | The account was disconnected, or LINE does not take its key                                                |
| `LINE_NO_GROUP`                          | `problem`, `send` | No group is connected with this customer                                                                   |
| `LINE_CHOOSE_GROUP`                      | `send`            | More than one can be used                                                                                  |
| `LINE_GROUP_PAUSED`, `LINE_GROUP_CLOSED` | everywhere        | Paused; disconnected, left, or not a group of this customer                                                |
| `LINE_CUSTOMER_CHANGED`                  | everywhere        | The customer is archived, or the group is another customer's now                                           |
| `LINE_ALREADY_LEFT`                      | `takeBack`        | Too late                                                                                                   |
| `LINE_NOT_NEEDED`                        | `reason`          | A new version or an answer came before it left                                                             |
| `LINE_NOT_ALLOWED`                       | `reason`          | The sender lost the right before it left                                                                   |
| `LINE_LIMIT_REACHED`                     | `reason`          | LINE's monthly limit; a group message counts once for each member                                          |
| `LINE_BUSY`, `LINE_REFUSED`              | `reason`          | LINE was busy each time; LINE said no                                                                      |
| `LINE_NOT_SURE`                          | `reason`, `send`  | LINE never confirmed: look in the group. Sending again is safe until `sendAgainUntil` and refused after it |

- **The link** is added when the message leaves, as a mutation has no random numbers that nobody can work out. `deliver` draws a code and puts `<app>/quotation#<code>` into the words itself. `claim` gets only its hash and keeps it on the open link, or opens the first one (`hasLink`). So no row and no log of arguments or answers holds a code, and `customerLineMessages.text` has the words without it.
  - It needs only the sender's right, asked at that moment, and does not count for the 30 of a person.
  - Each try has its own code and all of them open the link. LINE goes by the retry key alone, so the group gets one message, with the code of the try that arrived.
  - After a failure a link it opened stays open. That is harmless: the code was only in the memory of that try, so nobody has it, and the next message or `make` uses the same link. A message that is stopped before a try makes none.
  - `lineSending.get` has the words without the address in `text`, and `hasLink` says whether one is added. It is not when `STAFF_LINE_APP_ORIGIN` is missing (`convex/lib/appOrigin.ts`, shared with the staff bot) or the link has 100 codes.
- **An order confirmation** adds its id to `sourceId` in `customerLine/schema.ts`, its words, and its own test of "still wanted" in `wantedBy`. Nothing in `messages.ts` changes.

## Who gets what

A part somebody may not have is **not in the answer at all**, and is not read from its table.

| Part of `reads.get`                                                                                                                                        | Customer contact           | Cost maker                 | Price setter | Price approver |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------- | ------------ | -------------- |
| `number, status, waitsFor, waitsSince, revision, customer, request` (with the hoped price), `costFrom, people, actions, versions, versionNo, lines, files` | yes                        | yes, once a cost was asked | yes          | yes            |
| `orderId`: the order made from it                                                                                                                          | yes                        | never                      | yes          | yes            |
| `question`                                                                                                                                                 | only one to them           | yes                        | yes          | yes            |
| `offer`: `lines[{lineId, chosen, eachSatang, discount?}], discount?, terms, note?, money, readyAt?, sentAt?, sentWays, paper`                              | once this version is ready | never                      | yes          | yes            |
| `answer`                                                                                                                                                   | yes                        | never                      | yes          | yes            |
| `costs`: `[{lineId, eachE4, extras}]`                                                                                                                      | never                      | yes                        | yes          | yes            |
| `costNote`: `{text, by, mine}`, the note with the cost                                                                                                     | never                      | yes                        | yes          | yes            |
| `lowPrice`: `reason, by, at, answer?: {yes, words?, by, at}`, the last time a yes was asked for this version                                               | never                      | never                      | yes          | yes            |
| `profit`: `costSatang, baseSatang, profitSatang, marginBps, under, linesWithoutCost, limitBps, allowed?, costLineTaken?`                                   | never                      | never                      | yes          | yes            |

- `offer` in a row follows the same rule.
- `offer.sentWays` is empty until this version went, although the quotation still keeps the ways of the one before.
- `lines` has text, unit and quantities, no money. `offer.lines` and `costs` name the line by `lineId`.
- `actions` holds what this person may do now. Show buttons by it.
- In the history, the words of a question to the Cost maker are not for Customer contact, and the words of a customer's answer are not for the Cost maker. A line or an `answer` with `byLink: true` came from the customer by the link; `by` is then the customer's name.
- Only who may see profit hears of a low price. Everybody else reads `TO_APPROVE` as `PRICING`, with `waitsSince` as if nobody had asked, no `LOW_PRICE_…`, `COST_LINE_TAKEN` or `COST_LINE_REWORDED` line in the history, and the Price setter's name on a finished price and in `changedBy`. They may do exactly what they may do while a price is set. `shownStatus` and `turnOf` do this: never give out `status`, `waitsFor` or `waitsSince` of the row itself.
- A Price approver who asked does not have the question in `waiting` or `waitingCount`; it is in `list`.
- Files are one list for everybody who may open the quotation, and also show on the customer's page. A file with a supplier's price in it would show that price to Customer contact.

`tests/integration/sales-who-sees-what.integration.test.ts` reads every answer as each role. Add a new read there.

## The note with the cost

What the Cost maker tells the Price setter, such as "Board is up, ask me above 20,000". It may name a cost, so it is in a table of its own, `salesCostNotes`, one row for each version, and goes only to who may see a cost. It is never in the history, the audit, an error, a LINE message, the paper or the customer's page.

- It is about the whole cost, not one line. Only `costs.save` changes it.
- **Taken back or asked again:** it stays, and the Cost maker finds it in its field to change or clear. A question to the Cost maker does not touch it.
- **A new version** starts with a copy, like the costs. The sent version keeps its own.
- **An earlier cost used again** brings its note, in the name of who wrote it, and takes the place of a note that was there: the note explains the costs it came with.
- `by` is who wrote these words. Another Cost maker who saves without changing them does not become the writer.
- The price opens with it for the Price setter and the Price approver, also when it is only read. Who wrote it does not get it there (`mine`), and without a note nothing shows. "Ask …" for the Cost maker is then beside the note instead of on the line.

## A low price

- **What counts:** the profit of the whole price, with the discount for paying early (`terms.earlyBps`) taken off. It counts for every quantity on the paper, as the customer may take each of them at its price: of every line the one that leaves the least (`offeredMoney`). A fixed amount off, of a line or of everything, counts for the chosen ones alone. The sums and the profit that are shown stay those of the chosen ones. Only `profit.under` counts it; the profit that is shown does not.
- **Another line for one of the Cost maker's** needs the same yes, whatever its profit, as its cost is not what the Cost maker said. When somebody without the right to a cost takes such a line away, the version keeps `costLineTaken` and the history says who took which line. The yes is needed when a line of the Price setter's own has a price (`replacesCost`); only taking one away needs none. A new version copies the mark, and the next `costs.save` clears it.
- **A limit somebody lowered does not count for their own prices** until another Price approver saves it too, also the same number. Until then the one from before all their changes in a row counts (`limitFor`, `salesSettings.lowPriceChange`). The only Price approver goes by the new one at once, as they may say yes alone. `profit.limitBps` is the limit that counted.
- **Who finished the price** is on the version (`readyBy`, who asked when it needed a yes). An [order](orders.md#a-low-price-in-an-order) takes it with the price, so nobody allows a price of their own there. No answer has it.
- `prices.save` with `ready` and a price that needs a yes answers `LOW_PRICE_NEEDS_YES` and saves nothing. The same save with a `reason` saves the price and asks.
- A yes is for one version and these exact quantities, prices, costs and discounts, the one for paying early too (`priceKeyOf` in `convex/sales/lowPrice.ts`). When the price is taken back and finished again without changing them, it still counts. Words and conditions do not matter.
- Nobody answers their own question (`OWN_LOW_PRICE`), except the only Price approver, who also finishes their own low price without asking. Somebody who became the only one after asking takes the question back and finishes it.
- Nothing changes a price while it waits. `prices.takeBack` and `costs.takeBack` end the question.

## The customer's link

`links.make` answers `{ok: true, linkNo, replayed, linkCode?}`. **`linkCode` is given this one time**: only its hash is kept. The page is `QUOTATION_PATH#<code>` (`convex/model/sales/links.ts`); after `#` no server, log or link preview gets it. The link stays with the quotation and always shows the last version that was sent. While it only went by LINE and its message can still be taken back, that is the version before, if there is one, and an answer gets `VERSION_CONFLICT` (`versionForCustomer`).

- **One open link, many codes.** `make` while the link is open adds a code to it, and all codes stay good: the QR code on the printed paper, the message in LINE and a later version by mail each have their own. The limits for looks and answers are for the link, whatever the code. The history has `LINK_MADE` for the first code only.
- **`links.close` stops all of them at once**, and is the only way. After it, `make` opens the next link.
- **`linkNo`** comes from `links.get`: the open link, or the number the next one gets (1 at first). After somebody closed the link, a page that still shows it is refused with `VERSION_CONFLICT` and opens none by accident. Two people at the same time both get a code that works.
- **100 codes** for one link (`TOO_MANY_CODES`; close it to go on), and 30 in ten minutes for one person.

Functions of the page, without a login, all in `convex/sales/customerPage.ts`:

| Function                                                                                                    | Answer                                                |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `customerPage.open {code}` (a mutation)                                                                     | `{ok: true, paper, logo, state}`                      |
| `customerPage.answer {code, versionNo, sentAt, kind, name?, poNumber?, message?, wishes?}`                  | `{ok: true, state}`                                   |
| `POST` to `QUOTATION_FILE_PATH` on the Convex site address, with `{code, versionNo, sentAt, place}` as text | the file, or the refusal as JSON with 404, 409 or 429 |

- `paper` is what the paper says: `number, versionNo, sentAt, date, company, customer, preparedBy, sentBy, lines[{text, unit, quantities, chosen, discount?, netSatang}], discount?, terms, note?, money, files[{place, title, mimeType}]`. `note` is the "Note on the paper", which our own paper prints too. `preparedBy` and `sentBy` are real names or missing: `nameOnPaper` (`convex/sales/paper.ts`) leaves out an email address, an id and a deleted user.
- `state` is `{can, ended, answer?}`. Show buttons by `can`. It is empty after a yes or a no and while another price is worked on. After the last day (`ended`) it has no `YES`, and `CHANGE` needs no words: "ask for a new price". `answer` has words only when they were typed on this page.
- A `YES` needs a `name`. The same answer again answers the same and does nothing.

| `code` of a refusal | What the page does                                                                                   |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| `NOT_FOUND`         | "This link is closed." Closed, never a code, customer archived, business not active: always the same |
| `TOO_OFTEN`         | Try again in ten minutes                                                                             |
| `VERSION_CONFLICT`  | There is another price: `open` again                                                                 |
| `STEP_IS_OVER`      | Answered already, or another price is worked on or may still be taken back: `open` again             |
| `PRICE_ENDED`       | Offer to ask for a new price                                                                         |
| `FIELD_INVALID`     | `field` says which                                                                                   |

- In ten minutes: 30 wrong codes from one address (an IPv6 /64 is one), then nothing is looked up for it; 120 looks and 10 answers for one link (`LINK_LIMITS`). The browser has to call Convex itself: through a server of ours all customers would be one address.
- Opening never answers. The first time each version is opened is `opened` in `links.get` and `LINK_OPENED` in the history; programs that open links by themselves do not count (`isProgram`).
- A file is on the page when it was on the paper, is still marked for the customer and is not archived.
- `convex/sales/answers.ts` has the rules of an answer, for `sending.answer` and for the page.
- The page sends `noindex` and `no-referrer`, as `/driver` does.

`tests/integration/sales-customer-link.integration.test.ts` compares the whole answer. A field more is a decision.

### The page itself

`src/features/customerQuotation`, at `/quotation` in Thai and `/quotation/en` in English (`src/app/quotation/[[...locale]]`, a root layout of its own). Links name no language.

- `pageScript.ts` runs before the page: it takes the code out of the address and keeps it in the tab, so a reload and the other language work. What is typed is kept there too, as text. A new version keeps the words and drops the numbers.
- It calls Convex with single requests (`server.ts`, no open line): `open` once for each opening, after "Try again", when an answer was refused because the quotation changed, and when the customer comes back to the page after a minute or more with no form open. An answer always names the version on the screen, so a new price is shown and never taken.
- `paper.ts` turns the answer of `open` into the `PaperData` of our own paper. It takes the sums the server sent. `PaperForPrinter` keeps the A4 page ready, so the button and the browser's own menu print the same.
- The browser inside LINE cannot print or save a file. There the page offers a link with `openExternalBrowser=1`, which LINE opens in the phone's own browser, with the code after `#`. Other apps get "Copy the link".
- Nothing internal may be in what the page loads. `no-internals-on-the-customers-quotation` checks the imports, and `tests/e2e/smoke/headers.spec.ts` reads the built files. Its words are the namespace `QuotationPage` and three of `App` (`quotationMessages`). Nothing about the page is reported to Sentry.

## Rules to keep

- Only `convex/sales/content.ts` opens `salesLineCosts`, `salesCostNotes` and `salesQuotationProfits`. A cost or a profit is never on a row with a price.
- A write goes through `changeQuotation` in `convex/sales/shared.ts`: right, organization, step, revision, repeated call, history and audit. The audit row names fields, never words or sums.
- A version that was sent never changes, and keeps the names and addresses of that day in `paper`. The next change is `prices.newVersion`.
- A price under the limit needs a yes; `convex/sales/lowPrice.ts` decides. `profit.allowed` and the history keep who gave it. The limit is compared before rounding.
- A new limit counts from the next save of a price, and later for who lowered it (`limitFor`). Never compare a price with `limitOf`.
- Numbers are `QT-0001` and up, from `convex/lib/documentNumbers.ts`, without gaps for one organization.

## Screens

`src/features/sales`, at `/sales/quotations`. The menu, search, Home and the pages show them only to somebody with one of the four rights (`SalesGate`).

- `QuotationList`, `NewQuotation` and `QuotationScreen` are the three pages. `useQuotationDesk` holds one open quotation: a draft for the request, the cost and the price, one write at a time, the tab, and what to do when somebody else saved first.
- Words for somebody else (a question, why so low, what the customer said) are held by `useQuotationDesk` too, so another tab keeps them and leaving asks. An older version is a step of its own (`useVersionStep`), on the order's page too, and Back returns to the newest.
- Buttons follow `actions` from the server (`desk.may`), and the tabs follow the rights. A step that is over opens the tab of the next one this person has.
- `priceLine.ts` and `priceDraft.ts` turn what is typed into `quotationMoney`, so the figures on the page are the server's.
- `paper/QuotationPaper.tsx` draws the paper from `PaperData` alone: no cost, no profit, no user. `paperOf` makes that from `reads.get`, sums included (`money`). The page of the customer and the order confirmation give their own `PaperData`, with `title` for another kind of paper, `accepted` for the customer's yes and `corner` for a QR code. `PaperView` fits it to the screen; `PaperPrint` prints it through `PrintSheet`. `paper/index.ts` is for whoever is not our own people, so nothing it exports may import how a price is made.
- **Low price.** `PriceTab.tsx` asks for the reason in the bar, right above "Ask …" (`desk.savePrice(true, true)`). It also asks when the server refuses with `LOW_PRICE_NEEDS_YES`, as a yes or the limit may have changed. The page goes by `mineBps`, and says when a line was replaced or only the discount for paying early brings it under. `Decide.tsx` is the whole price for whoever may answer, by `actions`. `Band.tsx` has who asks and why, and the words of a no.
- **Sending.** `useSending.ts` holds every way out. The first way is `lastWay` of `lineSending.get`, then how the request came. `LineSheet.tsx` shows the words before a LINE message, and `LineState.tsx` says for each group where it is, with Undo from `canTakeBack`. When LINE cannot be used, paper comes first and the reason stands next to it.
- **Link.** `useCustomerLink.ts` makes a code only on a tap: copy, QR code or print. `LinkCard.tsx` shows it, and `paper/ScanCorner.tsx` is the QR code on the printed paper. A print marks the version as sent first, as there is no link before that, and prints without a code when none can be made.
- Paper: the totals and the signatures share a page. Later pages carry the number and the page in the top margin (`PageMarks`), which Safari does not draw.
- A dialog that opens or closes after a write waits for `command.complete`. Before that the write still holds the page, and Back would ask to discard.
- `CustomerAnswer.tsx` has the customer's answer, with their numbers next to ours. "Start version …" puts them in the next price.
- A refusal code or history kind without words of its own gets a plain sentence. Add words in `Sales.errors` and `Sales.history`.
