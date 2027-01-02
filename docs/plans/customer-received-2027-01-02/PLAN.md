# Customer chats and deliveries

Final plan, 2027-01-02, on `main` at `a4634fd0e`. Approved the same day. How it is built: `IMPLEMENTATION.md`.

What the user said: the app tracks from the building to the truck, the delivery company tracks the road, then we track again
when the customer has received it (missing, too many, bad quality). Customers tell it in the chat, nobody reports it in the
app. Everything may be saved. Staff should chat from the app, like in the 360 project. Groups and one-to-one chats both. LINE's
webhook sends us every message, so messages that do not arrive are no worry.

## Order, one pull request each

1. **Keep and show every chat.** Groups and one-to-one, text, photos, voice, video, files, stickers.
2. **Answer from the app.** Then the chats go live: a test group, one customer, all. Steps 1 and 2 go live together.
3. **Save a problem.** From a message, a screenshot, pasted words or a phone call.
4. **After the truck leaves.** On the road, Delivered, and the question in the chat.
5. **Once a month.** The problems, and what should happen after one. Packing rules start here.

The chats moved before the screenshot on 2027-01-02, because the user came back to them three times. The screenshot stays for
customers who write to a sales person's own LINE.

Then the clean-up of old code from `../packing-rules-2027-01-01/PLAN.md`. Loose boxes wait.

## What LINE says

Read on 2027-01-02 in the reference (`https://developers.line.biz/en/reference/messaging-api/index.html.md` has all of it).

- Every message in a group with the OA and in one-to-one chats comes as an event, not only mentions.
- Webhook redelivery is off by default. Events can come twice (`webhookEventId`) and out of order, so sort by `timestamp`.
  Answer 200 within 2 seconds and do the rest later.
- `unsend` has only the message ID. LINE recommends deleting the saved message. `messageEdited` (August 2026, groups, text)
  keeps the message ID.
- `userId` of the sender can be missing (accounts made on LINE for PC). Keep the message anyway, as "Someone in the group".
  Today `onMessage` drops it.
- Content: fetch it at once, there is no promise how long it stays. Large video and voice answer 202 first. Several photos sent
  together come as one event each, in any order (`imageSet`).
- A reply token is good for one minute and one use, and has no retry key. So staff answers are pushes. Only the notice at the
  start is a reply, which is free.
- A push counts once for each person. Somebody who is not a friend can get one within 7 days of their last message; after that
  LINE answers 200 and delivers nothing, so the app has to refuse it.
- No PDF or other file can be sent. A photo is a JPEG or PNG at an HTTPS address, up to 10 MB.
- With Chat off in LINE Official Account Manager, messages are marked as read by themselves.
- User Data Policy 3.2.3: users must be told when their messages are kept for more than 24 hours, and "Friend and Group
  information must not be stored for more than 24 hours". The policy does not say what that is. We keep no list of members or
  friends. `customerLineGroups.name` is LINE's name of the group: once the chat is linked, show the customer and a name that
  staff typed, and delete LINE's. Ask LINE if the user wants it kept.

## Step 1: keep and show

Production has no connection, group, question or message of `convex/customerLine` (counted 2027-01-02). So change the tables
and delete what is replaced, without a migration. Count again before the release.

- `customerLineGroups` becomes `customerChats`, with `kind` GROUP or PERSON. Keep the join and leave rules: a row is one stay of
  the bot. New fields: `waitingSince`, `remindAt`, `lastMessageAt`, a short preview, `closedBy`. One index for each list.
- New `customerChatMessages`: chat, LINE's message ID, direction (in, out, app), kind, text, file, sender or staff member, LINE's
  time, edited, deleted. Read by chat and time, in pages. Nothing of the thread is read for the list.
- `transportWebhook.ts` `normalizeEvent` takes `source.type` user as well, `follow` and `unfollow`, every message kind, and
  `messageEdited`. `isSelf` and the mention rule go.
- A chat is saved from the first message, before anybody linked it: LINE does not send it again. It is in "Needs you" with
  "Which customer is this?". "Not a customer" deletes it, leaves the group and keeps only the ID, so that nothing more is saved.
  A chat nobody linked for 30 days is deleted.
- Notice when the OA joins a group, and when somebody adds it or writes for the first time: the chat is saved, with a link to
  the privacy page. Write down that it was sent. The user has the words checked by whoever does that for the company.
- Files: an internal action streams from LINE to R2, under its own prefix beside `customerFilePrefix`
  (`convex/lib/ticketPhotoStorage.ts`), with retries. States: loading, ready, too large, gone. Signed addresses for viewing.
- Unsend deletes the text and the file and leaves "deleted a message". It may come before the message itself: the tombstone in
  `customerLineEvents` is there already.
- `customerLineQuestions` and its screens (`GroupQuestionList`, `GroupQuestionsSection`, `GroupReplyComposer`, `useGroupReply`)
  go. `recentCustomerQuestions` in `convex/customers/activity.ts` reads the chats instead.
- Kept for 2 years, by the daily job in `retention.ts`. What a saved problem uses stays.

## Step 2: answer

- Three lists: Needs you (longest waiting first), Follow up, All. A message from the customer sets `waitingSince` when it is
  empty, so a second message does not reset the wait. That was wrong in the 360 project. An answer clears it. "Remind me" puts
  the chat back at that time. "No answer needed" clears it without an answer. A failed answer puts it back.
- Sending goes through the queue of `messages.ts` (claim, one retry key, "not sure"), without the 5 seconds of a quotation. The
  browser makes the ID of an answer. The screen sends the last message it has seen: if a colleague answered after that, refuse,
  keep the draft and show the other answer.
- Each answer has the name of the staff member, in the app only.
- Quotations that went out by LINE show in the thread, and so do "truck left" and "delivered" from our own data.
- A PDF goes as a link on our own domain, like the customer's page of a quotation (`convex/sales/links.ts`).
- Messages left this month: `checkLimit` in `lineSending.ts` asks LINE. Show it only when little is left.
- Rights: the four of `customerLine` stay. Home and the menu show how many wait (`DashboardWaiting.tsx`).
- From the 360 project (`~/Development/360-tour`, read only) take the ideas of claim and watchdog, drafts kept for each chat, and
  the phone view with Back. Not its LINE part: it drops groups, photos and files, and fetches names only when its AI answers.
- Settings in LINE: Use webhook on, redelivery on, joining groups on, Chat off, greeting and automatic answers off. Put them in
  `docs/operations/customer-line-pilot.md`, whose text about mentions changes.

## Step 3: save a problem

- On a message: the app fills in the kind (missing, too many, bad quality, wrong product), pieces and job from that message, the
  photos around it and the last deliveries, and marks what it is not sure of. Somebody checks and saves. Only this asks the AI,
  and only with what was chosen. The notice and the privacy page say so.
- The same form takes a screenshot, pasted or typed words, on Home and on the customer.
- Uses `customerComplaints`. New: kind, photos, the message it came from, the responsible person. Closing asks for containment,
  cause and action today (`validateComplaint`); then it asks only what was done, in own words, with four shortcuts.
- It changes no stock and no bill.

## Step 4: after the truck leaves

- Delivery companies in the settings of trucks (name, page, usual hours). On a sending (`stockDispatches`): company, its number,
  expected time. Late ones first, "Delivered" by hand. "At the customer" (`/storage-map/arrive`) becomes the same record.
- After "Delivered", or when the expected time has passed, the app asks in the chat: "Did everything arrive? If not, write it
  here." One question and one reminder at most. No answer never counts as all arrived.
- A button is a template or Flex message: quick replies are only for phones and disappear with the next message.
- The queue wants a person (`queuedByUserId`). For a message of the app, use whoever pressed Delivered or sent the truck.
- More pieces than were sent is refused today (`shortOnes`). It has to be possible.

## Try in the test group before going live

1. With Chat off, nobody can answer from LINE's own app.
2. A photo we sent still opens after its signed address has ended. The reference does not say how long it must stay.
3. The name of somebody who writes from LINE on a computer.
4. For step 4: who tapped a button in a group. The reference says both yes and no.

## Tests

Twice, out of order, unsend before the message, edit, no sender, a person who is not a friend after 7 days, a chat nobody
linked, "Not a customer", R2 down, a file too large, LINE's limit reached, LINE not sure, two staff at once, another
organization. On a phone and a computer, with Back.

## Needed from the user

- Before step 2 goes live: the company's OA for customers (not Nong Chuay, that one is for staff). Its secrets go in through the
  settings page. Who may answer. The words of the notice.
- Before step 4: the delivery companies, and which have an API.
