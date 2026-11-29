# Roadmap

Work that's been spotted but not started. Remove an item in the PR that finishes it.

## Checks

- **Retrain the beta ranker with more labels.** Weights retrained 2026-11-29 from 66 labeled retailer screenshots: names 26% → 33% top-1 held out, photos 57% → 60% (within noise), prices not kept (12 usable, trained was worse). Add real iPhone TikTok Shop shots to `iphone-real/`, label with `node tools/serve-labels.cjs <shots folder>`, rerun `node tools/train-ranker.cjs <labels.json…> --write`. Try the beta on new screenshots before turning it on by default.
- **Screenshot reader misses most prices.** In those 53 labels the right price was offered on only 18 (23 had no price found, 12 had only wrong ones); the right name was missing on 25. That is a reader problem (OCR and `text.js`), not ranking. Use the labeling page's Correct name/price boxes and **Download misses** to collect cases.
- **Real TikTok screenshot.** Since PR #24, every screenshot is read from a grey copy of the image. This should help TikTok's red and pink prices, but it has only been tested on a desktop Frost Buddy screenshot. Try a real TikTok order or product screenshot and check the name, price and photo.
- **One more desktop store screenshot.** The new rules (skip the address and bookmarks bars and the store's menu, prefer the line just above the price) were tuned on one page. Try another store's desktop page.
- **Live UI on a phone.** Check the person headers on a real phone: the pine band, the budget bar colours (white, gold within $10, light red beyond) and the alert chips in the footer.

## Fixes

- **Failing Cloudflare Workers Builds check.** A Cloudflare Workers Builds check runs on PRs and fails. The Worker is actually deployed by the manual *Deploy product details API* workflow. Either fix the Cloudflare build settings or disconnect the repo from Workers Builds.
- **README "Add a gift" section.** It still describes the local Python helper (`fetch_product.py --serve`), but the app calls the Cloudflare Worker. Rewrite it for the Worker and the add-from-screenshot flow.
- **Restore-backup confirmation.** Restoring a backup asks with the browser's `confirm()` pop-up (`src/main.js`). Replace it with an in-app dialog, like the editor's inline delete question.
- **Edit person summary casing.** `personSummary` in `src/editor/editor.js` says "3 gifts · 2 bought". The list headers now say "3 Gifts · 2 Bought" (Title Case). Make them match.

## Housekeeping

- **Old remote branches.** Delete the merged branches that are still on GitHub.
- **Prettier command in CLAUDE.md.** It formats `js/*.js`, but the code moved to `src/`. Point it at `src/**/*.js`. Also delete the empty, untracked `js/` folder.
