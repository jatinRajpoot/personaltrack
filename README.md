<img src="assets/icon.svg" width="56" height="56" alt="PersonalTrack logo">

# PersonalTrack

[![CI/CD](https://github.com/jatinRajpoot/personaltrack/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/jatinRajpoot/personaltrack/actions/workflows/ci-cd.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

An open-source, zero-dependency personal and two-person **Life Operating System** built to manage **daily schedules, habits, health & hair care, recurring client operations (forms & loans), web projects, and partner work/fun balance** in one calm mobile-ready workspace.

## Highlights
- **4 Focused Spaces:** `Today` (live day strip, focus timer, top 3, habits & health), `Work` (forms/loans, one-day fixes, full projects, monthly income bar), `Together` (side-by-side editable schedules, shared work, dates/fun), and `Autopilot` (recurring tasks, weekly rotations, phone alerts, accounts & backups).
- **Two Password-Protected Accounts:** Salted `scrypt` password hashes + signed `HttpOnly` cookies with an instant person switcher and 15-second live sync across phones and laptops.
- **Mobile PWA Ready:** Responsive bottom tab bar, bottom-sheet modals, and `manifest.webmanifest` for Add-to-Home-Screen on iOS and Android.
- **24/7 Autopilot:** Auto-spawns recurring monthly/weekly client tasks, auto-plans both daily Top 3 commitments, writes rolling daily backups, and pushes optional phone reminders via `ntfy.sh` or Discord/Slack webhooks.
- **Zero External npm Dependencies:** Pure Node.js (`>=18`) server supporting local JSON storage (`data/personaltrack.json`) or private Google Cloud Storage (`GCS_BUCKET`) on Cloud Run.

---

## Quick Start (Local)

```bash
git clone https://github.com/jatinRajpoot/personaltrack.git
cd personaltrack
node server.js --open
```

Open `http://127.0.0.1:4321` and complete the one-time two-account setup screen.

- **Windows silent startup:** Double-click `enable-autostart.bat` (disable anytime with `disable-autostart.bat`).
- **Run tests:** `npm test` (`node tests/smoke.test.js`).

---

## Self-Hosting on Google Cloud Run + GitHub Actions CI/CD

1. Create a private GCS bucket in your GCP project and grant your Cloud Run service account `roles/storage.objectAdmin`.
2. Deploy once with environment variables:
   ```bash
   gcloud run deploy personaltrack \
     --source . \
     --region asia-south1 \
     --allow-unauthenticated \
     --max-instances 1 \
     --memory 256Mi \
     --set-env-vars "GCS_BUCKET=<your-private-bucket>,SESSION_SECRET=<random-hex>,CRON_SECRET=<random-hex>"
   ```
3. *(Optional)* Add a Cloud Scheduler job hitting `POST https://<your-url>/api/cron/autopilot` every 15 minutes with header `X-Cron-Secret: <CRON_SECRET>`.
4. **Automatic CI/CD on push to `main`:** Add these repository secrets in **GitHub → Settings → Secrets and variables → Actions**:
   - `GCP_SA_KEY` — JSON key for a deployer service account (`run.admin`, `cloudbuild.builds.editor`, `artifactregistry.writer`, `storage.admin`, `iam.serviceAccountUser`)
   - `GCP_PROJECT_ID` — your GCP project ID
   - `GCP_REGION` *(optional, defaults to `asia-south1`)*
   - `CLOUD_RUN_SERVICE` *(optional, defaults to `personaltrack`)*

Pull requests and forks without GCP secrets still run the full automated test suite and Docker build check cleanly.

## License

MIT — see [LICENSE](LICENSE).
