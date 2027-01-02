# Customer chats in LINE

Everything a customer writes to the company's LINE Official Account, in a group or one-to-one, is saved and can be answered in the app, under **Customer chats**. Start with a test group, then one customer, then all of them.

Use an account of its own for customers, not the one of the staff bot. LINE allows one Official Account in a group at a time. [LINE's rules for groups](https://developers.line.biz/en/docs/messaging-api/group-chats/)

## Connect the account

1. On the Convex deployment, set `LINE_SECRETS_KEY`: 32 random bytes in base64. Keep a copy in the secret manager. With another key the saved LINE keys cannot be read any more.
2. Files need the R2 variables of the deployment (`R2_*`). Photos and links we send also need `CONVEX_SITE_URL`, which Convex sets by itself. The notice links to the privacy page with `STAFF_LINE_APP_ORIGIN`.
3. Run `customerLine/provision:grantOrgAdminLineAccess` with the `orgId` of the company. It gives the four LINE rights to the administrator role. Give other people theirs in Access: read, answer, say whose chat it is, connect the account.
4. In **Customer chats**, open the settings (the gear at the top). Paste the channel secret and the channel access token there, and check the name of the account.
5. Copy the webhook address from there into the account's Messaging API settings, and press **Verify** there. [LINE's check of the address](https://developers.line.biz/en/docs/messaging-api/verify-webhook-url/)
6. Invite the account into the test group. In the settings, send the test message to that group. Whoever does this also needs the right to read customer chats, to choose the group. The choice is there only until the account is on. It goes only to a chat that nobody linked yet, so no customer gets it. After it arrived the account is on.

The settings show which of the three are done: the keys, the webhook and the test. Messages are saved from step 5 on. Only answers wait for the test.

### LINE's own settings

The app cannot read these, so its settings page lists them too.

| Where                         | Setting                               | Must be |
| ----------------------------- | ------------------------------------- | ------- |
| LINE Developers Console       | Use webhook                           | On      |
| LINE Developers Console       | Webhook redelivery                    | On      |
| LINE Developers Console       | Allow bot to join group chats         | On      |
| LINE Official Account Manager | Chat                                  | Off     |
| LINE Official Account Manager | Greeting message, auto-reply messages | Off     |

- Redelivery is off when LINE makes the account. Without it, a message that comes while our server is down is lost.
- With Chat on, somebody can answer from LINE's own app, and that answer is not saved here.

## Try in the test group

Do these four before a customer's group is connected. LINE's reference does not settle them.

1. With Chat off, nobody can answer from LINE's own app.
2. A photo we sent still opens a day later, on a phone that did not open it before.
3. The name of somebody who writes from LINE on a computer. Without one the message says "Someone in the group".
4. Who tapped a button in a group. The reference says both yes and no. Only the question after a delivery needs it.

Then also check, with two people in the group:

- Each message is there once, with its name, photo, file or voice. Edit one, and delete one.
- An answer with text, a photo and a PDF arrives. Open the PDF on a phone without a login.
- The notice came once, when the account joined.
- Write to the account one-to-one, and answer there.

## Ask after a delivery

Off until somebody turns on **Ask the customer in LINE** in **Storage map → Settings → Trucks**. After a truck was delivered, or should have been, the customer's chat then gets one question with one button: "All arrived". When something is missing they write it, and it is a message like any other.

- Only somebody who may change the settings and answer customers in LINE can turn it on. Everybody who may change the settings can turn it off.
- It is about trucks that leave from then on. Nobody is asked about one that left before, also after it was off for a while.
- It needs a chat that is linked with the customer. Without one, the page of the delivery says to ask by phone.
- It goes out from 08:00 to 20:00 only, once for each delivery.
- LINE counts it like every message: once for each person in the chat. The thanks for a tap is free.
- Whoever is in the group can press the button, for 30 days. The delivery then says the name of the customer and "(LINE)".
- The chat shows the question as a message of "The app", with who pressed the button. Which of us confirmed it, and whether something is missing, is only there for somebody who may open the delivery. It cannot be sent again from there.

Try it in the test group first: link the group with a made-up customer, send a truck to them, press **Delivered**, wait a minute, and press the button in LINE on a phone and on a computer.

## Every day

- **Needs you** has the chats that wait for an answer, the longest wait first. An answer takes a chat off the list, and so does **No answer needed**. Home and the menu count them for people who may answer.
- **Follow up** has the chats with a reminder that somebody set with the clock beside the answer. When the time comes, the chat is under **Needs you** again.
- **A colleague answered already**: the app shows their answer and keeps your words. Send again when yours is still needed.
- **A new chat** asks whose it is. Look at the members in LINE when you are not sure, because everybody in the group reads every answer.
- **Something went wrong with a delivery**: open the menu beside the customer's message and choose **Save as problem**. The form is filled with what that person sent in a row, their photos too. Needs the right to change customers. The message then says "Saved as a problem".
- **Not a customer** deletes what was saved and leaves the group. Messages of a saved problem stay with the problem. Nothing more is saved until somebody presses **Use again**.
- **The wrong customer**: choose another one in the same place. Messages that were sent before stay where they are.
- **The account was removed from a group**: the chat stays and can be read, and answers are refused. Invite the account again and it is the same chat with the same customer.
- **"Not sure"**: LINE never said whether it arrived. Look in the chat. Sending it again is safe for 23 hours, as LINE knows it by the same key. After that it is refused.
- **The month is used up**: LINE counts a message once for each person in the chat. Answers start again with the next month or a larger plan.
- **Somebody who is no friend of the account** gets answers only for 7 days after their last message. LINE accepts later ones too and does not deliver them.

## What is kept, and how long

| What                                             | How long                                               |
| ------------------------------------------------ | ------------------------------------------------------ |
| Messages and files                               | 2 years. What a saved problem uses stays               |
| A chat that nobody linked                        | 30 days after its last message                         |
| A message the customer deleted in LINE           | Its words and file go at once, also those of a problem |
| LINE's name of a group                           | Until the chat is linked                               |
| A file somebody picked for an answer, never sent | 1 day                                                  |
| Files over 50 MB                                 | Never saved. They can be opened in LINE                |

The daily job is `customerLine/retention:dispatch`. Without R2 it leaves messages alone, because the rows are how their files are found.

## Change the keys, or stop

- **New keys for the same account**: paste them in the settings. Messages are saved meanwhile; send the test message to a new group or person again before answers go out.
- **Another account** takes the place of the old one. The old chats are not shown any more, and their messages that wait are not sent.
- **Disconnect** stops saving and answering, and deletes the keys. What was saved can still be read. A message that LINE is taking at that moment may still arrive.
- **End**: disconnect first, then run `customerLine/provision:revokeOrgAdminLineAccess`.
