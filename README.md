# Plow Dashboard
Internal staff + management dashboard (Express + JSON storage).

## Railway setup
1. Push to GitHub, create a Railway project from the repo.
2. Add a **Volume** mounted at `/data` and set variable `DATA_DIR=/data` (otherwise data resets on redeploy).
3. Variables: `MGMT_CODE` (default 8129), `BUSINESS_NAME` (shown on invoice PDFs).
4. Generate a public domain under Settings → Networking.

Run locally: `npm install && npm start`
