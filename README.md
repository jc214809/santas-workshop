# Santa’s Workshop

A complete, buildless Christmas shopping app for GitHub Pages. Open on a phone or desktop to manage recipients, gifts, budgets, progress and a separate personal shopping watchlist.

## Included

- Responsive pine green, cranberry and gold styling with a CSS Christmas tree and gifts.
- Recipient cards, searchable lists, status filters and editable budgets.
- Add, edit, delete and reassign gifts. Delete a recipient to move their gifts to Unassigned ideas.
- Searching, Purchased, Wrapped and Delivered statuses; all but Searching count as bought.
- Paid price and target price fields. Blank means unknown; **$0 is a real known zero price**. Spending excludes unknown amounts and shows their count; remaining budgets are provisional while paid prices are missing.
- Automatic local browser saving; validated JSON import/export.
- Optional Google authorization and shared Google Sheets snapshots.
- No build, packages, server, client secret or API key required.

## Starter records

Mom: Beats Solo 4; Foster: LEGO Toy Story. Both purchased at Target with unknown paid prices. The exact LEGO set is unspecified.

Unassigned ideas: Thomas & Friends ($9.97), Hot Wheels ($5.99), Disney Cars ($15.99). These are historical offers from the referenced conversation, stored as editable target/reference amounts, **not current verified prices or paid amounts**.

Personal watchlist: Ray-Ban Meta Gen 2 prescription glasses (target $334.22; later personal quote $393.20) and Ninja SLUSHi Smart 88 oz (target $199.99; historical offers around $229). Notes retain the context. Watchlist spending is excluded from Christmas totals. The separate section is organizational, not an access restriction: shared saves include both lists.

## GitHub Pages deployment

1. Put `index.html`, `styles.css`, `app.js`, `.nojekyll` and this README in the repository root on `main`.
2. In GitHub, open **Settings → Pages**.
3. Select **Deploy from a branch**, choose **main**, choose **/ (root)** and Save.
4. Wait for GitHub’s Pages deployment to finish. For this repository the site is `https://jc214809.github.io/santas-workshop/`.

Assets use relative paths, so project Pages URLs work without a build. There is no routing fallback to configure. Updates on `main` redeploy through GitHub’s branch-based Pages publishing.

Local preview: run `python3 -m http.server 8748` in this folder, then open `http://localhost:8748`. Local editing works without Google. Serve through HTTP/HTTPS for stable storage and Google authorization; do not use a file URL for sign-in.

## Local storage versus shared storage

**Local mode:** Changes save automatically to `localStorage` under `santas-workshop-v1`. Each browser profile and website origin has its own copy. Clearing browser data removes it. Browser privacy mode or storage limits may prevent saving; use Export JSON as a backup. The app reports failed saves. The page is public; local data is not uploaded to GitHub. Anyone using the same unlocked browser profile can read its local copy.

**Shared Sheets mode:** A Google access token authorizes direct browser-to-Google API calls. Tokens stay in memory and expire; reconnect when prompted. Sign-in is authorization for Sheets, not a password gate for the public web page. Anyone may view the public app and starter records; only accounts with spreadsheet access can read its shared data, and only editors can save. Sharing the website link does not grant workbook access. The selected spreadsheet ID is saved locally so the app can reconnect to the same workbook. The OAuth client ID is fixed app configuration. Neither is your password.

**Load shared data** explicitly replaces the local snapshot. **Save to Sheets** explicitly publishes the full local snapshot to the workbook. No background polling, real-time merging, or automatic uploading occurs. Sign-in alone does not load or save data. Disconnect retains the local copy and does not revoke the Google account’s existing app consent. Revoke consent through Google Account settings if desired.

The app compares the shared snapshot against the last loaded/saved snapshot before writing. When it detects changes it refuses the save: export local edits, load the shared list, then reapply your changes. This check is **best effort, not a transaction or atomic lock**. Simultaneous saves can still overwrite one another between the check and write. For family use, take turns editing: load before editing, save when done. Use a database/backend if simultaneous editing becomes essential.

JSON import replaces the local list after validation and confirmation; it never automatically overwrites Sheets. Export is a complete data backup, excluding tokens and Google settings. Treat exported files as private gift information.

## Google Sheets setup — reusing Disney Planning

The app is configured with the same **public OAuth web client ID** used by Disney Planning. It is app configuration, not your Google account ID or password. The app sends it to Google during sign-in; you never need to copy or type it. No client secret or API key is used by Santa’s Workshop.

1. In that Google Cloud project, ensure **Google Sheets API** is enabled.
2. Open **Google Auth Platform → Clients** (or **APIs & Services → Credentials**) and select the Web application client used by Disney Planning.
3. Ensure Authorized JavaScript origins includes `https://jc214809.github.io`. Origins contain scheme and host, **not** `/santas-workshop/`. Both GitHub Pages apps share this origin. For local testing also add `http://localhost:8748`.
4. Configure the OAuth consent screen’s audience and data access. This app requests `https://www.googleapis.com/auth/spreadsheets` so it can create a workbook or edit the one you choose. Google’s consent screen explains the access. The browser app needs no client secret.
5. If the OAuth app is in Testing mode, add each intended Google account as a test user. Google may require verification for wider public use. Reusing the Disney client also reuses its app name/branding on Google’s consent screen; create a separate client/project later if you want independent branding and consent.
6. Create a **new private Google spreadsheet**, such as “Santa’s Workshop 2026”. Share it only with the intended collaborators as Editors. Leave link sharing Restricted. A separate workbook keeps Christmas access independent of Disney trip sharing.
7. Click **Connect Google Sheets** and sign in. The app’s OAuth client ID is already configured; there is no client ID to copy or enter. Leave the spreadsheet field blank and it creates a workbook for you.
8. Leave the optional spreadsheet field blank and the app creates a general-purpose workbook named “Santa’s Workshop” with a `SantaWorkshop` tab. Or paste an existing spreadsheet link to connect that workbook.
9. Click **Save to Sheets** to publish your local list. Use the **Open workbook** link and Google Sheets’ Share button to give collaborators access. On another device, connect to the same workbook and choose **Load shared data**.

You can use the Disney workbook instead by pasting its ID, but the Christmas tab will be visible to every person who can access that workbook. Spreadsheet permissions apply to the whole file, not separately to tabs. This app never edits Disney trip tabs.

The app stores rows in `SantaWorkshop!A:B`:

| Column A | Column B |
| --- | --- |
| SantaWorkshop-v1 | random revision ID |
| recordType | json |
| recipients | one recipient as JSON |
| gifts | one gift as JSON |
| watchlist | one watchlist item as JSON |

There is one row per record. Writes use RAW input, so entered strings are not evaluated as spreadsheet formulas. You can inspect these rows in Sheets; use the app to edit them. Invalid manually edited JSON is rejected on load. Saves clear leftover app rows when records are removed. Do not put unrelated data in columns A:B of the dedicated tab.

### Google connection troubleshooting

- **origin_mismatch:** Add the exact current origin to the OAuth Web client, wait for Google’s configuration to propagate, and retry in a normal browser tab.
- **access_denied:** Check test users, consent settings, the signed-in account and workbook permissions.
- **403 / API disabled:** Enable Sheets API in the OAuth client’s project.
- **404 / not found:** Confirm the workbook ID and that the signed-in account can access it.
- **Google library unavailable:** Allow `accounts.google.com` through browser content blockers.
- **Expired authorization:** Reconnect. Local edits remain available.

## Privacy and public source

The repository and website are public. **Starter gift records, names and historical watchlist quotes in `app.js` are visible to everyone.** For private production data, remove personal starter records before publishing and initialize from a private Sheet. Do not put credentials, tokens, service account files or client secrets in this repository. The public starter records are provided as requested; Google sign-in cannot hide public JavaScript source.

Google Fonts and Google Identity Services are external resources. Fonts fall back to local system fonts if unavailable; local editing still works without sign-in services. The app does not fetch product pricing and has no analytics.

## Files and validation

- `index.html`: accessible structure and dialogs.
- `styles.css`: responsive festive design.
- `app.js`: data validation, UI, local persistence, JSON and Sheets authorization/snapshots.
- `fetch_product.py`: standard-library product metadata importer for exported JSON backups.
- `tests.cjs`: dependency-free checks for seed data, validation, totals, safe links and rendering.

Run `node --check app.js`, `node tests.cjs`, and `python3 -m py_compile fetch_product.py` to validate the app and helper. Live Google OAuth and collaborative Sheets access require the configured Google project and real accounts; automated tests do not simulate Google’s service.

## Import product details from a URL

The optional `fetch_product.py` script uses Python’s standard library to read public product pages. It checks Schema.org Product JSON-LD, Open Graph and common price metadata for the product name, store, listed price, currency and image. It never checks out, signs in, or submits data to the store. A detected listing price is saved as a **target price**, never as a paid price. Check it against the store before buying.

1. In the app, choose **Export JSON** and save the backup.
2. Run the script with the product URL and that backup:

```bash
python3 fetch_product.py "https://www.example.com/product" --backup santas-workshop-2026-11-27.json
```

3. The script writes a new `santas-workshop-2026-11-27-enriched.json` backup. In the app, choose **Import JSON** and select that file. Import replaces the browser’s local list with the enriched backup; confirm before importing.

To assign it to someone (use the recipient ID from the JSON backup):

```bash
python3 fetch_product.py "https://www.example.com/product" --backup backup.json --recipient mom
```

To add a personal shopping item:

```bash
python3 fetch_product.py "https://www.example.com/product" --backup backup.json --list personal
```

Override a blocked or missing title/price with `--name "Product name"` and/or `--price 24.99`. The currency is detected when available; the app’s budget display is USD, so manually convert non-USD prices before importing. The product image is loaded from the store’s image URL and may be blocked by the store or its CDN. The app hides a failed image and keeps the gift card usable.

This is best effort: some stores block automated requests, require JavaScript, personalize prices, or publish no structured product data. For those pages, the script reports missing values; add them manually in the app. It validates public HTTP(S) destinations and refuses private/local network addresses. The website itself remains static; run the script on your computer, then import its output.
