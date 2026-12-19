# Screen Vault — Android & iPhone app

Every story. One collection.

Screen Vault is a personal entertainment library tracker for movies, TV/web
series, anime, books, manga and games, built as **one Expo + React Native +
TypeScript codebase** that runs on both Android and iPhone.

- Expo SDK 58 · React Native 0.88 · React 19 · TypeScript
- No backend, no accounts, no API keys, no ads, no tracking
- Your library is stored **on your device** (AsyncStorage) and survives restarts

## Features

- **Library home** — stats (total / completed / in progress / on your list),
  category navigation (Library, Favourites, Movies, Series, Anime, Books,
  Manga, Games), search, labelled status/genre/platform filters, 7 sort
  orders, grid/list toggle, correct empty vs no-results states.
- **Title cards & details** — poster or generated placeholder art, status,
  genres, platform, your rating and community rating, favourite toggle, and a
  full read-only details view (synopsis, notes, creator, length, progress,
  tags, dates, info source) with Edit, Refresh info and Delete-with-undo.
- **Add / edit with auto-fill by name** — type just the name; matches appear
  from free keyless public sources (TVMaze for series, Kitsu for anime/manga,
  Open Library for books, Wikipedia for movies/games, CheapShark for games).
  Picking a match fills poster, year, genres, synopsis, creator, length,
  platform and community rating — never overwriting your status, personal
  rating, notes, progress, favourite, tags or dates. Refresh info works the
  same way from Details, with a confirm step listing what will change.
- **Import names from Google Sheets** — upload a sheet downloaded from Google
  Sheets (.xlsx with tab picker, .csv, .tsv), paste a share link (works when
  shared "anyone with the link"; private sheets get plain guidance, never a
  password prompt), or paste names one per line. A names-only sheet works;
  Format/Status/Year/Rating/Genre/Platform/Notes columns are read when
  present. Preview checklist marks New / Already in your library / Duplicate
  in sheet, then titles are saved immediately while their info fills in
  automatically, with progress, cancel, a summary and undo for the batch.
  A sample template (`screen-vault-template.csv`) is included and shareable
  from the app.
- **Watch-next picker** — one pick from your to-watch / to-read / to-play /
  wishlist titles (optionally including in-progress), filtered by format,
  mood/genre, time available and minimum community rating, with a shuffle
  animation, a data-grounded "why this one" line, Start watching/reading/
  playing (updates status + date started, with undo), Pick again and
  Not tonight.
- **Backup** — export your library as JSON or CSV via the share sheet;
  import a backup file (add to library or replace it) with validation.
- **Demo titles** — the 4 original titles are seeded, clearly labelled Demo,
  and removable in one tap.
- **Accessibility** — ≥44pt touch targets, screen-reader labels, labelled
  filters, keyboard avoidance in forms, dark high-contrast theme.

## Run it on your phone (fastest way)

1. Install Node 20+ (built/tested with Node 24) and the free **Expo Go** app
   on your Android phone or iPhone.
2. In this folder:
   ```bash
   npm install
   npx expo start
   ```
3. Scan the QR code with Expo Go (Android) or the Camera app (iPhone).
   Your phone and computer must be on the same Wi-Fi network.

Note: Expo Go is for development. For a real installable app you build with
EAS (below) — no Mac or Android Studio needed.

## Build installable apps with EAS

EAS is Expo's cloud build service. You need a free Expo account
(https://expo.dev) — create it yourself; nobody else can do this step for you.

```bash
npm install -g eas-cli        # or use: npx eas-cli@latest
eas login
eas init                      # links this project to your Expo account
```

### Preview build (share with yourself / testers)

```bash
# Android APK you can install directly on an Android phone:
eas build --profile preview --platform android

# iPhone build for registered test devices (internal distribution):
eas build --profile preview --platform ios
```

EAS gives you a download link/QR code when the build finishes. For iOS
internal distribution you will be asked to register your iPhone's UDID
(EAS walks you through it); a paid Apple Developer account is required for
installing on a real iPhone outside Expo Go.

### Production builds (for the stores)

```bash
eas build --profile production --platform android   # .aab for Google Play
eas build --profile production --platform ios       # .ipa for App Store
eas submit --profile production --platform android  # optional: upload to Play
eas submit --profile production --platform ios      # optional: upload to App Store Connect
```

Build profiles live in `eas.json` (development / preview / production).

## ⚠️ Before you submit: change the bundle ID / package

`app.json` currently uses the placeholder **`com.screenvault.app`** for both
the iOS `bundleIdentifier` and Android `package`. If you own a domain, change
both to reverse-domain form you control (e.g. `com.yourname.screenvault`)
**before your first store submission** — store identities cannot be changed
afterwards. Keep the two values identical to each other.

## Store launch checklist

### Accounts (only you can create these)
- [ ] **Apple Developer Program** — enrol at https://developer.apple.com
      (annual fee; verify the current price at signup — it has been
      US$99/year). Needed to publish on the App Store and to install
      preview builds on a real iPhone.
- [ ] **Google Play Console** — register at https://play.google.com/console
      (one-time fee; verify at signup — it has been US$25). Identity
      verification can take a few days, so start early.
- [ ] **Expo account** (free) for EAS builds.

### Prepare the listing (drafts are in `STORE_LISTING.md`)
- [ ] App name, subtitle/short description, full description, keywords
- [ ] Category: Entertainment (suggested)
- [ ] Screenshots — capture from a preview build or Expo Go:
      - iPhone 6.9" (1320×2868) and 6.5" (1242×2688) sets for App Store
      - Android phone screenshots (min 1080px on the short side) for Play,
        plus a 1024×500 feature graphic
      - Shot list is in `STORE_LISTING.md`
- [ ] App icon is ready (`assets/icon.png`, 1024×1024) — Play also wants a
      512×512 version; downscale the same file.
- [ ] **Privacy policy URL** — both stores require a public URL. A draft
      policy is in `STORE_LISTING.md`; host it anywhere public (e.g. a
      GitHub Pages page or a page on your own site) and paste the URL into
      both store listings. Fill in the support email placeholders first.
- [ ] Support email address (shown publicly on both stores)

### Privacy declarations (honest answers for this app)
- Data stays on the device; there are no accounts, ads, analytics or tracking.
- The app contacts public metadata APIs (TVMaze, Kitsu, Open Library,
  Wikipedia, CheapShark) **only** when you search/import/refresh a title,
  sending just the title name you typed. It also fetches a Google Sheet CSV
  only when you paste a share link.
- App Store privacy label: "Data Not Collected" is the expected answer for
  this design — confirm against Apple's current definitions when you submit.
- Google Play Data safety: no data collected/shared; data is stored locally
  and can be deleted by uninstalling or clearing app data. Confirm against
  Play's current form when you submit.

### Submit
- [ ] Production builds uploaded (EAS `submit` or manually in the consoles)
- [ ] Age rating questionnaires completed (no objectionable content;
      user-generated library entries only)
- [ ] Review notes: mention the demo titles, that no account is needed, and
      how auto-fill/import work, so reviewers can test without credentials
- [ ] Submit for review; typical first review takes from a day to a week —
      budget time for one round of feedback

## Development

```bash
npm install
npx expo start          # dev server (Expo Go / development build)
npm run typecheck       # tsc --noEmit
npm test                # pure-logic tests (CSV, dedupe, picker, …)
npx expo-doctor         # project health check
npx expo export --platform ios --platform android   # bundle proof
```

Project layout:

- `App.tsx` — screens and UI (library, details, add/edit, import, picker)
- `src/logic.ts` — pure, tested logic (parsing, dedupe, statuses, picker)
- `src/api.ts` — keyless public metadata lookups (auto-fill by name)
- `tests/logic.test.mjs` — logic tests (`npm test`)
- `assets/` — app icon, adaptive icon, splash, favicon (generated, original)
- `app.json` / `eas.json` — app identity and build profiles
- `STORE_LISTING.md` — store listing copy, screenshot plan, privacy draft
- `screen-vault-template.csv` — sample Google Sheets import template

## Known limitations (honest list)

- Library sync across devices is manual (export/import backup); there is no
  cloud account by design.
- A pasted Google Sheets link only works when the sheet is shared
  "anyone with the link" — private sheets must be downloaded and uploaded.
- Auto-fill quality depends on the free public sources; obscure titles may
  come back without a poster or synopsis, and everything stays editable.
- Poster entry is by URL (with preview and generated fallback art); there is
  no in-app photo-library picker in this version.
