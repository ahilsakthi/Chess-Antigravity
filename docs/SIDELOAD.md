# Installing Grandmaster Forge on your phone

The app is not in the Play Store. You install it straight from a file (an "APK"). This is free and takes
about five minutes. You need an Android 10 (or newer) phone.

## First install

1. **Back up first (only if you already have the app).** Open the app → Settings → Backup → *Save backup*.
2. On your phone, open the project's **Releases** page:
   `https://github.com/ahilsakthi/grandmaster-forge/releases`
3. Under the newest release, tap the file whose name ends in **`-arm64-v8a.apk`**.
   (Ignore files marked `EMULATOR-ONLY` and the puzzle pack file — the app fetches the pack itself.)
4. Your browser may warn that "this type of file can harm your device". Tap **Download anyway**. The file
   comes from the project's own public build machine.
5. When the download finishes, tap **Open**. If Android says installing from this source is not allowed,
   tap **Settings**, switch on **Allow from this source**, then go back.
6. Tap **Install**. If Google Play Protect asks to scan the app, let it scan, then tap **Install anyway**.
7. Tap **Open**. The first launch runs a short speed test of your phone (about 10 seconds).
8. Allow notifications when asked. They are only used to show progress while your games are analysed.

## Updating to a new version

Repeat steps 2–6 with the new release. Install it **over** the existing app — do not uninstall first.
Your training data stays. (Only release APKs from the Releases page can update each other. Test builds
from the "Actions" tab are signed differently and would need an uninstall, which deletes your data.)

## Moving to a new phone

1. Old phone: Settings → Backup → *Save backup* (choose Google Drive or another place you can reach).
2. New phone: install the app (steps above), then Settings → Backup → *Restore* and pick that file.
3. Sign in to Lichess again — your Lichess sign-in is never stored in backups, on purpose.

## If something goes wrong

- *"App not installed"*: you probably have a test build installed. Back up, uninstall it, install the release, restore.
- *Install button greyed out*: close any screen-dimming or bubble apps (they block the install button), then retry.
- Anything else: note what you tapped and what you saw, and send it to the sponsor.
