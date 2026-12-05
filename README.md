# Plow Dashboard
Internal staff + management dashboard (Express + JSON storage).

## Railway setup
1. Push to GitHub, create a Railway project from the repo.
2. Add a **Volume** mounted at `/data` and set variable `DATA_DIR=/data` (otherwise data resets on redeploy).
3. Variables: `MGMT_CODE` (default 8129), `BUSINESS_NAME` (shown on invoice PDFs).
4. Generate a public domain under Settings → Networking.

Run locally: `npm install && npm start`

## Install as an app + push notifications
- Staff/management open the site on their phone: Android/Chrome shows **Install app**; on iPhone use Safari → Share → Add to Home Screen (iOS 16.4+, push only works from the installed app).
- Tap **Enable alerts** after logging in. Management sends alerts from the **Notifications** tab; automatic alerts fire for new jobs, job start time, job started and job done.
- Optional variables: `TIMEZONE` (default America/New_York, used for start-time reminders), `VAPID_EMAIL`, and `VAPID_PUBLIC`/`VAPID_PRIVATE` (otherwise keys are generated once and saved in the data volume — keep the volume or users must re-enable alerts).
- Push requires HTTPS, which Railway provides.
