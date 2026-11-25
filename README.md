# Chaotic Good Guild website

The website at [www.chaoticgoodguild.com](https://www.chaoticgoodguild.com): an illustrated village where each character leads to a room of the Guild.

## How it's organized

| Folder | What's in it |
|---|---|
| `site/` | The finished website that Cloudflare publishes. Generated, so don't edit it by hand. |
| `worker/` | The Guild's small server on Cloudflare: signups (to the Guild's database and Kit), anonymous test answers, downloads |
| `wrangler.jsonc` | Cloudflare settings: the site folder, the server, the database |
| `src/places.json` | Every room: its web address, title, popup text, sparkle marker, and the part of the village shown on its page. |
| `src/site.css` | Shared look for every page (colors, fonts, layout). |
| `src/logo.b64`, `src/star.b64` | The Guild logo and its star (PNG images stored as text). |
| `tools/scene.py` | The village artwork, drawn in code so every character stays consistent. |
| `tools/build.py` | Turns `src/` and `tools/scene.py` into the finished `site/`. |
| `tools/share_images.py` | Renders the preview pictures that appear when a page is shared. |
| `src/alignment.json` | The alignment test: statements, answer scale, and the nine results. |
| `src/alignment.js` | How the alignment test runs and scores, entirely in the visitor's browser. |
| `src/alignments/` | The nine result portraits. |
| `docs/alignment-items.md` | A readable list of the test's statements for review (generated). |
| `src/spread.json` | The star spread: position names, questions and on-page prompts (drafts to rewrite). |
| `src/meanings.json` | Every card's keywords, meaning, counsel and tone (Ryan's words where he wrote them, drafts elsewhere). |
| `docs/card-meanings.md` | A readable list of all 78 meanings for review (generated). |
| `tools/test_spread.js` | Checks the reading summary: `node tools/test_spread.js` |
| `src/spread.js` | How the shuffle, deal and card-turning work, entirely in the visitor's browser. |
| `tools/deck.py`, `tools/deck_lib.py`, `tools/characters.py` | The tarot deck and the cast it's drawn from. |
| `tools/test_alignment.js` | Checks the scoring: `node tools/test_alignment.js` |

## Rooms

| Address | Room |
|---|---|
| `/tarot/` | The Chaotic Good Spread: shuffle, stop, and deal six cards into the Guild star |
| `/tarot/cards/<card>.svg` | Every card of the deck, used by the spread |
| `/calendar/` | The Guild Calendar |
| `/notice-board/` | The Notice Board |
| `/guild-hall/` | The Guild Hall |
| `/stories/` | Reynard's Stump |
| `/market/` | The Galleon Market |
| `/about/` | The Raising |
| `/today/` | The app: Mira's card for today (the installed app opens here) |
| `/journal/` | The app: readings kept on the visitor's own device, with their notes. Never sent anywhere |
| `/offline/` | The app: shown offline when a page isn't saved yet |
| `/tarot/priestess/` | Secret: The Priestess by Moonlight, the High Priestess Spread. Opens only on the day of the full moon (the visitor's local date); not in menus or the sitemap. Preview with `?preview=fullmoon` |
| `/alignment-test/` | The City of Red: the alignment test |
| `/alignment-test/<alignment>/` | One page for each of the nine alignments, e.g. `/alignment-test/chaotic-good/` |

## Making a change

1. Edit the files in `src/` or `tools/`.
2. Run `python3 tools/build.py` (and `node tools/test_alignment.js` if you changed the test) (and `python3 tools/share_images.py` if the artwork changed).
3. Commit and push. Cloudflare (Workers Builds) publishes the new version within a minute or two.

## The Guild app

The website installs as an app on phones and computers (no app store). `tools/app_page.py` builds the manifest
(`/manifest.webmanifest`: name, colours, icons in `src/icons/`, shortcuts), the service worker (`/sw.js`: pages work
offline; inside the installed app the whole village and all 78 cards are saved), `/today/`, `/journal/` and `/offline/`.
Words are in `src/app.json`. `src/app.js` runs on every page: the journal, the "Keep this in your journal" buttons and the
"Bring the Guild home" install help in the footer.

## Hosting (Cloudflare Workers)

The site is served by Cloudflare Workers with static assets: Cloudflare serves `site/` as is, and `worker/index.js`
answers only `/api/*`. Each push to `main` deploys (Workers Builds runs `npx wrangler deploy`; there's no build step).

- **Database (D1, "guild")**: `signups` and `answers` tables, created automatically on first use.
- **Secrets** (Worker → Settings → Variables and secrets): `KIT_API_KEY`, `KIT_FORM_ID`, `ADMIN_KEY`.
- **Downloads**: `/api/admin/signups.csv?key=ADMIN_KEY` and `/api/admin/stats.csv?key=ADMIN_KEY`.
- **Headers**: `site/_headers` (written by the build).
- Tests: `node tools/test_worker.mjs`.

`netlify.toml` and `netlify/` are left from the old host and can be deleted once Netlify is closed.
