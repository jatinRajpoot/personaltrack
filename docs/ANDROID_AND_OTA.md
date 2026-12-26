# Android App, Widgets & OTA Update Guide

PersonalTrack ships a native Kotlin Android application in [`android/`](../android/) designed for instant launch, low memory usage, and zero heavy UI frameworks.

## Architecture

| Component | Path | Responsibility |
|---|---|---|
| **Main UI & Navigation** | [`MainActivity.kt`](../android/app/src/main/java/com/personaltrack/app/MainActivity.kt) | Habits, Work, Wishlist views, partner switcher, Liquid Glass floating dock, undo snackbar, and OTA banner. |
| **Design System** | [`StudioTheme.kt`](../android/app/src/main/java/com/personaltrack/app/ui/StudioTheme.kt) | Porcelain Light, Porcelain Rose, Linear Graphite Dark, Velvet Graphite palettes, soft shadows, vector icons, and progress ring. |
| **Bottom Sheets** | [`Sheets.kt`](../android/app/src/main/java/com/personaltrack/app/ui/Sheets.kt) | Habit, Work, Project, Wishlist, Notifications, and Settings sheets. |
| **Offline Sync & Models** | [`Models.kt`](../android/app/src/main/java/com/personaltrack/app/data/Models.kt), [`SyncRepository.kt`](../android/app/src/main/java/com/personaltrack/app/data/SyncRepository.kt) | CRDT 3-way state parity with `public/store.js`, local cache, debounced cloud push, and partner notifications. |
| **OTA Updates & Sharing** | [`UpdateManager.kt`](../android/app/src/main/java/com/personaltrack/app/data/UpdateManager.kt) | Checks `/api/app-update`, downloads APK with progress, validates SHA-256 checksum, launches Android installer, and supports 1-tap APK sharing. |
| **Home-Screen Widgets** | [`TodayWidgetProvider.kt`](../android/app/src/main/java/com/personaltrack/app/widget/TodayWidgetProvider.kt), [`DailyTasksWidgetProvider.kt`](../android/app/src/main/java/com/personaltrack/app/widget/DailyTasksWidgetProvider.kt) | Today overview widget and Daily Tasks widget with 1-tap `All / Jatin / Bharti` scope cycling and 1-tap completion. |
| **Notifications & Alarms** | [`ReminderScheduler.kt`](../android/app/src/main/java/com/personaltrack/app/notifications/ReminderScheduler.kt), [`NotificationHelper.kt`](../android/app/src/main/java/com/personaltrack/app/notifications/NotificationHelper.kt) | Scheduled morning/evening & per-habit alarms, boot reschedule, and background partner activity alerts. |

---

## Building the Release APK

### Requirements
- **JDK 17** (e.g., Eclipse Temurin 17)
- **Android SDK** with `platforms;android-34` and `build-tools;34.0.0`

### Build Command

```bash
cd android
./gradlew assembleRelease --no-daemon
```

On Windows PowerShell:

```powershell
Set-Location android
.\gradlew.bat assembleRelease --no-daemon
```

Output APK:
`android/app/build/outputs/apk/release/app-release.apk` (minified with R8 + resource shrinking; CI enforces `< 1 MB`).

---

## Publishing a 1-Tap OTA Update

Phones running PersonalTrack check `${serverUrl}/api/app-update` on resume (throttled to every 10 minutes) or immediately when the user taps **Settings → Check Update**.

To publish a new release:

1. **Bump version** in [`android/app/build.gradle.kts`](../android/app/build.gradle.kts):
   ```kotlin
   versionCode = 7          // Must strictly exceed previous versionCode
   versionName = "3.0.2"
   ```
2. **Build the release APK**:
   ```bash
   cd android && ./gradlew assembleRelease --no-daemon
   ```
3. **Copy APK & regenerate [`public/updates/latest.json`](../public/updates/latest.json)** (BOM-free UTF-8 with matching SHA-256):
   ```bash
   cp android/app/build/outputs/apk/release/app-release.apk public/updates/PersonalTrack-latest.apk
   node -e "
     const fs = require('fs'), crypto = require('crypto');
     const buf = fs.readFileSync('public/updates/PersonalTrack-latest.apk');
     const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
     const manifest = {
       versionCode: 7,
       versionName: '3.0.2',
       downloadUrl: '/updates/PersonalTrack-latest.apk',
       sha256,
       mandatory: false,
       publishedAt: new Date().toISOString(),
       releaseNotes: 'Summary of changes shown in the in-app update banner.'
     };
     fs.writeFileSync('public/updates/latest.json', JSON.stringify(manifest, null, 2) + '\n', 'utf8');
   "
   ```
4. **Verify & Deploy**:
   - Run `npm test`.
   - Commit & push to `main` (GitHub Actions deploys to Cloud Run) or run `gcloud run deploy personaltrack --source . --region asia-south1`.
   - Verify `GET /api/app-update` returns the new `versionCode` and `sha256`.
5. **Update on Phone**:
   - Open PersonalTrack → **Settings → Check Update** → tap **Update**.
   - *(Optional)* Tap **Push Update Alert to Partner** in Settings to notify the second account.
