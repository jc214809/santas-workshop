# Product link lookup

How "Fetch details" turns a store URL into form fields.

## Flow

1. `openEditor(kind, id, recipientId, linkMode)` renders the gift/watchlist form, with a `#fetch-product` button next to the product link (`urlField`). In `linkMode` (**Add from link**), the form gets the class `link-only` and shows only the required link, **Fetch details** and **Enter details manually** (`#manual-entry`). The other fields wait in `#more-fields`, and the dialog's Save button is hidden by CSS. `showAllFields()` reveals everything and makes the link optional. When editing, the link field sits in its usual place.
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
  - **TikTok Shop (`tiktokDetails`):** `tiktok.com` is allowlisted, and any `*.tiktok.com` page is labelled "TikTok Shop" (products live on `shop.tiktok.com`). `www.tiktok.com/view/product/<id>` and `/shop/pdp/<id>` redirect there (checked 2026-11-28); app short links (`vt.tiktok.com`, `/t/`) are untested but stay on `tiktok.com`, so the redirect check allows them. The page has no JSON-LD; the product is in `<script id="__MODERN_ROUTER_DATA__">` at `loaderData[<pdp route>].page_config.components_map[]`, in the entry with `component_type: "product_info"` → `component_data.product_info`. Name is `title` (not `og:title`, which is an AI-written longer title), price is `price.min_sku_price` (the lowest variant, what TikTok displays) with `price.currency`, image is `images[0].url_list[0]`. Other components carry other products' prices, so read only that one. A TikTok page without `product_info` (a video or profile link) is an error telling the user to share the product itself. `/pdp/` and `/view/product/` URLs drop their query. **From Cloudflare, TikTok usually refuses (checked 2026-11-28):** most requests get a "Security Check" page (handled as a bot wall), and others get the page shell with `product_info.component_data` holding only `error_code: 23002102` and no product. The same URLs return full data from a home connection, so the parser is right; it just rarely gets the data.
- **Bot-check pages (`isBlockPage`):** these return HTTP 200, so a title like "Robot or human?", "Access Denied", "Just a moment…" or "Access to this page has been denied", Sam's Club's "Let us know you're not a robot", TikTok's "Security Check", or a redirect to `/blocked` or `/are-you-human`, is turned into the error "<Store> blocked the automatic lookup. Enter the details yourself." The app then offers manual entry. From Cloudflare, Walmart, Wayfair and the Akamai-protected stores (Home Depot, Lowe's, Macy's, Kohl's, Sephora, Ray-Ban) usually block.
- **Target rendered price (`renderedTargetPrice`):**
  - Runs only when static extraction found no price on a `www.target.com/p/.../-/A-<digits>` page.
  - It uses the `BROWSER` binding (`quickAction('scrape')`) on the above-the-fold price selector.
  - It accepts only a single `$x.xx` match, optionally followed by "reg $y.yy" / "$z off", and reads the sale price.
  - The result is cached in `caches.default` for 5 minutes, keyed by path + `preselect` variant.
  - Any failure returns the product unpriced and never errors.
- Errors come back as `400 {error}`, and the client shows `error` verbatim. Some also carry a `detail` object for debugging with `curl` (the app ignores it): `redirectedTo` when a redirect leaves the allowlist, and for a TikTok page without a product, its title, size and `tiktokPageSummary()` (routes, component types, `product_info` error code).

## Testing

`tests.cjs` mocks the product API in its `fetch` stub (any URL starting `https://santas-workshop-product-api.`). `tests/worker.test.cjs` runs `api/worker.js` in a `vm` sandbox with `fetch` serving `tests/fixtures/*.html`, which are trimmed copies of real store pages. Add a fixture and a case for each store-specific parser. Before deploying a parser change, also check it against a full saved page: fixtures only keep the parts the parser reads. The live Worker only changes after the deploy workflow runs.
