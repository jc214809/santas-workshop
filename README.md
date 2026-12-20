# Santa’s Workshop

A complete, buildless Christmas shopping app for GitHub Pages. Open on a phone or desktop to manage recipients, gifts, budgets, progress and a separate personal shopping watchlist.

## Included

- Responsive pine green, cranberry and gold styling with a CSS Christmas tree and gifts.
- Recipient cards, searchable lists, status filters and editable budgets.
- Gift cards show the store's own icon (its `favicon.ico`, from the product link) next to the store name.
- Add, edit, delete and reassign gifts. A gift can be for several people. Its paid price is split evenly across their budgets and counted once in the overall total. Gifts for no one yet live in **Up for grabs**. Deleting a recipient moves gifts that were only for them to Up for grabs.
- Searching, Purchased, Delivered and Wrapped statuses; all but Searching count as bought.
- Paid price and target price fields. Blank means unknown; **$0 is a real known zero price**. Spending excludes unknown amounts and shows their count; remaining budgets are provisional while paid prices are missing.
- Google sign-in is required to view the planner. Gifts, recipients, budgets, and the watchlist save directly to the connected Google Sheet.
- JSON backups can be exported or imported after sign-in.
- No build, packages, server, client secret or API key required.

## GitHub Pages deployment

1. Put `index.html`, the `css/` and `src/` folders, the icon files (`icon.svg`, `favicon-32.png`, `apple-touch-icon.png`), `.nojekyll` and this README in the repository root on `main`.
2. In GitHub, open **Settings → Pages**.
3. Select **Deploy from a branch**, choose **main**, choose **/ (root)** and Save.
4. Wait for GitHub’s Pages deployment to finish. For this repository the site is `https://jc214809.github.io/santas-workshop/`.

Assets use relative paths, so project Pages URLs work without a build. There is no routing fallback to configure. Updates on `main` redeploy through GitHub’s branch-based Pages publishing.

Local preview: run `python3 -m http.server 8765` in this folder, then open `http://localhost:8765`. Use that port: it's the localhost origin already on the shared Google OAuth client (Disney Planning uses it too, so don't run both previews at once). Any other port fails sign-in with `origin_mismatch` until you add it to the client. Product lookups still fail from localhost because the Worker only allows the GitHub Pages origin.

## Sign-in and storage

The public site shows a sign-in screen until Google authorizes access and the workbook loads. The app remembers a workbook reference for each Google account on this browser. On a new browser, leave the field blank and the app looks in your Google Drive for a spreadsheet named “Santa’s Workshop” that it created. If it finds one, it opens it. If it finds several, you choose one. If it finds none, it asks before creating a new workbook. To open a workbook someone else created and shared with you, paste its link or use their invite: the app can only find files it created for your account.

Adding, editing, deleting, or importing records writes to the connected Google Sheet before the app shows the updated list. Sign-out and session expiry clear the displayed list. Google tokens and the open list are held in memory. A JSON export contains the connected workbook’s app data and should be kept private.

**Sharing one list (e.g. with your spouse):**
1. Open **Account → Share list**, enter their Google email and press **Add editor**. They become a named Editor on the workbook, and Google emails them a link to the app. This uses the "only the specific Google Drive files you use with this app" access you allowed at sign-in. If you unticked it, Google asks again here. (Or use **Open in Google Sheets** → **Share** in Google Sheets.)
2. If the OAuth app is in Testing mode, add them as a test user (see Google Sheets setup below).
3. Optionally click **Copy invite link** to send the link yourself. On a phone it opens the share sheet; on a computer it copies the link.

Opening the invite pre-fills **Sign in with Google** with your workbook, and the app remembers it for their account after that. The invite link only says *which* workbook to open. Access still comes from Google's sharing, and they'll see every gift in the workbook.

Sending the plain website link, without an invite, gives the recipient their own sign-in and workbook. To keep gifts a surprise, leave your Google Sheet’s sharing set to Restricted and grant access only to people you want to see its contents. Google applies sharing permissions to the whole workbook, including the watchlist.

The app checks for changes made elsewhere before saving. If it detects one, it asks you to refresh and reapply your edit. Two simultaneous saves can still overlap.

To move data from an earlier version, sign in and open the workbook you previously used. Browser-only data from older versions is never loaded automatically because it has no associated Google account. If you already exported a JSON backup, you can import it into your own workbook. Import replaces that workbook’s app list after confirmation.

## Google Sheets setup — reusing Disney Planning

The app is configured with the same **public OAuth web client ID** used by Disney Planning. It is app configuration, not your Google account ID or password. The app sends it to Google during sign-in; you never need to copy or type it. No client secret or API key is used by Santa’s Workshop.

1. In that Google Cloud project, ensure **Google Sheets API** is enabled.
2. Open **Google Auth Platform → Clients** (or **APIs & Services → Credentials**) and select the Web application client used by Disney Planning.
3. Ensure Authorized JavaScript origins includes `https://jc214809.github.io`. Origins contain scheme and host, **not** `/santas-workshop/`. Both GitHub Pages apps share this origin. For local testing, `http://localhost:8765` is already there.
4. Configure the OAuth consent screen’s audience and data access. This app requests `https://www.googleapis.com/auth/spreadsheets` so it can create a workbook or edit the one you choose, plus `https://www.googleapis.com/auth/drive.file` (see step 8) so it can find its workbook and add editors. Google’s consent screen explains the access. The browser app needs no client secret.
5. If the OAuth app is in Testing mode, add each intended Google account as a test user. Google may require verification for wider public use. Reusing the Disney client also reuses its app name/branding on Google’s consent screen; create a separate client/project later if you want independent branding and consent.
6. Open the app and choose **Sign in with Google**. Paste the link to your existing workbook, or leave the field blank to reopen your remembered workbook, find it in Drive, or create a new one.
7. Make edits in the app. Use **Open in Google Sheets** to inspect the saved data and **Sync** to load edits made elsewhere.
8. For **finding your workbook at sign-in** and **Add editor**: in the same project, enable the **Google Drive API** (APIs & Services → Library), and under **Google Auth Platform → Data Access** add the `https://www.googleapis.com/auth/drive.file` scope. Until then, sign-in can’t search Drive (it offers to create a workbook or lets you paste a link), and Add editor says to use Open in Google Sheets → Share. Add editor only works for workbooks the app created; use Google's Share dialog for a sheet you made yourself in Google Sheets.

The app stores rows in `SantaWorkshop!A:B`:

| Column A | Column B |
| --- | --- |
| SantaWorkshop-v1 | random revision ID |
| recordType | json |
| recipients | one recipient as JSON |
| gifts | one gift as JSON |
| watchlist | one watchlist item as JSON |

There is one row per record. Writes use plain string values, so entered strings are not evaluated as spreadsheet formulas. You can inspect these rows in Sheets; use the app to edit them. Invalid manually edited JSON is rejected on load. Saves clear leftover app rows when records are removed. Do not put unrelated data in columns A:B of the dedicated tab.

### Google connection troubleshooting

- **origin_mismatch:** Add the exact current origin to the OAuth Web client, wait for Google’s configuration to propagate, and retry in a normal browser tab.
- **access_denied:** Check test users, consent settings, the signed-in account and workbook permissions.
- **403 / API disabled:** Enable Sheets API in the OAuth client’s project.
- **404 / not found:** Confirm the workbook ID and that the signed-in account can access it.
- **Google library unavailable:** Allow `accounts.google.com` through browser content blockers.
- **Expired authorization:** Reconnect. Local edits remain available.

## Privacy and public source

The website and source are public. The current source ships without gift data. Older public commits may still contain details that were bundled in earlier versions. Keep your workbook private in Google Sheets to restrict access to your saved list.

## Files and validation

- `index.html`: accessible structure and dialogs.
- `css/`: the responsive festive design, one stylesheet per feature (tokens and shared controls in `base.css`), loaded in order by `index.html`.
- `icon.svg`: the gift logo, used in the header and as the browser-tab icon. `favicon-32.png` and `apple-touch-icon.png` are PNG copies for older browsers and iPhone home screens.
- `src/`: the app's scripts in feature folders (`core/`, `list/`, `editor/`, `screenshot/`, `google/`, plus `main.js`), one job per file (data validation, rendering, the editor, product lookup, screenshots, Google sign-in, Sheets storage and sharing), loaded in order by `index.html`. See `CLAUDE.md` for the file map.
- `fetch_product.py`: standard-library local helper for product URL fetching and optional JSON backup imports.
- `tests.cjs`: dependency-free checks for seed data, validation, totals, safe links and rendering.

Run `find src -name '*.js' -exec node --check {} +`, `node tests.cjs`, `node tests/worker.test.cjs`, `node tests/claude_md.test.cjs`, and `python3 -m py_compile fetch_product.py` to validate the app and helper. Live Google OAuth and collaborative Sheets access require the configured Google project and real accounts; automated tests do not simulate Google’s service.

## Add a gift: link, screenshot or by hand

**＋ Add gift** (**＋ Add item** on the watchlist, or **＋ Add gift** on a person's card) opens one panel with every way to add: paste a store link and fetch its details, add from a screenshot, or **Enter details manually**. Link fetching needs the small Python helper running on the same computer because GitHub Pages cannot run Python or read most store pages directly from a browser.

1. Download this repository or the source ZIP and make sure Python 3 is installed.
2. In a terminal, go to the downloaded `santas-workshop` folder and start the helper:

```bash
python3 fetch_product.py --serve
```

Keep that terminal window open. The helper runs on your computer at `127.0.0.1`; it is not a public service.

3. Open Santa’s Workshop and click **＋ Add gift**.
4. Paste the product page URL and click **Get details**. Review the detected name, store, price, image and link, then click **Save changes**.

Existing gifts and watchlist items also have a **Get details** button next to their product link, so you can refresh details while editing. Links are cleaned when you fetch or save: affiliate and cashback redirects (Rakuten, Impact, Skimlinks, CJ) are unwrapped to the store's own link, and tracking parameters are removed. For example, a Sam's Club link from a cashback site keeps only its product path, and an Amazon link becomes `amazon.com/dp/<ASIN>`.

The helper checks product metadata published by the store. It does not sign in to stores or submit data to them. Detected listing prices are saved as target prices, never paid prices. Only USD prices fill the app’s price field automatically. Verify price and availability before buying.

Some stores block automated requests, require JavaScript, personalize prices, or publish no product metadata. In those cases, the app shows an error or leaves fields blank; use **Enter details manually** or edit the details yourself. The app hides a failed image and the gift card remains usable. The helper accepts public HTTP(S) addresses and refuses private/local network destinations. It has no external Python package dependencies.

### Add from a screenshot

TikTok Shop and some other stores block the link lookup. In **＋ Add gift**, choose **Add from a screenshot** (or **Use a screenshot instead** after a failed lookup) and pick a screenshot of the product page, or paste one into the dialog with ⌘V/Ctrl+V. On a Mac, ⌃⇧⌘4 copies a screenshot of an area straight to the clipboard. The app reads the text on your device with [Tesseract.js](https://github.com/naptha/tesseract.js); the image is never uploaded or saved. It fills the name from the product title (skipping promos, breadcrumbs and "people are viewing" lines) and the target price from the price to pay (not a struck-through, per-unit, coupon or instalment price; raised cents like $39⁹⁸ are read again), and labels the store TikTok Shop unless the pasted link is from another store. On an order page, the item price becomes the target and the app asks whether you paid the order total (with tax and shipping). It also crops the product photo out of the screenshot and stores it as a small image in your sheet. When it isn't sure, it lists the likely names, prices and photos for you to pick from, and learns from your picks in that browser. The first use downloads the text reader from jsDelivr (several MB); after that, each screenshot takes a few seconds on a phone. Recognition can misread text, so check the name before saving.

For command-line importing, export a JSON backup first, then run:

```bash
python3 fetch_product.py "https://www.example.com/product" --backup santas-workshop.json
```

It writes a new backup that can be imported into the app.

## Hosting the product URL API

GitHub Pages cannot execute Python or host a live API. The product API is a small Cloudflare Worker so the app can request details immediately. GitHub Actions can deploy that Worker, but it is not used to fetch every item: the Worker returns a response directly to the app. Dispatching a GitHub job per product would require a GitHub credential in the public app and would make each fetch wait for a queued workflow.

The Worker source and manual deployment workflow are in `api/` and `.github/workflows/deploy-product-api.yml`. To deploy it:

1. Create or use a Cloudflare account and create an API token with **Workers Scripts: Edit** and **Account Settings: Read** permissions.
2. In the GitHub repository, open **Settings → Secrets and variables → Actions** and add repository secrets named `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
3. Under **Actions → Deploy product details API → Run workflow**, deploy the Worker. The workflow checks the Worker and reports its URL in the run summary. Set `PRODUCT_API_URL` in `src/editor/lookup.js` to that URL and push the update to `main`. GitHub Pages republishes the site after that push.

The API currently allows common store domains including Target and only accepts HTTPS. It returns public product metadata, does not sign in or purchase, and does not store submitted URLs. A store may still block automated requests or omit product data. The Worker does not need an API key or secret for public product-page fetching.
