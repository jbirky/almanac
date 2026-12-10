# Setup

## Deploy with Docker

```sh
docker compose up -d --build   # serves on 127.0.0.1:8787, data in the almanac-data volume
tailscale serve --bg --https=8787 http://127.0.0.1:8787
```

Then open `https://<host>.<tailnet>.ts.net:8787` from any device on the tailnet. HTTPS is required: browsers only allow the private file system and service workers on secure origins. Plain `http://localhost` also counts as secure.

To add Almanac to the main `docker-compose.yml` instead, copy the `almanac` service (with its `environment`) and the `almanac-data` volume from this repo's compose file and set `build: ./almanac`.

## Calendars

Each day can show its events from your Proton Calendar, or from any calendar with an ICS link. The server reads it, so the link stays there:

1. In Proton Calendar's settings, open the calendar and create a link under **Share with anyone**. **Full view** gives the events' titles, places and notes; **Limited view** gives only when you're busy.
2. Put the link in a `.env` file next to `docker-compose.yml` (git and Docker builds leave that file out). Separate several with spaces or commas; `webcal://` links work too.
   ```sh
   ALMANAC_CALENDARS='https://calendar.proton.me/api/calendar/v1/url/…/calendar.ics?CacheKey=…&PassphraseKey=…'
   ```
3. `docker compose up -d` to restart it with the link.

The server reads each calendar at once and then every 10 minutes, and the events reach each device with its next sync. **Settings → Calendars** shows how that went. Taking a link out takes its events off every device. Anyone with the link can read the calendar, so if it gets out, delete it in Proton Calendar and make another.

## Papers on ADS

arXiv and DOI links in the task box are looked up with no setup, and the literature box searches arXiv and Crossref. ADS asks for an API token, so a task from an ADS link is named by its bibcode until the server has one, and with one the literature box searches ADS instead:

1. Make a token at <https://ui.adsabs.harvard.edu/user/settings/token> (sign in to ADS first).
2. Put it in the `.env` file next to `docker-compose.yml`:
   ```sh
   ADS_API_TOKEN='…'
   ```
3. `docker compose up -d` to restart it with the token.

The terminal app (and `almanac add`, and Claude's `add_task`) looks papers up itself, so give it the token in its environment, with `export ADS_API_TOKEN='…'` in your shell's profile.

## Android app

An APK to install on an Android phone. It's the same app in a Capacitor shell that carries its own copy of the page, so it opens without a connection, keeps its data on the phone, and syncs with your server whenever it can reach it: over Tailscale, whenever the Tailscale app is connected.

```sh
scripts/android/build   # build/almanac.apk, syncing with https://<this machine's tailnet name>:8787
SERVER_URL=https://computer.your-tailnet.ts.net:8787 scripts/android/build   # another address
```

The build runs in Docker. The first one downloads the Android SDK and Gradle (a few GB, cached after). The address is the app's default; **Settings → Sync** changes it, checking that the server answers first.

To install, copy `build/almanac.apk` to the phone, for example with Taildrop (`tailscale file cp build/almanac.apk <phone>:`), open it there, and let that app install unknown apps when Android asks. To update, build again and install over it; the app keeps its data.

**The Today widget** goes on the home screen from **Settings → Home screen** in the app, or from the home screen's own list of widgets. It shows what's due today and what's overdue, as the Due panel does: the box beside a task checks it off, the task opens its day in the app, and **+** opens the task box. The notes live inside the app, out of the widget's reach, so the app gives it a copy of the open tasks due within a week whenever they change while it's open. The widget works out what's due from the phone's date, so it stays right as days pass. A task checked off in the widget shows as done there at once, and is checked off in the app, and synced, the next time Almanac opens.

- **Keep a copy of `android-signing/`.** The first build makes the key that signs the app there (it's not in git). Android installs an update only if it's signed with the same key; without it, you'd uninstall the app and sync it again from the server.
- **The server must be up to date** for the app to sync: it lets the app's pages (`https://localhost`, inside the app) call its API, and no other site. `ALMANAC_APP_ORIGINS` changes that list.
- **Testing:** `scripts/android/test` builds a debug APK that syncs with the throwaway test server, runs it in an Android 15 emulator (needs `/dev/kvm`), and drives it with `e2e/android.mjs` next to a laptop in Chromium: sync both ways, the server address in Settings, a restart with the server out of reach (the data is still there, edits queue and go through once it's back), and the Today widget on the home screen (added from Settings, a task checked off in it reaching the laptop, its + opening the task box). `scripts/android/test stop` stops the emulator.
- `scripts/android/icons` redraws the icon, a calendar grid on the accent green.

## Upgrading a running deployment

```sh
docker compose up -d --build
```

Reload the app on each device. Each one replays the change log once after a schema upgrade, so the first sync takes a little longer. A tab still running an older version stops editing a day whose journal has something it doesn't know, such as a notes box, an equation or an image: the journal stays empty and ignores typing (nothing is lost) until you reload. It also shows a label with a hand-picked color in blue, and subtasks as tasks of their own.
