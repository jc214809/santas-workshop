# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Keep this file short: it loads in every session.** Feature detail goes in `docs/dev/<topic>.md`, and this file gets one pointer line (see [Topic notes](#topic-notes)). `tests/claude_md.test.cjs` fails above 16,000 characters, on a pointer to a missing file, or when a topic note isn't listed here.

Santa's Workshop is a buildless Christmas shopping planner served from GitHub Pages (`https://jc214809.github.io/santas-workshop/`). It has no bundler, no npm packages and no server of its own. Data lives in the signed-in user's Google Sheet. Product-link lookups go to a Cloudflare Worker in `api/`.

## Commands

```bash
python3 -m http.server 8765          # local preview at http://localhost:8765 (the localhost origin on the shared OAuth client; other ports get origin_mismatch)
find src -name '*.js' -exec node --check {} +   # syntax check
node tests.cjs                       # app tests (vm sandbox, fake DOM, mocked Google + product API)
node tests/worker.test.cjs           # Worker lookups against tests/fixtures/ store pages
node tests/train-ranker.test.cjs     # offline ranker training on synthetic labels
node tests/capture-screenshots.test.cjs  # screenshot capture script (no Chrome needed)
node tests/serve-labels.test.cjs     # labeling server (screenshot list, marks, refused paths)
node tests/label-page.test.cjs       # label page scripts share one scope: no name declared twice
node tests/claude_md.test.cjs        # this file's size and pointers
python3 -m py_compile fetch_product.py
```

Run all of these before saying a change is done. There is no CI test workflow; the only workflow deploys the Worker.

Deploy:
- **Site:** push to `main`. GitHub Pages publishes from the branch root. There's no build step.
- **Worker:** Actions → *Deploy product details API* → Run workflow (manual `workflow_dispatch`). Changes in `api/` are **not live until someone runs it**. Its URL is hardcoded as `PRODUCT_API_URL` in `src/editor/lookup.js`.

## Hard rules

- Keep it buildless: plain `index.html` + `styles.css` + classic scripts under `src/` with relative asset paths. No frameworks, packages, modules or build tooling without a clear reason. Prettier (`npx --yes prettier@3.3.3 --write "js/*.js" tests.cjs index.html`, config `.prettierrc.json`) is run on demand; there's no `package.json`.
- Never put a client secret, API key or Cloudflare token in the repo. The Google OAuth client ID (`DEFAULT_CLIENT` in `src/google/signin.js`) is public by design (shared with Disney Planning).
- The repo and site are public. Never commit gift data, workbook IDs, exported JSON backups or screenshots showing someone's list.
- Every user-supplied string rendered to HTML goes through `esc()`, and every link through `validURL()` (http/https only). The one exception is gift photos: `validImage()` also allows an inline `data:image/jpeg;base64` thumbnail (≤ `PHOTO_MAX` chars) cropped from a screenshot.
- Product prices fill **target price**, never paid price. Only USD prices auto-fill.

## Never commit

- `santas-workshop-*.json` exports or any `--backup` output from `fetch_product.py`
- `.wrangler/`, `.dev.vars`, or any Cloudflare credential
- `.claude/settings.local.json`
- Screenshots used for labeling, or `ranker-labels*.json` / `ranker-misses*.json` from `tools/label-screenshots.html` (only the trained weights in `RANK_TRAINED` get committed)

## Cross-cutting gotchas

- Style: Prettier-formatted, one statement per line, descriptive names, small functions with a comment saying why. Each `src/` file has one responsibility and starts with `'use strict'` and a one-line summary.
- `src/` is grouped by feature: `core/` (helpers, data model, state), `list/` (gift list and spending summary), `editor/` (add/edit dialog and product-link lookup), `screenshot/` (OCR reading, text parsing, photo finder, ranker), `google/` (sign-in, workbook search, Sheets, sharing, invites), and `main.js` last. New code goes in its feature folder, with a script tag added to `index.html` in load order.
- `src/` files are classic scripts sharing one global scope (no import/export), loaded with `defer` in the order listed in `index.html`. Top-level code that runs at load may only use what earlier files define; wiring that needs several files goes in `src/main.js` (last). A new file needs a `<script>` tag in the right place.
- `tests.cjs` runs the `src/` files (in `index.html`'s order, read from the page) inside `vm.createContext` with a hand-made `document`/`fetch`/`localStorage`. A browser global the app starts using (e.g. `AbortController`) must be added to that context or tests throw `ReferenceError`. Functions a test calls must be added to the `globalThis.test={…}` export line.
- The test `fetch` mock asserts a Google `Authorization` header unless the URL is the product API, so new non-Google fetches need their own branch in the mock.
- `busy` (a Sheets save in flight) and `lookup` (a product fetch in flight) gate the editor. Async results check `isCurrent()`/`session` before touching the form, so a closed dialog or signed-out session never gets late writes.
- The README's "Add a gift: link, screenshot or by hand" section still describes the local Python helper (`fetch_product.py --serve`). The app actually calls the Worker. The helper is now only useful for command-line backup enrichment.

## Topic notes

Read the note before changing its area. Update it in the same PR.

| Area | Note |
| --- | --- |
| Product link lookup: Worker, allowlist, extraction, Target rendered price, client tracker, add from screenshot (Tesseract.js), ranker beta and offline training | `docs/dev/product-lookup.md` |
| Google sign-in, finding the workbook in Drive, workbook format, save/conflict flow | `docs/dev/sheets-storage.md` |
| UI refresh: design tokens, buttons, dialogs, layout, list rows, add/edit flows (phased plan) | `docs/dev/ui-plan.md` |

## File map

| Path | What it is |
| --- | --- |
| `index.html` | Markup: header (`#connect`, and `#account-actions` with Open Google Sheet … Sign out), hero, stats, workspace, `#editor` dialog (with `#lookup-tracker`), `#settings` sign-in dialog (with `#workbook-choices` picker) |
| `src/core/util.js` | `$`, `esc`, `validURL`, `validImage`, `money`, `clone` |
| `src/core/model.js` | Statuses, `validate`, `totals`, `bought`, size and price limits |
| `src/core/state.js` | Shared state (`state`, `view`, `session`, `busy`, `lookup`, `remoteChanged`…), `notice`/`errorNotice` (toasts), `isConnected`, `lock` (sign-out) |
| `src/list/render.js` | `render` and its parts: stats, gift cards (`giftHTML`, `priceText`), recipient sections, spending summary, `markView`, `isPhone` |
| `src/editor/editor.js` | Editor dialog: `openEditor` and its field builders, `showWay`, `updateEditPhoto`, `saveEditor`, delete |
| `src/editor/lookup.js` | `cleanProductURL`, product fetch (`fetchProductDetails`), lookup panel (`showLookupFields`, `startLookupPanel`) and finish step (`askFinish`, `finishChoices`) |
| `src/screenshot/ranker.js` | Learned ranking of screenshot options (`ranked`, `learnChoice`); beta switch to offline-trained `RANK_TRAINED` (`rankerBeta`, `setRankerBeta`) |
| `src/screenshot/text.js` | Names, prices and order total from OCR text (`screenshotOptions`) |
| `src/screenshot/photo-finder.js` | Product photos in a screenshot (`findPhotoBoxes`, `cropPhotos`) |
| `src/screenshot/ocr.js` | Tesseract loading (`ocrReady`), grey copy, `recognizeScreenshot`, `screenshotPhotos`; no DOM wiring, so `tools/` can load it |
| `src/screenshot/reader.js` | `readScreenshot`, screenshot choices and the beta switch, paste/drop |
| `src/google/sheets.js` | `googleRequest`, `readRemote`, `decodeRows`, `syncTask`, `saveToSheet` |
| `src/google/signin.js` | Connect dialog and token flow (`onSignInToken`); scopes and `DEFAULT_CLIENT` |
| `src/google/invite.js`, `src/google/workbook-search.js` | Invite links; finding the workbook in Drive (`findWorkbook`, `chooseWorkbook`) |
| `src/google/sharing.js` | Add editor (`addEditor`, `driveRequest`) |
| `src/main.js` | Load-time wiring (list buttons, tabs, import/export, refresh, sign-out) and the first `render()` |
| `.prettierrc.json` | Prettier settings |
| `styles.css` | Design tokens in `:root` (colour roles, spacing, radius, type scales; use them, no literals), one button system (`.primary`, `.danger`, `.text-button`, `.small`), shared dialog shape, CSS tree scene, lookup tracker |
| `src/core/icons.js`, `src/core/dialog.js` | `icon(name)` inline SVGs (and `data-icon` slots in static HTML); `openDialog()` opens a dialog on its first field; field-level validation errors |
| `icon.svg`, `favicon-32.png`, `apple-touch-icon.png` | Brand mark: header logo and SVG favicon; PNG fallback and 180px iOS home-screen icon rendered from it. Re-render the PNGs if the SVG changes |
| `tests.cjs` | Dependency-free app tests |
| `tests/claude_md.test.cjs` | Keeps CLAUDE.md short and its pointers real |
| `tools/capture-screenshots.cjs` | Local-only: desktop and iPhone 17 Pro screenshots of each URL in a retailers CSV, via headless Chrome (DevTools protocol, no packages); output must be outside the repo |
| `tools/serve-labels.cjs`, `tools/label-screenshots.html`, `tools/train-ranker.cjs` | Local-only ranker training: serve the shots folder to the labeling page, label in the browser, then train and `--write` `RANK_TRAINED` |
| `tests/train-ranker.test.cjs`, `tests/capture-screenshots.test.cjs`, `tests/serve-labels.test.cjs`, `tests/label-page.test.cjs` | Trainer tests on synthetic labels; capture script tests without Chrome; labeling server; label page scripts never repeat a top-level name |
| `tests/worker.test.cjs`, `tests/fixtures/` | Worker tests; fixtures are trimmed real store pages |
| `api/worker.js` | Cloudflare Worker: `GET /fetch?url=` product metadata, `GET /health` |
| `api/wrangler.toml` | Worker config, including the `BROWSER` (Browser Rendering) binding |
| `.github/workflows/deploy-product-api.yml` | Manual Worker deploy + health check |
| `.github/pull_request_template.md` | PR sections, including `## Docs` |
| `fetch_product.py` | Stdlib Python helper: CLI product fetch into a JSON backup, plus a legacy `--serve` localhost mode |
| `README.md` | User-facing setup: Pages, Google OAuth, Worker deploy |
| `ROADMAP.md` | Spotted-but-not-started work; remove an item in the PR that finishes it |
