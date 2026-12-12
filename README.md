<img src="assets/icon.svg" width="64" height="64" alt="">

# PersonalTrack

A shared two-person life and schedule workspace built for managing **Health & Hair**, **Shared Editable Schedules**, **Forms & Loan Payments**, **Web Work (One-Day Fixes & Full Projects)**, and **Partner / Fun Balance** — with **24/7 Autopilot** and password-protected accounts.

## Key Features
- **Two password-protected accounts:** Each person signs in with their own username and password (salted `scrypt` hashes + `HttpOnly` HMAC session cookies).
- **View and edit each other's schedules:** Side-by-side **Schedules** view plus a one-click top-bar person switcher (`Me / Partner`), with automatic 15-second live sync across phones and laptops.
- **24/7 Cloud & Local Autopilot:** Auto-spawns recurring monthly loan EMI and weekly form tasks, auto-plans both people's daily commitments each morning, runs daily rolling backups, and pushes optional phone reminders via `ntfy.sh` or Discord/Slack webhooks.
- **Zero-dependency Node.js server:** Persists privately to Google Cloud Storage (`GCS_BUCKET`) on Cloud Run, or local disk (`data/personaltrack.json`) when running on Windows/macOS/Linux.

## Run Locally

```bash
node server.js --open
```

Or on Windows, double-click `enable-autostart.bat` to run silently in the background on every boot.

## Deploy to Google Cloud Run

```bash
gcloud run deploy personaltrack \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --set-env-vars "GCS_BUCKET=personaltrack-data-<project>,SESSION_SECRET=<random>,CRON_SECRET=<random>"
```

## Run Tests

```bash
node tests/smoke.test.js
```
