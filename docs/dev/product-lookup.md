# Product link lookup

How "Fetch details" turns a store URL into form fields, and how "Add from a screenshot" does the same from an image.

## Flow

1. `openEditor(kind, id, recipientId, linkMode)` renders the gift/watchlist form, with a `#fetch-product` button next to the product link (`urlField`). In `linkMode` (**＋ Add gift** in the hero, or a person's **＋ Add gift**, which pre-ticks them), the form gets the class `link-only` and shows only the required link, **Fetch details** and **Enter details manually** (`#manual-entry`). The other fields wait in `#more-fields`, and the dialog's Save button is hidden by CSS. `showAllFields()` reveals everything and makes the link optional. When editing, the link field sits in its usual place.
2. `fetchProductDetails()` cleans the link with `cleanProductURL()` (below) and writes the clean link back into the field. It then calls `GET ${PRODUCT_API_URL}/fetch?url=<encoded>` with an `AbortController`. The request times out after 40 s, and a "still checking" message appears after 4.5 s.
3. While a fetch is running, `lookup` holds the controller and `#edit-form` is `inert`. The `#lookup-tracker` panel lists each field as Checking / Found / Unavailable (`lookupFields`, `showLookupFields`).
4. On success, it replaces `url` with the Worker's resolved `product.url` (if it passes `validURL`) and fills `name`, `store`, `imageUrl`, and `target` (USD only). For a non-USD price it adds a note to `notes`. Nothing is saved until the user clicks **Save changes**.
5. After a successful fetch, `askFinish(price)` shows the finish step in the panel:
   - **"Did you pay $X?"** Radios for the found USD price, another amount, or "I haven't bought it yet". For a new item nothing is pre-selected. For an existing item the choice reflects its status and paid price.
   - **"Who is it for?"** Checkboxes. Gifts only; none checked means Up for grabs.
   - **Save** (`#quick-save`) uses `finishChoices()` and saves straight to Sheets through `saveEditor(overrides)`, the same function the form's submit uses, then closes the dialog. Paying moves a `Searching` item to `Purchased`. If the name is empty or the save fails, it shows the full form instead.
   - **Review all details** copies the answers into the form and shows every field.
   - **A failed fetch** shows **Enter details manually** (`#lookup-manual`) instead. `lookupNote` keeps any Worker `note` (e.g. Amazon renewed) in the status line.
6. `isCurrent()` drops any response that arrives after the dialog closed, a different item opened, or the session ended. `resetLookup()` aborts and unhides the form.

## Add from a screenshot (`readScreenshot` in `app.js`)

For stores that block the Worker (TikTok Shop). Nothing leaves the device except the Tesseract.js downloads.

- **Layout (link mode):** a two-way switch (`.add-way` buttons with `aria-pressed`, `showWay()`) between `#way-link` (link field + **Fetch details**, styled as the primary button) and `#way-shot` (the `#screenshot-entry` drop area: click, drag a file onto it, or ⌘V anywhere in the dialog). **Enter details manually** is a `.text-button` line under both. `showAllFields()` unhides `#way-link` and CSS hides the switch, the screenshot panel and the manual line once the form isn't `.link-only`.
- **Entry points:** `#screenshot-entry` in link mode, and `#lookup-screenshot` in the tracker after a failed fetch. Both click the hidden `#screenshot-file` input, which sits outside `#edit-form` so it still works while the form is `inert`. A document `paste` listener also sends a pasted image to `readScreenshot`: only with the editor open on a gift or watchlist item, and not while a read or a finish step is showing (it does work over a failed fetch's panel). Pastes without an image file pass through untouched.
- **Loading:** `loadTesseract()` adds a `<script>` for `tesseract.js@5.1.1` from jsDelivr with an SRI hash (`TESSERACT_SRI`) only on first use. The library then pulls its worker, WASM core and `eng` data from jsDelivr. `ocrReady()` keeps one worker for the page; a failed load clears it, so the next try reloads. Bumping the version means recomputing the hash: `curl -s <url> | openssl dgst -sha384 -binary | openssl base64 -A`.
- **Parsing (`parseScreenshotText`):** price is the first `$x.xx` (commas allowed). The name is the longest line left after dropping lines with a price, a rating (`★`, `4.8 (`), a "sold" count, short button/section labels (`OCR_LABELS`), or under 60% letters. The kept lines directly below it are joined, so a wrapped title comes through whole. The result is capped at 200 characters.
- **Small text:** the image is drawn on a canvas (`imageCanvas`). If the median text-line height (`lineHeight`, from Tesseract's `blocks`) is under 24 px, it's read again at 2×, because small text loses decimal points. Phone screenshots have large text, so they're read once. Even at 2× Chrome can still read "$15.12" as "$1512", so `parseScreenshotText` treats a 3+ digit amount with no cents and no comma as cents when other amounts on the page have cents.
- **Order pages:** `total` is the amount after a "Total" label (not "Subtotal"). The first `$` amount (the item price) stays the target price, and the finish step asks "Did you pay <total>?".
- **Photo (`findPhotoBox`, `cropPhoto`):** pixels are scored in tiles. Colourful, high-contrast tiles seed a region that grows through any textured tile. The largest region that's at least 4% of the short side (min 48 px) and at most 2:1 wins, then each edge is trimmed past plain rows/columns. Text (no colour), flat buttons and small icons are skipped. The crop becomes a ≤200 px JPEG data URL. It must pass `validImage()`, which only allows `data:image/jpeg;base64` up to `PHOTO_MAX` (40,000) characters, small enough for a Sheets cell (limit 50,000) once the record is JSON. It fills `imageUrl` only when that field is empty. Checked 2026-11-28 on a real TikTok order page: the 90×90 thumbnail came out as a 4.6 KB data URL.
- **Options and ranking (`screenshotOptions`, `ranked`, `learnChoice`):** names are runs of consecutive kept lines (so a wrapped title stays whole). Prices are every distinct `$` amount, and photos every box from `findPhotoBoxes`. Each option has a short feature vector (listed above `RANK_DEFAULTS` in `app.js`) and is scored by a linear model per kind (`name`, `price`, `photo`); `parseScreenshotText` returns the top name and price. The finish step shows `#shot-choices` (name cards, price chips, photo thumbnails plus "No photo") when there is more than one option. The top pick is checked and already in the form. `applyShotChoices()` runs before **Save** and **Review all details**: it copies the picks into the form and, for any pick that wasn't the top option, takes one perceptron step (±0.5 × feature difference, weights clamped to ±10). Weights live in `localStorage` under `santas-workshop-ocr-weights-v1`; malformed saved weights fall back to the defaults. Only numbers are stored, never screenshot text.
- **Filling:** sets `name`, `target` and the photo, and sets `store` to "TikTok Shop" when it's empty and the link is blank or on `tiktok.com`. Then it calls `askFinish(total ?? price)` like a fetch. It uses the same `lookup` controller and `isCurrent()` guard, so Cancel drops a late result (Tesseract can't be interrupted; its result is ignored).
- **Logging:** `console.info('Text reader loaded', {ms})` and `console.info('Screenshot read', {ms, bytes, scaled, confidence, chars, foundName, foundPrice, foundTotal, photoChars, current})`, plus `console.info('Screenshot choice learned', {kind, picked})` and `console.warn` on load, read or storage failures. Never the recognized text, which can hold personal details.
- **Tests:** `tests.cjs` puts a `Tesseract` mock on the `vm` context (`ocrText`, `ocrGate`, `ocrLoadFails`), so the CDN script is never loaded there. One parse case is real Tesseract output from a mock TikTok page. The canvas path is tested with a fake `createImageBitmap`/`document.createElement('canvas')`, and `findPhotoBox` with synthetic pixels. Never commit a real order screenshot or its OCR text: they hold names, addresses and gift data.

## Link cleanup (`cleanProductURL` in `app.js`)

Runs on the pasted link before a fetch, on the link the Worker returns, and on every gift/watchlist save, including manual entries. Returns `''` for anything `validURL()` rejects.

1. **Unwraps affiliate redirects** (up to 3 hops) when the inner link passes `validURL()`. Linksynergy/Rakuten use `murl`, Skimlinks/CJ use `url`, VigLink uses `u`, and Impact `goto.*`/`*.sjv.io`/`*.pxf.io`/`*.7eer.net` use `u`.
2. **Store rules:**
   - Amazon becomes `/dp/<ASIN>` with no query, which drops `tag=` and `/ref=` paths.
   - Walmart/Sam's `/ip/` links drop the query.
   - TikTok `/pdp/` and `/view/product/` links drop the query (share codes, `source`, `enter_method`).
   - Target `/p/` keeps only `preselect`.
3. **Every other store:** drops `TRACKING_PARAMS` (utm, click IDs, Impact/CJ/ShareASale/Rakuten, `ref`). It drops `pid`/`siteID` only when Rakuten `ran*` parameters are also present, because some stores use `pid` as a product ID. Everything else is kept.

## Worker (`api/worker.js`)

- **CORS:** only `https://jc214809.github.io`. A local preview origin gets no CORS header, so lookups fail from `localhost` unless you add that origin.
- **`ALLOWED_HOSTS`:** HTTPS only, no userinfo, exact host or subdomain match. Anything else returns "This store URL is not supported yet." Adding a store means adding its domain here *and* a label in `extract()`'s `labels` map, if the auto-capitalized hostname isn't right.
- **Fetch:** a desktop Chrome `User-Agent` (`BROWSER_UA`) and `Accept-Language: en-US`. Sephora refuses unknown agents. Each redirect is followed manually and re-checked against the allowlist, up to 4. The response must be `text/html`, with a 4 MB limit and a 15 s timeout.
- **`extract(html, pageUrl)`:**
  - The first JSON-LD `@type: Product` wins. It reads `name`, `image`, `offers.price ?? offers.lowPrice` and `priceCurrency`.
  - If those are missing, it falls back to `og:title`/`twitter:title`/`<title>`, `og:image`, and `product:price:amount`.
  - Currency defaults to `USD`.
  - It returns `{url, name, store, price, currency, imageUrl}`, where `url` is the final URL after redirects.
- **Store-specific details (`withStoreDetails`):** runs after `extract()` and overrides its fields for stores whose pages lack JSON-LD.
  - **Amazon (`amazonDetails`):** name from `#productTitle`; price from the buy-box JSON in `.twister-plus-buying-options-price-data` (`priceAmount`), falling back to `#apex-pricetopay-accessibility-label`; image from `data-old-hires` or `"hiRes"`. If the buy-box `buyingOptionType` is `RENEWED…`/`USED…`, it adds a `note`, which the app shows in the lookup status. A captcha page has none of these, so the price stays `null`.
  - **Walmart and Sam's Club (`walmartDetails`):** the same platform. Name, price and image come from `__NEXT_DATA__` at `props.pageProps.initialData.data.product` (`priceInfo.currentPrice.price`, `imageInfo.thumbnailUrl`). Other products on the page (carousels, ads) have their own `priceInfo`, so don't search for the first one. Sam's JSON-LD lists a non-member and a member price; the page data's current price is the member price shown. `/ip/` links drop their query string, so affiliate and tracking parameters aren't saved.
  - **TikTok Shop (`tiktokDetails`):** `tiktok.com` is allowlisted, and any `*.tiktok.com` page is labelled "TikTok Shop" (products live on `shop.tiktok.com`). `www.tiktok.com/view/product/<id>` and `/shop/pdp/<id>` redirect there (checked 2026-11-28); app short links (`vt.tiktok.com`, `/t/`) are untested but stay on `tiktok.com`, so the redirect check allows them. The page has no JSON-LD; the product is in `<script id="__MODERN_ROUTER_DATA__">` at `loaderData[<pdp route>].page_config.components_map[]`, in the entry with `component_type: "product_info"` → `component_data.product_info`. Name is `title` (not `og:title`, which is an AI-written longer title), price is `price.min_sku_price` (the lowest variant, what TikTok displays) with `price.currency`, image is `images[0].url_list[0]`. Other components carry other products' prices, so read only that one. A TikTok page without `product_info` (a video or profile link) is an error telling the user to share the product itself. `/pdp/` and `/view/product/` URLs drop their query.
- **Bot-check pages (`isBlockPage`):** these return HTTP 200, so a title like "Robot or human?", "Access Denied", "Just a moment…" or "Access to this page has been denied", Sam's Club's "Let us know you're not a robot", or a redirect to `/blocked` or `/are-you-human`, is turned into the error "<Store> blocked the automatic lookup. Enter the details yourself." The app then offers manual entry. From Cloudflare, Walmart, Wayfair and the Akamai-protected stores (Home Depot, Lowe's, Macy's, Kohl's, Sephora, Ray-Ban) usually block.
- **Target rendered price (`renderedTargetPrice`):**
  - Runs only when static extraction found no price on a `www.target.com/p/.../-/A-<digits>` page.
  - It uses the `BROWSER` binding (`quickAction('scrape')`) on the above-the-fold price selector.
  - It accepts only a single `$x.xx` match, optionally followed by "reg $y.yy" / "$z off", and reads the sale price.
  - The result is cached in `caches.default` for 5 minutes, keyed by path + `preselect` variant.
  - Any failure returns the product unpriced and never errors.
- Errors come back as `400 {error}`, and the client shows `error` verbatim.

## Testing

`tests.cjs` mocks the product API in its `fetch` stub (any URL starting `https://santas-workshop-product-api.`). `tests/worker.test.cjs` runs `api/worker.js` in a `vm` sandbox with `fetch` serving `tests/fixtures/*.html`, which are trimmed copies of real store pages. Add a fixture and a case for each store-specific parser. Before deploying a parser change, also check it against a full saved page: fixtures only keep the parts the parser reads. The live Worker only changes after the deploy workflow runs.
