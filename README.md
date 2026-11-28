# IronLog landing page

A single-page marketing website for the IronLog Android app. Plain HTML, CSS and JavaScript — no build step, no dependencies, no backend. Dark theme and colors match the app spec.

## Files

```text
index.html          Landing page content and phone/screen mockups
css/styles.css      Landing page design system and responsive rules
js/main.js          Mobile menu, scroll reveal, nav highlighting, download link hint
assets/favicon.svg  Website favicon (not the Android launcher icon)
app/                The working web app (see below)
```

## Preview locally

Open `index.html` in a browser, or serve the folder:

```bash
# Python 3
python -m http.server 8000
# then visit http://localhost:8000
```

## Set your download link

In `index.html`, find the download button and replace the placeholder `#`:

```html
<a class="btn btn-primary btn-lg" href="#" data-download-link>Download for Android ...</a>
```

Use your APK URL or Play Store listing URL. Once the link is real, the setup hint below the button hides itself automatically. Also update the `og:` meta tags at the top of `index.html` with your public URL when you know it.

## Deploy for free

### GitHub Pages

1. Create a GitHub repository and push these files to its `main` branch.
2. In the repository, go to **Settings → Pages**.
3. Set **Source** to **Deploy from a branch** → **main** → **/** and save.
4. Your site will be live at `https://<username>.github.io/<repository-name>/`.

No `.nojekyll` file is needed for this plain HTML site.

### Netlify / Vercel

1. Sign up and choose **Add new site → Import an existing project**.
2. Connect the repository.
3. Build command: **leave empty**. Publish directory: **`.`** (or the folder containing `index.html`).
4. Deploy. Both providers also support drag-and-drop of this folder from their dashboards.

## IronLog web app (`app/`)

A working, installable PWA with the same core screens as the Android spec: Week, Exercises, Log Workout, History, Settings, rest timer, streak, kg/lb units, and JSON backup/restore. All data is stored in the browser's localStorage — there is no backend and no account.

### Run it

**Simplest:** double-click `app/index.html`. The app works from `file://` — no server needed.

**For PWA install / offline caching:** serve over HTTP from this folder:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/app/`. On a phone on the same network, use your computer's LAN IP instead of `localhost`. In Chrome/Edge you can install it via **Install app** in the address-bar menu; the service worker caches the shell for offline use.

### Files

```text
app/index.html            App shell and icon sprite
app/css/app.css           Dark app design system and layouts
app/js/domain.js          Week, suggestion, PR, unit, streak and date logic
app/js/store.js           localStorage persistence and backup parsing
app/js/app.js             Screens, routing, events, timer, import/export
app/manifest.webmanifest  PWA install metadata
app/sw.js                 Offline cache
app/icon.svg              PWA icon
```

### Differences from the Android app

- Photos are downscaled to 900px/JPEG in localStorage; browser storage is limited, so keep photo counts modest.
- Backup is a single JSON file containing data and photos, not the Android ZIP format.
- Reminders fire while the app tab is open (browsers cannot schedule exact alarms in the background).
- Notification permission is requested when you enable reminders or start a rest timer.

## Notes

- The Google Fonts link on the landing page loads Space Grotesk and Inter. If a visitor is offline, the CSS falls back to system fonts. The web app uses system fonts with Space Grotesk as a preferred local font.
- All phone/screen previews on the landing page are HTML/CSS mockups — no screenshot images required.
- Neither page collects data. The landing page's only external request is the optional font stylesheet.
