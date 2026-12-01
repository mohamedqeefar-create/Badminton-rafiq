# WhatsApp Monthly Reminder Service

The page remains usable on its own. Scheduled delivery uses a Render web service and the official WhatsApp Business Cloud API. The service sends only opted-in players with a positive current-month balance. It sends once on or after the 8th at 09:00 Asia/Kolkata, then records outcomes to avoid sending duplicates. It must remain running, so the Render Starter plan and its persistent disk in `render.yaml` are required.

## Meta template

Create and get approval for a utility template with this body and three body parameters in this order:

`Hello {{1}}, reminder: your payment of {{2}} for {{3}} is pending. Please pay when convenient.`

Use the approved template name and language code in Render. The Cloud API number must be enabled for WhatsApp Business Platform. Players must have opted in to WhatsApp reminders.

## Deploy on Render

1. Push this project to a private GitHub repository and create a Render Blueprint from it using `render.yaml`.
2. Confirm the always-on Starter web service and its 1 GB persistent disk. The app and scheduler run together at the service URL.
3. Set these Render environment variables from Meta Business settings: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE`, and `WHATSAPP_GRAPH_VERSION` (format such as `v25.0`; use a version enabled for your Meta app).
4. Keep Render's generated `SYNC_TOKEN` private. Never put the WhatsApp access token or sync token in the HTML, source control, or a chat.
5. Deploy and open `https://<your-render-service>.onrender.com/`. Check `/healthz`; both `configured.sync` and `configured.whatsapp` should be `true`.
6. On the existing app, use **Export backup** in Settings. On the Render-hosted app, use **Import backup** in Settings to move the data into that URL's separate browser storage.
7. In Players, click **Connect monthly reminders** and enter the Render `SYNC_TOKEN`. This syncs the current month immediately. While connected in that browser tab, later saves automatically refresh the pending list. Connect again after opening a new tab/session.

## App data and phone numbers

The browser sends only current-month unpaid recipients who have `Allow monthly WhatsApp payment reminders` enabled: member ID, name, phone, amount due, and consent state. Existing players default to enabled based on the confirmation provided; new players default to disabled. Review this setting for each player. Enter WhatsApp numbers with country code and digits only (for example, `919876543210` for India).

The persistent Render disk stores the current pending list and the monthly campaign/send status. Do not share the service URL's `SYNC_TOKEN`. If the service is offline at the scheduled time, it can send later after it comes back up and has a current-month sync. Messages are sent through the approved template; the app does not send anything until the configured 8th-day schedule runs.

## Local validation

Run `npm test` and `node --check server.mjs`. A local HTML file cannot reach the scheduled service; use the deployed Render URL to connect and sync.
