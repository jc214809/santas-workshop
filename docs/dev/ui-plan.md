# UI refresh plan

A review of every screen (November 2026, sample data, desktop 1280 px and phone 390 px) and the plan that came out of it. Work through the phases in order. Each phase is one or more commits on the `ui-refresh` branch. Tick items off here as they land, and note anything deliberately skipped.

## What's wrong today

1. **The list starts too far down.** Signed in on a phone, the first gift appears about 1,250 px down. Above it sit two rows of header buttons, the hero banner, four stat boxes, the tabs, Export/Import, a sync line and a section heading. On desktop it's about 840 px down.
2. **The same numbers appear twice.** The stat boxes and the Spending summary both show money spent and people counts.
3. **There's no visual system.** `styles.css` has 13 different corner radii, about 28 font sizes and around 50 hard-coded colours, against 8 colour tokens.

## Rules for every phase

- **Behaviour:** keep it buildless and follow CLAUDE.md. Behaviour may change only where this plan says so, and every behaviour change gets a test in `tests.cjs`.
- **Clean code:**
  - Small focused functions with descriptive names, and no duplicated markup builders.
  - Shared UI pieces (button, pill, chip, dialog footer) are one function or one CSS class, used everywhere.
  - No dead CSS or JS left behind.
  - Comments say why, not what.
- **CSS:** use tokens only, with no new hard-coded colours, sizes or radii outside `:root`.
- **Safety:** every user string still goes through `esc()` and every link through `validURL()`/`validImage()`.
- **Accessibility:** semantic HTML, keyboard reachable, visible focus, 44 px touch targets on phones, `aria-live` for status messages, and `prefers-reduced-motion` respected.

## Foundations (phase 1)

- ✅ **Colour roles** (tokens in `:root`): `--surface`, `--surface-muted`, `--border`, `--text`, `--text-muted`, `--primary` (pine) and `--primary-hover`, `--accent` (festive red, for brand moments only), `--danger` (red: over budget, delete, errors), `--warning` (gold/amber), `--success` (green), `--focus` (gold). Keep the existing pine, gold, red and paper palette; this gives each colour one job.
  - Main actions (Save, Add gift, Sign in) are **pine**.
  - Red means danger.
- ✅ **Scales** (also tokens):
  - Spacing: 4, 8, 12, 16, 24, 32 and 48 px.
  - Corners: 6 px (small), 10 px (controls), 16 px (cards), and fully round for pills.
  - Type: 12, 14, 16, 20 and 28 px, plus one hero size.
- ✅ **Fonts:** Playfair Display for page and dialog titles only. DM Sans everywhere else, including all numbers, with `font-variant-numeric: tabular-nums` on money.
- ✅ **Buttons:** one set of variants.
  - Primary: filled pine.
  - Secondary: outlined.
  - Text: link-style.
  - Danger: red text, confirmed before acting.
  - Two sizes, with at least 44 px height on phones and one primary per screen.
- ✅ **Icons:** one small inline-SVG icon set (`src/core/icons.js` or similar) replaces the mixed emoji icons (🎁 ☆ 📊 🔗 📷 🍕) in buttons, tabs and panels. Decorative icons get `aria-hidden`; icon-only buttons get an `aria-label`.
- ✅ **Dialogs:** one shared behaviour.
  - Opening one focuses the first field, not the ✕.
  - The footer always has Delete (if any) on the left, then Cancel and the main action on the right. The cancel button is always labelled "Cancel".
  - On phones, dialogs are full-height sheets with a footer that stays visible while scrolling.
- ✅ **Wording:**
  - "List" is what users manage, and "Google Sheet" is where it's stored. Avoid mixing "workbook", "spreadsheet" and "list" in UI text.
  - "Refresh from Sheets" becomes "Sync", and "Fetch details" becomes "Get details".
  - Short field labels ("Paid", "Target", "Budget") with the hint below the field, not inside the label.

Header notes: "Changed elsewhere" shows when a save is refused because the Sheet changed, or when one read on returning to the tab (`visibilitychange`, never a poll) finds different rows. A Sync button sits beside it, also on phones. The menu reads Open in Google Sheets · Share list · Sync · Back up and restore (Download backup, Restore from backup…) · Sign out.

Phase 1 notes: the tree illustration keeps its literal pixel geometry (colours are `--scene-*` tokens); the lookup panel's dismiss button keeps its context labels ("Cancel lookup", "Try another link", "Back to form") because it isn't a dialog footer. The remaining "workbook" wording in error messages and the workbook picker is untouched.

## Layout (phase 2)

- ✅ **Header (signed in):**
  - Logo on the left. On the right: a sync status ("✓ Saved", "Saving…", or "Changed elsewhere" with a Sync button) and one account menu button.
  - The account menu holds Open in Google Sheets, Share list, Sync, Back up and restore (today's Export/Import JSON), and Sign out. It's an accessible disclosure menu, closed with Esc or by clicking outside.
  - The menu replaces the five header buttons, the Export/Import buttons and the "Google Sheets · $X total set budgets" line.
- ✅ **Hero:** shown only when signed out. When signed in, a slim strip replaces it: "Christmas 2026 · N days to go" with the **＋ Add gift** and **Add a person** actions.
- ✅ **Overview:** one row instead of the stat boxes plus the Spending totals:
  - Spent, with the total budget beside it.
  - Left to spend.
  - Bought: X of Y gifts.
  - Still to find.
  - Unknown prices only when there are any, shown as a warning chip.
  - Drop "N over / N not started".
  - **Overview card** (`renderStats`, `overviewBar`): one white card, the same at every width. Spent and Left to spend are on top, with Left right-aligned. Below them, a bar shows spent against the total of the set budgets. Past 100% it fills and turns `--danger`, and its label says "over budget". There's no bar when nobody has a budget. Gifts bought and Still to find sit on a quieter row under a divider. On phones it's compact: smaller money (`--text-lg`), a 6px bar, counts that never wrap. The empty `.workspace-head` row (its tabs are fixed to the bottom) loses its border and padding, and the toolbar's top margin goes, so the search box sits just under the card.
- ✅ **Spending:** a sticky sidebar beside the list above 900 px (CSS `:has()`), above the list from 601 to 900 px, its own tab on phones.
  - **Rings:** green under 80%, gold (warning) from 80 to 100%, red over 100%.
  - **Amounts:** whole dollars when round.
  - **Filtering:** clicking a person's card filters the list to that person.
  - **Desktop:** a sticky right-hand sidebar next to the list, or collapsible, so it no longer pushes the list down.
  - **Phone:** its own tab.
- ✅ **Navigation:**
  - **Phone:** a bottom tab bar (Gifts · Watchlist · Spending) plus a floating ＋ button.
  - **Desktop:** a segmented control for Gifts and Watchlist.
- ✅ **List toolbar:** person dropdown (Everyone, each person, Up for grabs; a spending card sets it) and sort. Gifts always stay grouped by person, so sort orders rows inside each section: list order, price high to low (unknown last), or status.
  - Directly above the list, and stays visible on scroll.
  - Contains search, status filter chips with counts (All · Searching · Purchased · Delivered · Wrapped), a person filter, and sort (person, price, status).
  - The decorative "THE NICE LIST / A little something for everyone." heading goes or shrinks to a small label.

## List (phase 3)

- ✅ **Person sections:**
  - The header is a pine band (`--primary`, name in `--on-primary`, counts and budget text in `--on-primary-muted`, budget bar white well under budget, gold within $10 either side (`BUDGET_NEAR`), light red `--danger-on-primary` beyond; a red header was tried and read as an error) with the avatar, name, a small budget bar ("$137 / $150"), and "3 Gifts · 3 Bought" (Title Case).
  - The footer is a light pine strip (`--primary-soft`, thin top border): "+ Add gift", plus alert chips only when needed: red (`--danger-soft`/`--danger`) for over budget, gold (`--warning-soft`/`--warning-strong`) for missing paid prices. The warning icon takes the chip's colour. On the pine header the budget bar is white well under budget, gold within $10 either side, light red more than $10 over. Spend against budget lives in the header's bar, so the footer doesn't repeat it.
  - Edit person moves to a ✎ icon button.
  - Sections can be collapsed, and that choice is remembered per browser in `localStorage`, with reads and writes guarded by try/catch.
  - Desktop shows one column of compact rows instead of the uneven two-column card grid.
- ✅ **Gift row:** one component for gifts and the watchlist.
  - Clicking or tapping anywhere on the row opens the editor; Enter does the same when it has focus.
  - Status pill: a distinct colour per status. Searching amber, Purchased blue, Delivered gold, Wrapped green (the last step gets the "done" green), each with enough contrast.
  - Changing status in one step from the pill (for example "Mark wrapped") saves through the normal `saveToSheet` path.
  - Price: "Paid $68" once bought (no target or saving), "Target $149" while still searching.
  - The store name in the meta line, beside the photo, is the product link. There's no separate store button beside the pill.
  - A 16px store logo leads the meta line (`storeLogo`): the store's `/favicon.ico`, then Google's favicon service (`FAVICON_SERVICE`, sent only the store's domain) for stores that keep their icon elsewhere (Frost Buddy's Shopify CDN), then nothing.
  - Notes on one line, cut off with an ellipsis.
  - Shared gifts shown as small avatar chips instead of the "Shared with… · split N ways" sentence. The share price stays.
  - Photo always a 64 px square, with an emoji or icon tile when there's none.
  - The editor has no Icon / emoji field (never used); saving keeps a gift's existing emoji, new gifts get 🎁.
- ✅ **Watchlist:** the same row. The jargon "historical quotes only" becomes "Things you're tracking for yourself. Not counted in Christmas budgets."

## Add and edit (phase 4)

- ✅ **Add gift:** three equal tabs: **Link · Screenshot · Type it**. "Type it" replaces the "Enter details manually" footnote link.
  - **Get details** is attached to the link field as one input-plus-button.
  - Pasting a link starts the lookup (on the Link tab only; in the full edit form it waits for Get details).
- ✅ **Lookup and screenshot results:** shown as step 2 inside the same dialog, not a card floating over it.
  - No 🍕.
  - "What we found" becomes one preview card (photo, name, store, price), with only missing items flagged. Drop the Currency row and the row-by-row "Found" badges.
  - "Who is it for?" uses the same person chips as the form.
  - The footer matches the shared dialog footer.
- ✅ **Edit gift form:** grouped.
  - **Item:** photo, name, store, link.
  - **For:** person chips, which are easier to tap than checkboxes.
  - **Status and price:** status as a 4-option segmented control; Paid and Target side by side, with "$" inside the field.
  - **More** (collapsed): notes, icon, image link.
  - Photo about 160 px, with Change and Remove.
- ✅ **Edit person:** "$" inside the budget field and a short summary of their gifts.
- ✅ **Delete:** an in-app confirm or an Undo toast instead of `confirm()`, including saying what happens to shared gifts.
- ✅ **Sign-in:** a standard "Sign in with Google" button, with the existing-sheet link field behind "Open a different list…". The workbook picker stays.
- ✅ **Share list:** Invite and Add editor merge into one dialog: an email field, "Copy invite link", and the list of people with access.

## Polish (phase 5)

- ✅ **Feedback:**
  - Toasts replace the notice bar (`notice(message, { action, sticky })`; `errorNotice` for errors, which stay until dismissed). The "Saving to Google Sheets…" notice is gone: the header says "Saving…". Share list messages show inside its dialog, since a modal covers the toast.
  - Undo after delete. The inline confirm stays; Undo re-inserts the record into the list as it is now (and puts a deleted person back on their shared gifts), so edits made since survive.
  - Save status in the header.
  - Field-level errors: `dialog.js` turns the browser's validation bubble into a message under the field (`aria-invalid`, `aria-errormessage`).
- ✅ **Empty states:**
  - New list: "Add the people you're shopping for", then "Add your first gift".
  - No search results: a "Clear filters" button (it keeps the person filter).
- ✅ **Accessibility pass:** `--text-muted` darkened to `#56675f` (≥ 5:1 on every surface); pills were already ≥ 6.8:1. Phone selects are 44 px. The twinkle and toast motion only run with `prefers-reduced-motion: no-preference`. The ✕ on toasts and the ＋ button have labels. The toast is the live region that announces saves.

Not done: the backup restore still uses `confirm()`.

## Phone layout pass

A review at iPhone 14 Pro (393 px) and 17 Pro (402 px) widths led to these changes, all at 600 px and below unless noted:

- **Header on one row.** Account sits at the right of the brand's row (not full width), so its menu opens inside the screen. "Changed elsewhere" plus Sync may wrap to a second row rather than clip.
- **Link row.** `.link-group label` has no bottom margin. The generic label margin had left **Get details** (aligned to the row's end) 4px below the link box. A focused link box has no gold ring, only a `--primary` border: the user found the ring out of place there. **Get details** keeps an inset `--focus` ring for keyboard focus, inside its edge.
- **Person chips swipe.** On phones the **For** chips and the lookup's **Who is it for?** chips are one row that scrolls sideways (`.person-chips`: no wrap, hidden scrollbar, snap to each chip), like the status chips. `.form-group`/`.choice-group` get `min-width: 0`, because a fieldset otherwise grows to fit its content and the row would never scroll.
- **Toolbar doesn't stick.** `.section-heading` is static on phones. Status chips are one row that scrolls sideways (no scrollbar), and Person and Sort share a row.
- **16px fields and 44px targets.** Inputs, selects and textareas are 16px (iOS Safari zooms smaller ones on focus) and at least 44px tall. Checkbox rows, person chips and status segments are 44px tall. The rules use `:is()` so they beat `.toolbar-select select`.
- **2x2 overview.** Replaced by the overview card (see Overview above). The old `.stats`/`.stat` rules and their phone overrides are gone.
- **FAB clearance.** `main`'s phone bottom padding (140px, which already cleared the tab bar and + button) now adds `env(safe-area-inset-bottom)`.
- **Safe areas.** `viewport-fit=cover` is in the viewport meta, so `env(safe-area-inset-*)` is real on iPhone. The top bar, full-screen dialogs and the lookup panel clear the notch, and `.dialog-actions` clears the home indicator. `body` pads by the left/right insets so landscape content stays beside the notch. Code-only: the desktop preview frame can't show insets (see ROADMAP "Live UI on a phone").
- **Everywhere:** a gap above the person summary in the person editor, and a lock on a hidden person's Spending card.

## Stylesheets

The CSS lives in `css/`, one file per feature, each linked from `index.html` with a plain `<link>` (no `@import` chains, no build). The link order is the cascade order: `base.css`, `header.css`, `hero.css`, `overview.css`, `list.css`, `dialogs.css`, `editor.css`, `lookup.css`, `sign-in.css`.

- **`base.css`** loads first: the Google Fonts `@import`, every token in `:root` (plus the smaller `--text-hero`/`--text-emoji` at 900 and 600 px), element defaults, the button system, form controls, the toast, `.help`, `.sr-only` and `[hidden]` (`display: none !important`, so no other rule needs its own `[hidden]` copy). The phone rules that apply everywhere (44 px buttons, 16 px fields, `main`'s bottom padding) are here too.
- **One rule per thing.** Each selector's styles are in one rule, with its phone (≤ 600 px) and narrow (≤ 900 px) changes in media blocks at the end of the same file. Don't add a later "override" block; change the rule itself.
- **Order between files.** A rule in a later file beats an equally specific rule in an earlier one. Only `base.css` relies on that (feature files restyle buttons and inputs it sets up). `.recipient-picks` is also a `.form-group` (`dialogs.css`), so `editor.css` only adds its legend size and hint margin.
- **Where a new rule goes:** the file of the feature whose markup it styles. A new file needs a `<link>` in `index.html` in the right place, and a line in CLAUDE.md's file map.

The split (December 2026) folded the old Phase 2/3/4 and "Merge fixes" override blocks into their base rules. Its before/after check compared every element's computed style, box and screenshot in 26 app states at 9 widths from 393 to 1280 px, with hover and focus forced on and with reduced motion. It found no visible change. The only computed differences were properties with no effect: offsets on the static lookup panel, corner radius on boxes with no border or background, flex settings on grid containers, `vertical-align` on flex items, and `transition-property` on rows that have no transition. The rules it removed: ones that never won (the 44 px `.spend-pick` column on phones, the old two-column `.cards` and `.recipient-head` padding, the 84 px gift art), rules for markup that's gone (`.gift`, `.wide`, `.lookup-fields`, `.section-heading .eyebrow`), and repeats of a value already set (`[hidden]` copies, `.dialog-head h2`, `.add-panel .help`, the phone `h2` size, a reduced-motion `transition: none`).

## Checking a phase

- **Tests:** `find src -name '*.js' -exec node --check {} +`, `node tests.cjs`, `node tests/worker.test.cjs`, `node tests/claude_md.test.cjs` and `python3 -m py_compile fetch_product.py`.
- **Screenshots:** before and after, from the sample-data harness. It loads the real page, fills it with made-up data and opens a section chosen by `?show=`. The harness lives outside the repo, in the session scratchpad; never commit it or its screenshots.
