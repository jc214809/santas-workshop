# Roadmap

Work that's been spotted but not started. Remove an item in the PR that finishes it.

## Checks

- **Real TikTok screenshot.** Since PR #24, every screenshot is read from a grey copy of the image. This should help TikTok's red and pink prices, but it has only been tested on a desktop Frost Buddy screenshot. Try a real TikTok order or product screenshot and check the name, price and photo.
- **Full-size store-app screenshots.** The 33 store-app shots (Walmart, Dick's, Disney, Home Depot, Best Buy, Sam's, Etsy, Nike) were scored from 281 px wide copies, too small for OCR to read most prices. Rescore them from the full-size originals.
- **Live UI on a phone.** Check the person headers on a real phone: the pine band, the budget bar colours (white, gold within $10, light red beyond) and the alert chips in the footer. Also add the site to the Home Screen and check the standalone safe areas (top bar below the notch, tab bar and dialog buttons above the home indicator), turn the phone sideways to check content stays clear of the notch, and focus a field to confirm Safari doesn't zoom in.

## Fixes

- **Big desktop prices.** On full-size desktop shots, a large or bold price is often not read at all (Costco "$59⁹⁹" reads "57 o"; also Dell, True Value, Coach, Schnucks, Shoe Carnival). Reading the whole shot at half size fixes some, but re-reading only the tall lines at half size was a wash (it broke IKEA and Lands' End sizes). Try a whole-shot half-size second read when no price is found.
- **Failing Cloudflare Workers Builds check.** A Cloudflare Workers Builds check runs on PRs and fails. The Worker is actually deployed by the manual *Deploy product details API* workflow. Either fix the Cloudflare build settings or disconnect the repo from Workers Builds.
- **README "Add a gift" section.** It still describes the local Python helper (`fetch_product.py --serve`), but the app calls the Cloudflare Worker. Rewrite it for the Worker and the add-from-screenshot flow.
- **Restore-backup confirmation.** Restoring a backup asks with the browser's `confirm()` pop-up (`src/main.js`). Replace it with an in-app dialog, like the editor's inline delete question.
- **Edit person summary casing.** `personSummary` in `src/editor/editor.js` says "3 gifts · 2 bought". The list headers now say "3 Gifts · 2 Bought" (Title Case). Make them match.

## Housekeeping

- **Old remote branches.** Delete the merged branches that are still on GitHub.
- **Prettier command in CLAUDE.md.** It formats `js/*.js`, but the code moved to `src/`. Point it at `src/**/*.js`. Also delete the empty, untracked `js/` folder.
