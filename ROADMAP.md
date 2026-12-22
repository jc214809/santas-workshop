# Roadmap

Work that's been spotted but not started. Remove an item in the PR that finishes it.

## Checks

- **Real TikTok screenshot.** Since PR #24, every screenshot is read from a grey copy of the image. This should help TikTok's red and pink prices, but it has only been tested on a desktop Frost Buddy screenshot. Try a real TikTok order or product screenshot and check the name, price and photo.
- **New screenshots for shots that hide the title or price.** 35 shots have a title or price the scorer skips until they're replaced: pop-ups, prices below the fold, bot-check and error pages, and products with no price. The list, with what to take for each, is `~/ranker-shots/needs-new-image.csv` (outside the repo).
- **Live UI on a phone.** Check the person headers on a real phone: the pine band, the budget bar colours (white, gold within $10, light red beyond) and the alert chips in the footer. Also add the site to the Home Screen and check the standalone safe areas (top bar below the notch, tab bar and dialog buttons above the home indicator), turn the phone sideways to check content stays clear of the notch, and focus a field to confirm Safari doesn't zoom in.

## Fixes

- **Big desktop prices.** On full-size desktop shots, a large or bold price is often not read at all (Costco "$59⁹⁹" reads "57 o"; also Dell, True Value, Coach, Schnucks, Shoe Carnival). Reading the whole shot at half size fixes some, but re-reading only the tall lines at half size was a wash (it broke IKEA and Lands' End sizes). Try a whole-shot half-size second read when no price is found. The same goes for big app prices with raised cents at full size: Home Depot "$174⁰⁰" reads "$474.00", Best Buy "$649⁹⁹" reads "*649*", and others come out as "$QQoo" or "79%" (9 of the 33 app shots).
- **Remaining screenshot titles (7 retailers short).** Desktop pages where OCR runs the title into the price column or badges: Best Buy ("Bose - QuietComfort Headphones $21 g°° 8 payments…", LG washer), Walmart (VIZIO, TOPVISION: no rating read near the title, so description lines win), Lands' End (coat ×2 lose to a row of feature chips by the review link; Supima has "48 hours [15 >" run into it), Amazon (AirPods; an iPad-width Echo Dot page). Text printed on product photos beats the title: Kroger (egg carton "EXTRA LARGE … WHITE EGGS", chicken pack) and Barnes & Noble (Plum desktop's cover text and format card, Murdle). OCR misreads that no rule should guess back: Kroger "EGO Snowman Ornamente", QVC "Ox" (read as an icon scrap) and "HyperAlRionic", B&N TCL tablet (first title line never read). Tried and dropped: cutting desktop lines into columns at 4+ word-height gaps (5 titles gained, 5 lost). A next step would keep the layout read's word boxes (it returns only text today) so photo text can be told apart by confidence and columns cut on the layout too; that needs a full desktop re-score.
- **Prices OCR never reads.** Badge, garbled-column and layout-fallback passes fixed Publix, Kroger, Disney Store and Barnes & Noble. Still unread: Dell's "$69.99" in the phone page's sticky bottom bar (only "Estimated Value $99.99" is read), a little shorter than the unread-price pass's 1.3 lines.
- **README "Add a gift" section.** It still describes the local Python helper (`fetch_product.py --serve`), but the app calls the Cloudflare Worker. Rewrite it for the Worker and the add-from-screenshot flow.
- **Restore-backup confirmation.** Restoring a backup asks with the browser's `confirm()` pop-up (`src/main.js`). Replace it with an in-app dialog, like the editor's inline delete question.
- **Edit person summary casing.** `personSummary` in `src/editor/editor.js` says "3 gifts · 2 bought". The list headers now say "3 Gifts · 2 Bought" (Title Case). Make them match.

## Housekeeping

- **Old remote branches.** Delete the merged branches that are still on GitHub.
- **Prettier command in CLAUDE.md.** It formats `js/*.js`, but the code moved to `src/`. Point it at `src/**/*.js`. Also delete the empty, untracked `js/` folder.
