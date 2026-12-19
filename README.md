# Screen Vault

**Every story. One collection.**

Screen Vault is a personal entertainment library tracker built by **Nithin Karumburu**. Keep your movies, series, anime, books, manga, and games in one vault — what you want to watch, what you're in the middle of, and what you've finished.

🌐 **Live web version:** https://screen-vault-ten.vercel.app/

## Features

- **One library for everything** — movies, TV/web series, anime, books, manga, and games, each with format-appropriate statuses (To Watch, Watching, Completed, To Read, Reading, To Play, Playing, and more)
- **Auto-fill by name** — type a title and Screen Vault finds the poster, year, genres, synopsis, creator/author/director, runtime/length, platform, and community rating for you, using free public sources (TVMaze, Kitsu, Open Library, Wikipedia/Wikidata, CheapShark). No API keys needed.
- **Google Sheets / names import** — upload a sheet of names (`.xlsx`, `.csv`, `.tsv`), paste a Google Sheets share link, or paste names one per line. Titles save immediately and auto-fill their details, with duplicate detection and undo.
- **Watch-next picker** — can't decide? Filter by format, mood/genre, time available, and rating, and let the vault pick for you.
- **Progress tracking** — season/episode, chapter/page, hours/percentage
- **Favourites, tags, ratings, and notes** — your personal rating stays separate from the community rating
- **Search, filters, sorting, grid/list views, and library insights**
- **Backup your way** — CSV/JSON export and import. Your library is stored on your device; there is no account and no cloud sync.

## Repository layout

| Path | What it is |
| --- | --- |
| Repository root (`index.html`, `src/`, `package.json`, `supabase.sql`) | The original Screen Vault web version |
| [`mobile-app/`](mobile-app/) | The cross-platform Android & iPhone app (Expo / React Native / TypeScript) |

## Run the mobile app

You need [Node.js](https://nodejs.org/) and the free **Expo Go** app on your phone.

```bash
cd mobile-app
npm install
npx expo start
```

Then scan the QR code with your phone camera (iPhone) or the Expo Go app (Android) to open Screen Vault on your device.

See [`mobile-app/README.md`](mobile-app/README.md) for full setup, build, and store-launch instructions, and [`mobile-app/STORE_LISTING.md`](mobile-app/STORE_LISTING.md) for the draft store listing.

## Status

- ✅ Web version live
- ✅ Android/iPhone app built and verified (typecheck, unit tests, Expo Doctor, iOS + Android bundles)
- ⏳ App Store / Google Play launch pending the author's Apple Developer and Google Play accounts

## Author

Built by **Nithin Karumburu**, a computer science student (2027 batch) at VIT-AP.

## Licence

See [`mobile-app/LICENSE`](mobile-app/LICENSE).
