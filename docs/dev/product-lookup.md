# Product link lookup

How "Fetch details" turns a store URL into form fields.

## Flow

1. `openEditor(kind, id, recipientId, linkMode)` renders the gift/watchlist form. Every gift/watchlist form has a `#fetch-product` button next to its product-link field (`urlField`). `linkMode` (from **Add from link**) makes that field required and puts it at the top; otherwise it sits in its usual place as optional, so existing items can be re-fetched while editing.
2. `fetchProductDetails()` validates the link with `validURL()`. It then calls `GET ${PRODUCT_API_URL}/fetch?url=<encoded>` with an `AbortController`. The request times out after 40 s, and a "still checking" message appears after 4.5 s.
3. While a fetch is running, `lookup` holds the controller and `#edit-form` is `inert`. The `#lookup-tracker` panel lists each field as Checking / Found / Unavailable (`lookupFields`, `showLookupFields`).
4. On success, it replaces `url` with the Worker's resolved `product.url` (if it passes `validURL`) and fills `name`, `store`, `imageUrl`, and `target` (USD only). For a non-USD price it adds a note to `notes`. Nothing is saved until the user clicks **Save changes**.
5. After a successful fetch, the panel asks what was paid (`askPaid`). A found USD price appears as a one-tap "I paid $X" button. There's also an "Another amount" field and an "I haven't bought it yet" skip. If no USD price was found, it asks "What did you pay?" with no button. `setPaid` fills `paid` and moves a `Searching` item to `Purchased`, because paid prices only count for bought items. Any Worker `note` (e.g. Amazon renewed) is kept in the status line. A failed fetch skips the question.
6. `isCurrent()` drops any response that arrives after the dialog closed, a different item opened, or the session ended. `resetLookup()` aborts and unhides the form.

## Worker (`api/worker.js`)

- **CORS:** only `https://jc214809.github.io`. A local preview origin gets no CORS header, so lookups fail from `localhost` unless you add that origin.
- **`ALLOWED_HOSTS`:** HTTPS only, no userinfo, exact host or subdomain match. Anything else returns "This store URL is not supported yet." Adding a store means adding its domain here *and* a label in `extract()`'s `labels` map, if the auto-capitalized hostname isn't right.
- **Fetch:** `User-Agent: Mozilla/5.0 (compatible; SantasWorkshop/1.0)`. Each redirect is followed manually and re-checked against the allowlist, up to 4. The response must be `text/html`, with a 4 MB limit and a 15 s timeout.
- **`extract(html, pageUrl)`:**
  - The first JSON-LD `@type: Product` wins. It reads `name`, `image`, `offers.price ?? offers.lowPrice` and `priceCurrency`.
  - If those are missing, it falls back to `og:title`/`twitter:title`/`<title>`, `og:image`, and `product:price:amount`.
  - Currency defaults to `USD`.
  - It returns `{url, name, store, price, currency, imageUrl}`, where `url` is the final URL after redirects.
- **Store-specific details (`withStoreDetails`):** runs after `extract()` and overrides its fields for stores whose pages lack JSON-LD.
  - **Amazon (`amazonDetails`):** name from `#productTitle`; price from the buy-box JSON in `.twister-plus-buying-options-price-data` (`priceAmount`), falling back to `#apex-pricetopay-accessibility-label`; image from `data-old-hires` or `"hiRes"`. If the buy-box `buyingOptionType` is `RENEWED…`/`USED…`, it adds a `note`, which the app shows in the lookup status. A captcha page has none of these, so the price stays `null`.
- **Target rendered price (`renderedTargetPrice`):**
  - Runs only when static extraction found no price on a `www.target.com/p/.../-/A-<digits>` page.
  - It uses the `BROWSER` binding (`quickAction('scrape')`) on the above-the-fold price selector.
  - It accepts only a single `$x.xx` match, optionally followed by "reg $y.yy" / "$z off", and reads the sale price.
  - The result is cached in `caches.default` for 5 minutes, keyed by path + `preselect` variant.
  - Any failure returns the product unpriced and never errors.
- Errors come back as `400 {error}`, and the client shows `error` verbatim.

## Testing

`tests.cjs` mocks the product API in its `fetch` stub (any URL starting `https://santas-workshop-product-api.`). `tests/worker.test.cjs` runs `api/worker.js` in a `vm` sandbox with `fetch` serving `tests/fixtures/*.html`, which are trimmed copies of real store pages. Add a fixture and a case for each store-specific parser. Before deploying a parser change, also check it against a full saved page: fixtures only keep the parts the parser reads. The live Worker only changes after the deploy workflow runs.
