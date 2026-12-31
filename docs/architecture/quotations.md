# Quotations

The server of the quotations is in `convex/sales`, the pure rules in `convex/model/sales`, the [screens](#screens) in `src/features/sales`. A quotation goes Customer contact → Cost maker → Price setter → Customer contact → customer.

## Roles and the switch

| Role (key)                         | Right                     | Step      |
| ---------------------------------- | ------------------------- | --------- |
| Customer contact (`SALES_CONTACT`) | `sales.quotation.contact` | `CONTACT` |
| Cost maker (`SALES_COST`)          | `sales.quotation.cost`    | `COST`    |
| Price setter (`SALES_PRICE`)       | `sales.quotation.price`   | `PRICE`   |
| Price approver (`SALES_APPROVER`)  | `sales.quotation.approve` | `APPROVE` |

- Nobody has these roles after a deploy, not even an Organization administrator. An administrator turns quotations on by giving people the roles in Access. Without a right every function below denies the call, so a screen or a menu shows only with one of the four.
- One person may have several roles and then gets all their parts together.
- The Planner joins with the orders: a right in `featureRegistry.ts`, a role in `permissions.ts` and a step in `model/sales/quotations.ts`.

## Units

- `…Satang`: whole satang. `…E4`: ten-thousandths of a baht, for a cost each and extra costs. `…Bps`: hundredths of a percent (700 is 7%).
- A quantity is `{ units, scale }`: `units` is the quantity × 10^`scale`, with `scale` 0 to 3.
- Days are `YYYY-MM-DD`, times are epoch milliseconds.
- `quotationMoney` in `convex/model/sales/money.ts` works out all sums. A page uses the same function while somebody types; the server never takes a sum from the page. `priceForMargin` gives a price from a cost and a wanted profit.

## Statuses

| Status         | Waits for  | Meaning                                                |
| -------------- | ---------- | ------------------------------------------------------ |
| `REQUEST`      | `CONTACT`  | Written down, no cost asked yet                        |
| `COSTING`      | `COST`     | The cost is being worked out                           |
| `QUESTION`     | `CONTACT`  | The Cost maker asked something                         |
| `PRICING`      | `PRICE`    | The price is being set                                 |
| `READY`        | `CONTACT`  | Finished, not sent                                     |
| `SENT`         | `CUSTOMER` |                                                        |
| `CHANGE_ASKED` | `PRICE`    | The customer wants something else                      |
| `ACCEPTED`     | `CONTACT`  | The customer said yes; the order comes with the orders |
| `LOST`         | `NOBODY`   |                                                        |
| `DROPPED`      | `NOBODY`   | Not a price request after all                          |

## Changing something

Every function is under `api.sales`. All take `requestId`. Those marked • also take `quotationId` and `expectedRevision`, the `revision` the page was opened with.

| Function                    | Who                | From                               | Arguments besides                                                                                                                                   | Then                                          |
| --------------------------- | ------------------ | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `requests.create`           | CONTACT            |                                    | `customerId, request, askForCost?`                                                                                                                  | `REQUEST` or `COSTING`                        |
| `requests.saveRequest` •    | CONTACT            | REQUEST, QUESTION                  | `request, customerId?`                                                                                                                              | same                                          |
| `requests.askForCost` •     | CONTACT            | REQUEST, QUESTION                  | `request?, answer?`                                                                                                                                 | `COSTING`                                     |
| `requests.useEarlierCost` • | CONTACT            | REQUEST, QUESTION                  | `request?, earlierId`                                                                                                                               | `PRICING`                                     |
| `requests.drop` •           | CONTACT            | REQUEST, QUESTION                  |                                                                                                                                                     | `DROPPED`                                     |
| `requests.bringBack` •      | CONTACT            | DROPPED                            |                                                                                                                                                     | `REQUEST`                                     |
| `costs.save` •              | COST               | COSTING; PRICING with PRICE too    | `lines[{lineId?, kind, productId?, text, unit, quantities, eachE4, extras}], finish`                                                                | same, `PRICING` on `finish`                   |
| `costs.askContact` •        | COST               | COSTING                            | `question`                                                                                                                                          | `QUESTION`                                    |
| `costs.takeBack` •          | COST               | PRICING                            |                                                                                                                                                     | `COSTING`                                     |
| `prices.save` •             | PRICE              | PRICING                            | `lines[{lineId?, kind, productId?, text, unit, quantities[{units, scale, eachSatang?}], chosen, discount?, cost?}], discount?, terms, note?, ready` | same, `READY` on `ready`                      |
| `prices.startWithoutCost` • | PRICE              | REQUEST, QUESTION, COSTING         |                                                                                                                                                     | `PRICING`                                     |
| `prices.askCostMaker` •     | PRICE              | PRICING                            | `question`                                                                                                                                          | `COSTING`                                     |
| `prices.takeBack` •         | PRICE              | READY                              |                                                                                                                                                     | `PRICING`                                     |
| `prices.newVersion` •       | PRICE              | SENT, CHANGE_ASKED, ACCEPTED, LOST |                                                                                                                                                     | `PRICING`, `versionNo` + 1                    |
| `sending.send` •            | CONTACT            | READY, SENT                        | `way: LINE, EMAIL or PRINT, groupId?`; see [LINE](#line)                                                                                            | `SENT`                                        |
| `sending.answer` •          | CONTACT            | SENT, CHANGE_ASKED                 | `versionNo, kind: YES, NO or CHANGE, name?, poNumber?, message?, wishes?[{position, quantity?, eachSatang?}]`                                       | `ACCEPTED`, `LOST`, `CHANGE_ASKED`            |
| `lineSending.takeBack` •    | CONTACT            | SENT, before the message left      | `messageId`                                                                                                                                         | `READY`, or same when it went another way too |
| `files.start`               | CONTACT/COST/PRICE | any open one                       | `quotationId, title, kind: DRAWING or OTHER, contentType, size` (no `requestId`)                                                                    | `uploadUrl`, then `finish`                    |
| `files.finish`              | CONTACT/COST/PRICE | any open one                       | `quotationId, documentId`                                                                                                                           | same                                          |
| `files.setForCustomer`      | CONTACT            | any open one                       | `quotationId, documentId, toCustomer`                                                                                                               | same                                          |
| `files.remove`              | CONTACT/COST/PRICE | any open one                       | `quotationId, documentId`                                                                                                                           | same                                          |
| `settings.save`             | APPROVE            |                                    | `lowPriceBps, expectedVersion`                                                                                                                      |                                               |

- `request` is `{what, quantities?, hopedSatang?, neededOn?, conditions?, cameBy?}`; `cameBy` is `LINE`, `EMAIL`, `PHONE`, `PAPER` or `OTHER`.
- A line is `PRODUCT` or `TEXT`. `eachE4` has one cost, or `null`, for each quantity in the same order. An extra is `{name, amountE4, per: ONCE or EACH}`.
- `chosen` is the place of the quantity that counts in the total. The other quantities print beside it.
- A discount is `{kind: PERCENT, value: bps}` or `{kind: AMOUNT, value: satang}`. A line may also have `{kind: EACH, value: satang}`, the price of one after the discount.
- `terms` is `{paymentDays, depositBps?, earlyBps?, earlyDays?, toleranceBps?, validUntil?, deliveryOn?}`.
- `costs.save` and `prices.save` take the whole list of lines. A line that is left out goes away, except that the Price setter's own lines stay when a Cost maker leaves them out.
- In `prices.save`, `cost` is for the Price setter's own lines: left out keeps it, `null` clears it.

**The answer.** `{ok: true, quotationId, revision, status, versionNo, replayed}`; send `revision` with the next save. Or `{ok: false, code, field?, changedBy?}`, and then nothing was saved. `settings.save` answers `{written: true, documentId, replayed}` or `{written: false, error: {code, field?}}`. The same `requestId` again gives the first answer with `replayed: true`.

| `code`                                                | Meaning                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| `VERSION_CONFLICT`                                    | Somebody else saved first; `changedBy` is their name                            |
| `STEP_IS_OVER`                                        | The quotation is past this step                                                 |
| `NOT_FOUND`                                           | Not there, in another organization, or not theirs to open                       |
| `FIELD_INVALID`                                       | `field` says which, such as `lines.0.text`                                      |
| `REQUEST_ARGUMENT_CONFLICT`                           | One `requestId` was used for two different saves                                |
| `CUSTOMER_ARCHIVED`                                   | Choose an active customer                                                       |
| `FILES_BELONG_TO_CUSTOMER`                            | The customer cannot change once there are files                                 |
| `NO_COST_TO_USE`                                      | The earlier quotation has no cost                                               |
| `COST_MISSING`                                        | Finish needs a cost on at least one line                                        |
| `COST_MAKER_NEEDED`                                   | A quantity or cost of the Cost maker's line changed; use `prices.askCostMaker`  |
| `LINE_MISSING`, `PRICE_MISSING`, `VALID_UNTIL_NEEDED` | Not ready: no line, a quantity without a price, no last day or one that is past |
| `LOW_PRICE_NEEDS_YES`                                 | Under the limit; asking for the yes is part S3                                  |
| `LINE_…`                                              | See [LINE](#line)                                                               |
| `TOO_MANY_LINES`, `TOO_LARGE`                         | More than 20 lines; a sum that is too large                                     |
| `TOO_MANY_FILES`, `UPLOAD_EXPIRED`, `FILE_WAS_SENT`   | More than 20 files; upload again; a file the customer has stays                 |

## Reading

| Function                                        | Who            | Answer                                                                                          |
| ----------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------- |
| `reads.waiting {}`                              | any            | For each of my steps `{step, quotations: row[], more}`, the longest wait first, at most 50      |
| `reads.waitingCount {}`                         | any            | `{count, more}` for Home                                                                        |
| `reads.list {group, pageSize, cursor?}`         | any            | `{quotations: row[], cursor?}`. `OPEN` leaves out what waits for me; `DONE` is lost and dropped |
| `reads.find {text}`                             | any            | `row[]`, at most 20, by the start of the number or the customer's name                          |
| `reads.get {quotationId, versionNo?}`           | any            | One quotation in full, or `null`. An older version has no `actions`                             |
| `reads.history {quotationId, cursor?}`          | any            | `{events: [{kind, versionNo, by, at, way?, text?}], cursor?}`, the newest first                 |
| `reads.people {at}`                             | any            | `[{step, names, more}]`: who has each role. `at` is the page's time, rounded                    |
| `reads.logo {}`                                 | any            | `{mimeType, base64}` or `null`, for the paper                                                   |
| `reads.earlier {quotationId}`                   | CONTACT        | Earlier quotations of this customer that have a cost, never what it is                          |
| `lineSending.get {quotationId}`                 | CONTACT        | `{groups, problem?, text?, messages}`: where it can go in LINE and what happened, or `null`     |
| `lineSending.checkLimit {quotationId, groupId}` | CONTACT        | `{room: ENOUGH, NOT_ENOUGH or NOT_KNOWN, left?, needs?}` (an action, as it asks LINE)           |
| `settings.get {}`                               | PRICE, APPROVE | `{lowPriceBps, version}`; 1,200 before anybody saved                                            |
| `files.sign {quotationId, documentIds}`         | any            | `[{documentId, url, expiresAt}]` (a mutation, so an old link never comes from a cache)          |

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

- **The link** joins in `customerLink` in `lineSending.ts`: it returns the address, or nothing. The stored words are removed once a message is sent, refused or taken back, because they can hold it.
- **An order confirmation** adds its id to `sourceId` in `customerLine/schema.ts`, its words, and its own test of "still wanted" in `wantedBy`. Nothing in `messages.ts` changes.

## Who gets what

A part somebody may not have is **not in the answer at all**, and is not read from its table.

| Part of `reads.get`                                                                                                                                        | Customer contact           | Cost maker                 | Price setter | Price approver |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------- | ------------ | -------------- |
| `number, status, waitsFor, waitsSince, revision, customer, request` (with the hoped price), `costFrom, people, actions, versions, versionNo, lines, files` | yes                        | yes, once a cost was asked | yes          | yes            |
| `question`                                                                                                                                                 | only one to them           | yes                        | yes          | yes            |
| `offer`: `lines[{lineId, chosen, eachSatang, discount?}], discount?, terms, note?, money, readyAt?, sentAt?, sentWays, paper`                              | once this version is ready | never                      | yes          | yes            |
| `answer`                                                                                                                                                   | yes                        | never                      | yes          | yes            |
| `costs`: `[{lineId, eachE4, extras}]`                                                                                                                      | never                      | yes                        | yes          | yes            |
| `profit`: `costSatang, baseSatang, profitSatang, marginBps, under, linesWithoutCost, limitBps, allowed?`                                                   | never                      | never                      | yes          | yes            |

- `offer` in a row follows the same rule.
- `lines` has text, unit and quantities, no money. `offer.lines` and `costs` name the line by `lineId`.
- `actions` holds what this person may do now. Show buttons by it.
- In the history, the words of a question to the Cost maker are not for Customer contact, and the words of a customer's answer are not for the Cost maker. That a low price was allowed is only for the Price setter and the approver.
- Files are one list for everybody who may open the quotation, and also show on the customer's page. A file with a supplier's price in it would show that price to Customer contact.

`tests/integration/sales-who-sees-what.integration.test.ts` reads every answer as each role. Add a new read there.

## Rules to keep

- Only `convex/sales/content.ts` opens `salesLineCosts` and `salesQuotationProfits`. A cost or a profit is never on a row with a price.
- A write goes through `changeQuotation` in `convex/sales/shared.ts`: right, organization, step, revision, repeated call, history and audit. The audit row names fields, never words or sums.
- A version that was sent never changes, and keeps the names and addresses of that day in `paper`. The next change is `prices.newVersion`.
- A price under the limit needs a yes. `convex/sales/lowPrice.ts` decides, and is where part S3 adds the asking. The one exception is the only approver, who may finish their own low price; `profit.allowed` and the history keep it. The limit is compared before rounding.
- A new limit counts from the next save of a price.
- Numbers are `QT-0001` and up, from `convex/lib/documentNumbers.ts`, without gaps for one organization.

## Screens

`src/features/sales`, at `/sales/quotations`. The menu, search, Home and the pages show them only to somebody with one of the four rights (`SalesGate`).

- `QuotationList`, `NewQuotation` and `QuotationScreen` are the three pages. `useQuotationDesk` holds one open quotation: a draft for the request, the cost and the price, one write at a time, the tab, and what to do when somebody else saved first.
- Buttons follow `actions` from the server (`desk.may`), and the tabs follow the rights. A step that is over opens the tab of the next one this person has.
- `priceLine.ts` and `priceDraft.ts` turn what is typed into `quotationMoney`, so the figures on the page are the server's.
- `paper/QuotationPaper.tsx` draws the paper from `PaperData` alone: no cost, no profit, no user. `paperOf` makes that from `reads.get`. The page of the customer and the order confirmation give their own `PaperData`, with `title` for another kind of paper, `accepted` for the customer's yes and `corner` for a QR code. `PaperView` fits it to the screen; `PaperPrint` prints it through `PrintSheet`.
- Places for what comes later: the yes to a low price in `LowPrice` (`PriceTab.tsx`), the choice of a LINE group in `SendButton.tsx`, and the link at the top of `CustomerTab.tsx`.
- A refusal code or history kind without words of its own gets a plain sentence. Add words in `Sales.errors` and `Sales.history`.
