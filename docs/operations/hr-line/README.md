# Enable the Yongkit HR assistant

## Yongkit and Convex

1. Set `NEXT_PUBLIC_HR_ASSISTANT_ENABLED=true` for the Yongkit build.
2. Configure `HR_LINE_APP_ORIGIN` to the authorized Yongkit HTTPS origin in Convex. Set `LINE_SECRETS_KEY` to the stable 32-byte base64 encryption key for LINE credentials. Keep the key and channel credentials in private configuration.
3. In the organization's Yongkit **บุคลากร → โปรไฟล์ → LINE ของฉัน**, an HR administrator verifies and connects the organization's dedicated HR LINE OA with its Messaging API channel secret and access token. The app refuses an OA already assigned to another organization or to Customer LINE.
4. Copy the generated webhook URL into that HR messaging channel, verify it in LINE Developers, and turn on webhooks. Install the default rich menu in the HR OA using the [menu definition](rich-menu.json) and [artwork](rich-menu.png). Enable HR reply cards from the Yongkit connection panel when both entry points are ready.

[LINE webhook setup](https://developers.line.biz/en/docs/messaging-api/receiving-messages/) · [Default rich menu setup](https://developers.line.biz/en/docs/messaging-api/using-rich-menus/)

## Check both entry points

- Sign in as a linked employee in Yongkit. Open **ผู้ช่วย HR** from **วันนี้ของฉัน** and check the Leave, Time corrections, Requests and To-do actions.
- From the HR OA's one-to-one chat, request **คำขอของฉัน**. Complete **เชื่อมบัญชี** if needed. In a new event, tap **ตรวจสถานะในโยงกิจ** and verify the signed-in employee's own list.
- As a second employee, open a forwarded status button. Verify the neutral page. Unlink the first employee and verify that their previous card is refused.
- On LINE for iOS and Android, check the first-time link round trip, card text, button targets, status action, and return from the Yongkit leave receipt.

Reply cards are sent when an employee messages or taps the menu. Leave submission, request details, and any approval stay in Yongkit.
