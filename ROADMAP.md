# Roadmap

Work that's been spotted but not started. Remove an item in the PR that finishes it.

## Checks

- **Train the beta ranker.** The switch only appears once `RANK_TRAINED` has weights. Collect 50+ screenshots in a folder outside the repo: `node tools/capture-screenshots.cjs` on a retailers CSV for desktop and iPhone shots, plus real iPhone screenshots of TikTok Shop and any blocked stores. Label them with `node tools/serve-labels.cjs <shots folder>` and `http://localhost:8765/`, then run `node tools/train-ranker.cjs <labels.json> --write` and open a PR with the weights. Try the beta on new screenshots before turning it on by default.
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
