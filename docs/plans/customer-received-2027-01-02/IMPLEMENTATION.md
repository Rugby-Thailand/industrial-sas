# Implementation: customer chats and deliveries

Approved on 2027-01-02: "full implementation plan then send sub agent to implement each things then audit fix and merge".
What and why is in `PLAN.md`. This file says how, who owns which files, and when a part is done. Where the two differ, this
file counts.

## Parts

| PR  | Branch                   | Steps of the plan | Builders                | Waits for |
| --- | ------------------------ | ----------------- | ----------------------- | --------- |
| 1   | `feat/customer-chats`    | 1 and 2           | A server, then B screen | nothing   |
| 2   | `feat/customer-problems` | 3 and 5           | C server and screen     | nothing   |
| 3   | `feat/on-the-road`       | 4                 | D server and screen     | nothing   |

C and D do not touch `convex/customerLine` or `src/features/customerLine`. Two things join them to the chats: "Save as problem" on
a message, which is in PR 1 because PR 2 was on `main` first, and the question to the customer, the last commit of PR 3.

Every part: audit by a second agent that did not write it, fixes, green `check`, merge. A merge deploys production.

## Rules for every builder

- Read `AGENTS.md`, `docs/architecture/module-map.md` (the parts about your files), `convex/_generated/ai/guidelines.md` and
  `docs/design/component-lookup.md` before writing. Use what is there; no new dependency and no new UI primitive.
- Plain words in both languages, `messages/th` and `messages/en`, in parity. Few words, few taps, nothing explained that can be
  seen. Phone controls are drawn 32 to 36 px with a larger invisible touch area.
- No clock in a query. Every read is bounded. A list never reads what only the open record needs.
- Every public function checks its right on the server. No LINE ID, sealed secret, R2 key or code leaves the server or goes into
  a log.
- New tables go into `convex/lib/schemaPolicy.ts` and, where a key is unique, `convex/lib/uniquenessContracts.ts`. New public
  functions go into `tests/fixtures/convex-registrations.json` and `public-api-examples.ts`.
- Delete what you replace, with its words and tests. No flag and no second way for the old behaviour.
- Checks while working: `pnpm check:fast`. Before the last commit also `pnpm typecheck`, `pnpm exec convex typecheck`,
  `pnpm check:graph`, `pnpm arch:score`, and the integration tests of your files. Leave the full suite to CI.
- Commit in small steps on your branch. Do not push and do not open a PR. No AI attribution in commits.

## PR 1: chats

### Tables (`convex/customerLine/schema.ts`)

Production has no row in any of the tables that change (counted 2027-01-02, counted again before the merge), so there is no
migration.

`customerLineChats` replaces `customerLineGroups`. One row for each LINE group or person of one connection, for good: a group
that the bot joins again is the same chat, with the same customer.

| Field                          | Meaning                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------- |
| `connectionId`, `lineId`       | The chat in LINE. `lineId` is the group's or the person's. Unique together              |
| `kind`                         | `GROUP` or `PERSON`                                                                     |
| `state`                        | `NEW` nobody said whose it is, `LINKED`, `NOT_CUSTOMER`                                 |
| `customerId`, `linkedAt`, `by` | Set with `LINKED`                                                                       |
| `lineName`                     | LINE's name. Of a group it is deleted when the chat is linked (data policy 3.2.3)       |
| `name`                         | What staff call it. Optional; the customer's name is shown without it                   |
| `away`                         | The bot is not in the group, or the person blocked it. Nothing can be sent              |
| `friend`                       | `true` after `follow`, `false` after `unfollow`, missing when LINE never said           |
| `movedAt`                      | LINE's time of the last join, leave, follow or unfollow. An older one is ignored        |
| `waitingSince`                 | The first message nobody answered. Missing: nobody waits                                |
| `remindAt`                     | Comes back to "Needs you" then                                                          |
| `lastAt`, `lastInAt`, `last`   | For the list: time, last message of the customer, and a short preview with who wrote it |
| `noticeAt`                     | When the chat was told that it is saved                                                 |
| `version`                      | For changes by staff                                                                    |

Indexes: by connection with `lineId`, `waitingSince`, `remindAt`, `lastAt`, and `customerId` with `lastAt`. A missing field sorts
first, so read `waitingSince` and `remindAt` with a lower bound.

`customerLinePeople` replaces `customerLineContacts`: chat, LINE's user ID, name, when the name was read. Verification, roles
and `present` go: everybody in the group sees everything anyway.

`customerLineMessages` holds every message of a chat, in and out. It grows from the table of the same name, which keeps its send
fields (state, reason, leavesAt, retryKey, keyMadeAt, attempts, uncertain, lease) for messages that go out:

- `chatId`, `at` (LINE's time; for ours the time it was queued), `from` `CUSTOMER` | `STAFF` | `APP`.
- `kind`: `TEXT`, `IMAGE`, `VIDEO`, `AUDIO`, `FILE`, `STICKER`, `PLACE`, `PAPER` (a quotation, with `sourceId` and `versionNo`),
  `NOTE` (written by the app in the thread only, never sent).
- `lineMessageId` and `personId` for what came in. Without `personId`: "Someone in the group".
- `text`, `editedAt`, `deletedAt`. `file`: R2 key, name, type, size, state `LOADING` | `READY` | `TOO_LARGE` | `GONE`.
- `queuedByUserId` for staff. `clientId` from the browser, so one tap sends once.

Indexes: chat with `at`; connection with `lineMessageId`; the one of the quotations stays.

`customerLineQuestions` goes. `customerLineEvents` and the routes stay. The connection gets `note` (the words of the notice) and
loses `intakeActiveDuringSetup`.

### What comes in (`transportWebhook.ts`, `events.ts`)

- Take `source.type` `group` and `user`. `room` stays out.
- Events: `message` of every kind, `messageEdited`, `unsend`, `join`, `leave`, `follow`, `unfollow`. Member events go.
- Save from the first message, in `setup` and `active`, linked or not. `NOT_CUSTOMER` saves nothing, not even a preview.
- Text up to LINE's 5,000 characters, never cut.
- A message sets `waitingSince` only when it is empty, and clears `remindAt`. It never moves `lastAt` backwards.
- Sort by LINE's time. The same event or message twice does nothing. An unsend that comes first wins over its message.
- An unsend deletes the text, the file and the preview, and leaves the row. When it was the only message waiting, nobody waits
  any more.
- The webhook answers after one mutation. Names, files and the notice are done by scheduled actions.
- The notice goes out with the reply token of the first event that has one, so it is free. Claim it in the mutation, so two
  events do not send it twice. A failure frees the claim for the next event. Default words, Thai then English: messages in this
  chat are saved by {name of the account} to look after you; a link to `/privacy`. Staff can change the words in the settings.
- Names: a group's summary, a person's profile, a member's profile. Read once, again after 7 days when that person writes.
- Files: an internal action fetches from `api-data.line.me`, waits for LINE while it answers 202, and puts the bytes into R2 under
  `org/<orgId>/customer-chats/<uuid>`. At most 50 MB. Three tries, then `GONE`. Checks again before it writes that the message was
  not unsent, and deletes the object when it was.

### What goes out (`messages.ts`)

- One queue for quotations, answers and, later, questions. An answer leaves at once; a quotation keeps its 5 seconds.
- To groups and to people: `pushLineGroupMessage` and `lineGroupRoom` take both.
- A chat can get a message when it is linked, not `away`, its customer is active and the connection is active. A chat that is
  `NEW` can be answered too, since the customer may be a new one; a quotation cannot go there.
- A person who is not known as a friend and last wrote more than 7 days ago: LINE accepts the message and may not deliver it. Do
  not refuse, say it on the screen before sending.
- Photos: JPEG or PNG up to 10 MB, from the browser to R2. LINE needs an HTTPS address. Give it one of our own with a code that
  nobody can guess, whose hash is stored, and answer with the bytes. It works as long as the message exists. The same for a PDF,
  which goes out as a text with a link. The answer has `X-Robots-Tag: noindex`, the saved type and no directory of any kind.
- Queueing an answer clears `waitingSince`, and keeps the old value on the message. A failed one puts it back.

### Public functions (`convex/customerLine/chats.ts`, `chatMessages.ts`, `connection.ts`)

| Function                               | Right        | What                                                                                          |
| -------------------------------------- | ------------ | --------------------------------------------------------------------------------------------- |
| `chats.list`                           | read         | `NEEDS_YOU` (longest first), `FOLLOW_UP` (soonest first), `ALL` (newest first), or a customer |
| `chats.counts`                         | read         | Needs you and follow up, each up to 99                                                        |
| `chats.get`                            | read         | One chat with its customer, whether it can be answered, and why not                           |
| `chatMessages.list`                    | read         | A page of messages, newest first, with names                                                  |
| `chatMessages.files`                   | read         | Signed addresses for the files of messages that are shown                                     |
| `chats.link`                           | manageGroups | Whose chat it is. Also to change it                                                           |
| `chats.rename`                         | manageGroups | What staff call it                                                                            |
| `chats.notCustomer`                    | manageGroups | Deletes messages and files in batches, leaves the group                                       |
| `chats.useAgain`                       | manageGroups | Undo of it, for what comes from now on                                                        |
| `chats.noAnswer`                       | send         | Takes it off the list. With Undo                                                              |
| `chats.remind`                         | send         | Sets, moves or clears the time                                                                |
| `chatMessages.send`                    | send         | Text and files, `clientId`, `seen` (the last message on the screen), optional `remindAt`      |
| `chatMessages.again`                   | send         | A failed one, with the same key while LINE may have it                                        |
| `chatMessages.startFile`, `finishFile` | send         | Like `startUpload` and `finishUpload` of customer documents                                   |

`send` refuses with `ANSWERED_ALREADY` and the colleague's name when somebody else answered after `seen`. `remindAt` is done by a
scheduled mutation that checks the time it was scheduled for.

`getPrimaryConnection`, its summary, connecting, testing and disconnecting stay. The test goes to a chat that is `NEW`.

### Clean-up (`retention.ts`)

Daily: messages and files older than 2 years, unless a problem uses them (`keep`); chats that nobody linked for 30 days; event
IDs after 30 days as today.

### Who else reads it

- `convex/sales/lineSending.ts`, `sending.ts`, `links.ts` and their screens: `chatId` instead of `groupId`. The customer can be
  sent a quotation in a one-to-one chat too.
- `convex/customers/activity.ts`: `LINE_QUESTION` becomes `LINE_MESSAGE`, the last messages of the customer.
- `tests/fixtures/sales-world.ts`, the three `customer-line-*` test files and `sales-line-sending`.

### Screens (`src/features/customerLine`)

Route `/master-data/customers/line` is the chats, `?chat=<id>` the open one, and `line/settings` stays. The old `[groupId]` page
goes. Design: `final-plan.html`, also as a phone.

- Computer: list, thread, and the customer beside it. Phone: the list, then the thread over the full page with Back
  (`useWorkflowStep`). The customer is a sheet there.
- List: three tabs with counts. A row has the kind, the name, how long they have waited, one line of preview.
- Thread: newest at the bottom, older ones on scrolling up without a jump, day lines, who wrote it, photos that open large, voice
  and video that play, files that open, "deleted a message", edited. Our messages say who sent them and what became of them:
  on its way, sent, not sent with "Send again", not sure.
- A new chat asks "Which customer is this?" with the customer picker and "Not a customer", which asks once more as it deletes.
- Answer: text, photo, PDF. The draft stays for each chat (`sessionStorage`). "Remind me": today 16:00, tomorrow 9:00, or a time.
  Enter sends on a computer, Shift and Enter is a new line; on a phone Enter is a new line. Thai input must not send while it is
  being composed.
- Beside it: last delivery, open orders, problems. Each only when the reader may see it, from functions that are there. Only the
  last delivery has one of its own, `customers/activity.getLastDelivery`: the customer's activity reads the chats too, so every
  new message would run it again.
- Home and the menu: how many wait (`DashboardWaiting.tsx`, `ApprovalsCount.tsx`), only for people who may answer.
- The customer's page opens that customer's chats.
- Settings: the words of the notice, the chats that are "not a customer" with "Use again", and a checklist of LINE's own
  settings: webhook on, redelivery on, joining groups on, Chat off, greeting and automatic answers off.
- Little left this month: say so above the answer, from what `checkLimit` of the quotations reads.

### Also

- `/privacy`: a short part about customer chats on LINE: what is saved, why, 2 years, how to have it deleted.
- `docs/operations/customer-line-pilot.md` is written again for the chats, with the four things to try in the test group
  (`PLAN.md`). The storage and LINE parts of `module-map.md` follow the code.

## PR 2: problems

A problem is what a customer says went wrong. It is a complaint that is quick to save and has one person.

### Data

`customerComplaints` has no row in production, so it changes without a migration.

- `kind`: `MISSING`, `TOO_MANY`, `BAD_QUALITY`, `WRONG_PRODUCT`, `OTHER`.
- `words`, `quantity`, `jobs`, `productIds`, `receivedOn` stay.
- `responsibleUserId` instead of the free text `owner`. Whoever saves it, until it is passed on to another member who may read
  customers.
- `status` `OPEN` | `DONE`. `done`: `what` (`SENT_AGAIN`, `TOOK_BACK`, `MONEY_BACK`, `EXPLAINED`, `OTHER`), own words, when, who.
  `containment`, `rootCause`, `correctiveAction` and `CONTAINED` go. Done can be opened again.
- `files`: photos through `startUpload` and `finishUpload` of `convex/customers/documents.ts`, marked so that they are not listed
  among the customer's documents. Up to 10.
- `messages`: the messages of a chat it was saved from, each with whether it is a photo (in PR 1, below).

It changes no stock, no job and no bill.

### Reading a screenshot

`customers.problemAi.propose`, an action like `proposeCustomerSetup` with its own feature for the AI usage page: a text or a
signed link to a photo goes in; kind, pieces, job numbers, the customer's own words and, without a customer, a name come out.
The server matches the name and the jobs against what is in the app and gives back only what it found, each part with `sure`. The
answer never writes anything. Without AI the form works by hand.

### Screens

- "Save a problem" on Home, on the customer, and on the problems page: add a screenshot, paste, or type. Ctrl+V of a picture
  works. Then one form, filled in, with what is not sure marked. Customer, kind and words are enough to save.
- `/master-data/customers/problems`, a menu entry under Customers. Tabs Open (oldest first, with "Mine"), Done, and Month.
- An open problem: what the customer said, photos, and "What did we do?" with four shortcuts and own words. One tap passes it on.
- Month: choose the month; the number of problems and pieces; bars by kind, by customer and by product. Every bar opens the
  problems behind it. Words and numbers, not colour alone.
- Home: how many open problems wait for the reader.
- The customer's page shows their problems where the complaints are today.

Rights: the customer read and edit rights, as today.

### "Save as problem" on a customer's message (in PR 1)

- In the menu of a message of the customer with words, a photo, a video, a voice message or a file. For people who may edit
  customers. It takes along what the same person sent right before and after it, at most 20 messages and 10 photos, the nearest
  first.
- The form opens over the chat with the customer, the words, the photos and the day of the message. AI reads the words and no
  photo. Videos and other files stay in the chat, and the form says so.
- `problems.save` takes `messageIds` for a new problem. `messagesToKeep` of `convex/customerLine` checks that they are words or
  files of the customer, in one chat of this organization, not deleted, and that the reader may read chats. `keep` is set in the
  same mutation. Nothing is copied.
- Everybody who may read the problem sees its photos (`problems.signChatPhotos`). "Open the chat" is there for people who may
  read chats. A photo that its sender deleted, or that LINE no longer had, says so in its place.
- The mark "Saved as a problem" comes from `keep` on the message. Saving again is possible.

## PR 3: on the road

### Data

- Delivery companies, for each warehouse, with the other truck settings: name, web page (HTTPS, may hold `{number}`), usual hours,
  one can be the usual one.
- On `stockDispatches`, only for sendings to customers: `carrier` (ID and name as it was), `trackingNumber`, `expectedAt`,
  `deliveredAt` with who. When a truck leaves, the usual company and its hours fill in the first and the third. Loading gets no
  extra tap.
- The step `arrive` is `skip` by default instead of `off`: what arrives is what the business wants to track. Sets that were chosen
  stay as they are.
- `arrival.byUserId` may be missing when the customer said it; then `byCustomer` is set.

### Screens

- `/storage-map/arrive` becomes "On the road": one row for each customer of a truck. Late first, then today, then later, then
  delivered and waiting for the customer. Row: customer, pallets, company, expected time in words.
- A row opens the sending: company, number, expected time, a link to the company's page with the number filled in, "Delivered",
  and what arrived, which is the page of today.
- "Delivered" takes one tap and has Undo. It is not "All arrived": nobody has said that yet.
- Home: how many are late.
- Settings: the companies, on the page of the trucks.

### The question to the customer (last commit, after PR 1)

- Switched off until somebody turns on "Ask the customer in LINE" in the truck settings, because it writes to customers by itself.
- Goes out when somebody presses "Delivered", or when the expected time has passed and nobody did. One question for each sending,
  no reminder. Only to a linked chat of that customer: the one last written in.
- Words: "Did everything arrive? If not, write it here." and one button, "All arrived", as a template message. It leaves through
  the queue of `messages.ts`, under the right of the person who pressed "Delivered" or sent the truck.
- The button is a postback with a code for this sending. The webhook checks the chat and the sending, says that all arrived
  through `sayArrived`, and thanks with the free reply. A second tap, one after staff said something else, and one of an undone
  truck change nothing.
- No answer never counts as all arrived.
- The thread shows when a truck left and when it was delivered, as `NOTE`.

## Audit

One agent that did not write it reads the whole difference of each PR against this file, with the code and not the builder's
summary. It looks for: a message that gets lost, sent twice or shown in the wrong chat or organization; a right that is missing;
a file or code a stranger can open; races of two staff or two events; reads without a bound; Back, drafts and Thai input;
words that are hard to understand. Findings need a concrete failure. I check each one before it is fixed.

## Before and after the merge

1. Count the rows of the changed tables in production again. Anything there: stop and write a migration.
2. Head contains `origin/main`, `check` is green on it.
3. Merge. Wait for the deploy. Read the production log for new errors, and open the pages.
4. Going live with customers needs the company's LINE Official Account and is not part of the merge.
