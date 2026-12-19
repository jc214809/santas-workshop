// Product details API for Santa's Workshop: GET /fetch?url=<product page> returns
// { url, name, store, price, currency, imageUrl[, note] }; GET /health returns { ok: true }.

const ALLOWED_ORIGIN = 'https://jc214809.github.io';
const ALLOWED_HOSTS = [
  'target.com',
  'amazon.com',
  'walmart.com',
  'bestbuy.com',
  'lego.com',
  'sharkninja.com',
  'ray-ban.com',
  'kohls.com',
  'costco.com',
  'ebay.com',
  'apple.com',
  'beats.com',
  'macy.com',
  'bestbuy.ca',
  'samsclub.com',
  'tiktok.com',
  'frostbuddy.com',
  // Amazon's short links (the Amazon app's Share button gives a.co/d/…). They only redirect to amazon.com, and
  // every hop is checked against this list, so they can't lead anywhere else.
  'a.co',
  'amzn.to',
  'amzn.com',
];
// Store names by the first part of the hostname (www. removed).
const STORE_LABELS = {
  tiktok: 'TikTok Shop',
  frostbuddy: 'Frost Buddy',
  target: 'Target',
  amazon: 'Amazon',
  walmart: 'Walmart',
  bestbuy: 'Best Buy',
  lego: 'LEGO',
  sharkninja: 'Ninja',
  'ray-ban': 'Ray-Ban',
  kohls: 'Kohl’s',
  costco: 'Costco',
  samsclub: 'Sam’s Club',
  ebay: 'eBay',
  apple: 'Apple',
  beats: 'Beats',
  macys: 'Macy’s',
};
const MAX_BYTES = 4_000_000;
const MAX_URL_LENGTH = 2048;
const MAX_REDIRECTS = 4;
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
const STORE_TIMEOUT_MS = 15000;
const NAME_LENGTH = 200;
// A normal desktop browser user agent: some stores (e.g. Sephora) refuse unknown agents.
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
// Stores whose edge refuses a browser user agent from a non-browser client (Frost Buddy's Edgemesh answers
// HTTP 429 "local_rate_limited") but serves a plainly named client.
const PLAIN_UA_HOSTS = ['frostbuddy.com'];
const PLAIN_UA = 'ProductLookup/1.0';
// Bot-check pages come back as HTTP 200 and would otherwise be saved as a product named
// "Robot or human?". Recognise them by title or redirect path.
const BLOCK_TITLES =
  /^(robot or human\??|access denied|just a moment\.*|access to this page has been denied\.?|robot check|attention required!?.*|let us know you(?:'|’)re not a robot)$/i;
const BLOCK_PATHS = /^\/(blocked|are-you-human)\b/;
const TARGET_PRICE_SELECTOR =
  '#above-the-fold-information [data-test="module-product-detail-price-v2"] [data-test="price-cdui"]';
const TARGET_PRODUCT_PATH = /^\/p\/(?:[^/]+\/)?-\/A-\d+$/;
// "$19.99", optionally followed by "reg $24.99" and/or "$5.00 off".
const TARGET_PRICE_TEXT = /^\$([\d,]+\.\d{2})(?:\s+reg\s*\$[\d,]+\.\d{2})?(?:\s*\$[\d,.]+\s+off)?$/i;
const TARGET_PRICE_CACHE_SECONDS = 300;

// ---------- HTTP plumbing ----------

function corsHeaders(request) {
  const origin = request.headers.get('Origin');
  const headers = new Headers({ Vary: 'Origin', 'Cache-Control': 'no-store' });
  if (origin === ALLOWED_ORIGIN) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  return headers;
}

// Exact host or a subdomain of one of the domains.
const onHost = (url, domains) => {
  const host = url.hostname.toLowerCase();
  return domains.some(domain => host === domain || host.endsWith(`.${domain}`));
};

function isAllowedStoreUrl(url) {
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  return onHost(url, ALLOWED_HOSTS);
}

// ---------- Text and number helpers ----------

// Named entities stores use, plus numeric ones (Amazon writes 15" as 15&#34;). &amp; goes last, so "&amp;#34;"
// stays the text "&#34;" rather than becoming a quote.
const fromCode = code => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '');
function decodeEntities(text) {
  return text
    .replace(/&#(\d+);/g, (_, code) => fromCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => fromCode(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

// Markup to plain text: tags become spaces, whitespace collapses, entities decode.
function htmlText(markup) {
  return decodeEntities(
    String(markup)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function productName(markup) {
  return htmlText(markup).slice(0, NAME_LENGTH);
}

function pageTitle(html) {
  return html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
}

function parseJSON(raw) {
  try {
    return JSON.parse(raw);
  } catch {}
  try {
    return JSON.parse(decodeEntities(raw));
  } catch {
    return null;
  }
}

// A usable price rounded to cents, or null for anything that isn't a finite, non-negative number.
function toCents(value) {
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
}

function upperCurrency(value) {
  return typeof value === 'string' ? value.toUpperCase() : 'USD';
}

function firstHttpsUrl(value) {
  return typeof value === 'string' && value.startsWith('https://') ? value : undefined;
}

// The content of the first <meta> whose property, name or itemprop is one of `keys`, tried in order.
function metaContent(html, keys) {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tag = new RegExp(
      `<meta\\b(?=[^>]*(?:property|name|itemprop)=["']${escaped}["'])[^>]*content=["']([^"']*)["'][^>]*>`,
      'i'
    );
    const content = html.match(tag)?.[1];
    if (content) return decodeEntities(content.trim());
  }
  return '';
}

// ---------- Generic extraction (JSON-LD and meta tags) ----------

function findProducts(value, found = []) {
  if (Array.isArray(value)) {
    value.forEach(item => findProducts(item, found));
  } else if (value && typeof value === 'object') {
    const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
    if (types.some(type => typeof type === 'string' && type.toLowerCase() === 'product')) found.push(value);
    Object.values(value).forEach(item => findProducts(item, found));
  }
  return found;
}

function jsonLdProducts(html) {
  const products = [];
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      products.push(...findProducts(JSON.parse(decodeEntities(match[1]))));
    } catch {
      // A broken JSON-LD block is skipped; other blocks and meta tags still count.
    }
  }
  return products;
}

function firstOffer(product) {
  const offers = product.offers || {};
  if (!Array.isArray(offers)) return offers;
  return offers.find(offer => offer && typeof offer === 'object') || {};
}

function productImage(product, html) {
  let image = product.image;
  if (Array.isArray(image)) image = image[0];
  if (image && typeof image === 'object') image = image.url || image.contentUrl;
  return image || metaContent(html, ['og:image', 'twitter:image']);
}

function listedPrice(offer, html) {
  let raw = offer.price ?? offer.lowPrice ?? metaContent(html, ['product:price:amount', 'og:price:amount', 'price']);
  if (typeof raw === 'string') raw = raw.replace(/,/g, '');
  return raw === undefined || raw === null || raw === '' ? null : toCents(Number(raw));
}

function storeLabel(pageUrl) {
  // TikTok Shop products live on shop.tiktok.com, so label by the domain rather than "shop".
  const key = /(^|\.)tiktok\.com$/.test(pageUrl.hostname)
    ? 'tiktok'
    : pageUrl.hostname.replace(/^www\./, '').split('.')[0];
  return STORE_LABELS[key] || key.replace(/-/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function extract(html, pageUrl) {
  const product = jsonLdProducts(html)[0] || {};
  const offer = firstOffer(product);
  const name = product.name || metaContent(html, ['og:title', 'twitter:title', 'name']) || pageTitle(html) || '';
  const image = productImage(product, html);
  const currency = offer.priceCurrency || metaContent(html, ['product:price:currency', 'og:price:currency']) || 'USD';
  const url = new URL(pageUrl);
  return {
    url: url.href,
    name: productName(name),
    store: storeLabel(url),
    price: listedPrice(offer, html),
    currency: String(currency).toUpperCase(),
    imageUrl: image ? new URL(image, url).href : '',
  };
}

// ---------- Store-specific extraction ----------

// Amazon publishes no JSON-LD Product, so read its own page markup.
function amazonDetails(html) {
  const details = {};
  const title = html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/i)?.[1];
  if (title && htmlText(title)) details.name = productName(title);
  // The buy box's offer data: the price Amazon is selling at on this page.
  const buyBox = parseJSON(
    html.match(/class="[^"]*twister-plus-buying-options-price-data[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || ''
  );
  const offer =
    buyBox && typeof buyBox === 'object'
      ? Object.values(buyBox)
          .flat()
          .find(entry => entry && typeof entry.priceAmount === 'number')
      : null;
  if (offer && toCents(offer.priceAmount) !== null) {
    details.price = toCents(offer.priceAmount);
    if (/RENEWED|USED/i.test(offer.buyingOptionType || '')) {
      details.note = 'Amazon’s featured offer on this page is renewed or used, not new.';
    }
  } else {
    const shown = html.match(/id="apex-pricetopay-accessibility-label"[^>]*>\s*\$([\d,]+\.\d{2})/i)?.[1];
    if (shown) details.price = Number(shown.replace(/,/g, ''));
  }
  if (details.price != null) details.currency = 'USD';
  const image = html.match(/data-old-hires="(https:[^"]+)"/i)?.[1] || html.match(/"hiRes":"(https:[^"]+)"/)?.[1];
  if (image) details.imageUrl = decodeEntities(image);
  return details;
}

// Walmart and Sam's Club share a platform: the product is in the Next.js page data. Other
// products on the page (carousels, ads) carry their own priceInfo, so read only this path.
function walmartDetails(html) {
  const raw = html.match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  const product = raw ? parseJSON(raw)?.props?.pageProps?.initialData?.data?.product : null;
  const details = {};
  if (!product || typeof product !== 'object') return details;
  if (typeof product.name === 'string' && product.name.trim()) details.name = productName(product.name);
  const current = product.priceInfo?.currentPrice;
  if (typeof current?.price === 'number' && toCents(current.price) !== null) {
    details.price = toCents(current.price);
    details.currency = upperCurrency(current.currencyUnit);
  }
  const image = firstHttpsUrl(product.imageInfo?.thumbnailUrl);
  if (image) details.imageUrl = image;
  return details;
}

// TikTok Shop renders the product into its router data, inside the product_info component.
// Other components (alternatives, "you may like") carry their own prices, so read only that one.
// Returns null when the page has no product (e.g. a video or profile link).
function tiktokDetails(html) {
  const raw = html.match(/<script\b[^>]*id=["']__MODERN_ROUTER_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  const pages = raw ? Object.values(parseJSON(raw)?.loaderData || {}) : [];
  const components = pages.flatMap(page =>
    Array.isArray(page?.page_config?.components_map) ? page.page_config.components_map : []
  );
  const product = components.find(component => component?.component_type === 'product_info')?.component_data
    ?.product_info;
  if (!product || typeof product !== 'object' || typeof product.title !== 'string' || !product.title.trim()) {
    return null;
  }
  const details = { name: productName(product.title) };
  // min_sku_price is the lowest variant price, the one TikTok shows as the product's price.
  const minPrice = product.price?.min_sku_price;
  const price = minPrice != null && minPrice !== '' ? toCents(Number(minPrice)) : null;
  if (price !== null) {
    details.price = price;
    details.currency = upperCurrency(product.price.currency);
  }
  const image = firstHttpsUrl(product.images?.[0]?.url_list?.[0]);
  if (image) details.imageUrl = image;
  return details;
}

function isBlockPage(html, pageUrl) {
  const title = htmlText(pageTitle(html) || '');
  // "Robot or human? | Walmart.com": test the title with and without its site suffix.
  const withoutSite = title.replace(/\s*[|\-–]\s*[^|\-–]*$/, '').trim();
  return BLOCK_TITLES.test(withoutSite) || BLOCK_TITLES.test(title) || BLOCK_PATHS.test(new URL(pageUrl).pathname);
}

// A copy of `url` without its query string when the path matches: product pages are identified
// by their path, so the query only carries affiliate, share and tracking data.
function withoutQuery(url, productPath) {
  const clean = new URL(url);
  if (productPath.test(clean.pathname)) clean.search = '';
  return clean.href;
}

function withStoreDetails(product, html) {
  if (product.store === 'Amazon') return { ...product, ...amazonDetails(html) };
  if (product.store === 'Walmart' || product.store === 'Sam’s Club') {
    return { ...product, ...walmartDetails(html), url: withoutQuery(product.url, /^\/ip\//) };
  }
  if (product.store === 'TikTok Shop') {
    const details = tiktokDetails(html);
    if (!details) {
      throw new Error(
        'That TikTok link isn’t a TikTok Shop product. Open the product in TikTok Shop and use Share → Copy link.'
      );
    }
    return { ...product, price: null, ...details, url: withoutQuery(product.url, /\/pdp\/|\/view\/product\//) };
  }
  return product;
}

// ---------- Fetching ----------

function fetchStorePage(url) {
  return fetch(url.href, {
    redirect: 'manual',
    signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
    headers: {
      'User-Agent': onHost(url, PLAIN_UA_HOSTS) ? PLAIN_UA : BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
}

// Redirects are followed by hand so every hop is checked against the store allowlist.
async function fetchProduct(input) {
  let url = new URL(input);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    if (!isAllowedStoreUrl(url)) throw new Error('This store URL is not supported yet.');
    const response = await fetchStorePage(url);
    if (REDIRECT_STATUSES.includes(response.status)) {
      const location = response.headers.get('Location');
      if (!location || redirects === MAX_REDIRECTS) throw new Error('The store redirected too many times.');
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) throw new Error(`The store returned HTTP ${response.status}.`);
    const type = response.headers.get('Content-Type') || '';
    if (!type.includes('text/html')) throw new Error('The link did not return a product web page.');
    const html = await response.text();
    if (html.length > MAX_BYTES) throw new Error('The product page is too large to process.');
    const pageUrl = response.url || url.href;
    const product = extract(html, pageUrl);
    if (isBlockPage(html, pageUrl)) {
      throw new Error(`${product.store} blocked the automatic lookup. Enter the details yourself.`);
    }
    return withStoreDetails(product, html);
  }
  throw new Error('Could not reach the product page.');
}

// ---------- Target: price from the rendered page ----------

// Target's HTML has no price (it is drawn by JavaScript), so a Target product without one is
// rendered with Browser Rendering. Keeps only the selected variant (`preselect`) in the URL.
function targetProductUrl(productUrl) {
  const url = new URL(productUrl);
  if (url.hostname !== 'www.target.com' || !TARGET_PRODUCT_PATH.test(url.pathname)) return null;
  const variant = url.searchParams.get('preselect');
  url.search = '';
  url.hash = '';
  if (/^\d+$/.test(variant || '')) url.searchParams.set('preselect', variant);
  return url;
}

async function scrapeTargetPrice(browser, url) {
  const response = await browser.quickAction('scrape', {
    url: url.href,
    elements: [{ selector: TARGET_PRICE_SELECTOR }],
    gotoOptions: { waitUntil: 'domcontentloaded', timeout: 10000 },
    waitForSelector: { selector: TARGET_PRICE_SELECTOR + ' [data-test="text-quill-insert-0"]', timeout: 8000 },
  });
  if (!response.ok) return null;
  const { result } = await response.json();
  const prices = result?.[0]?.results ?? [];
  // More than one match means the selector hit something other than the product price.
  if (prices.length !== 1) return null;
  const amount = prices[0].text?.trim().match(TARGET_PRICE_TEXT);
  if (!amount) return null;
  const price = Number(amount[1].replace(/,/g, ''));
  return Number.isFinite(price) ? price : null;
}

async function renderedTargetPrice(product, browser) {
  if (!browser || product.price !== null || product.store !== 'Target') return product;
  const url = targetProductUrl(product.url);
  if (!url) return product;
  const cacheKey = new Request('https://www.target.com' + url.pathname + url.search);
  try {
    const cached = await caches.default.match(cacheKey);
    if (cached) return { ...product, price: (await cached.json()).price, currency: 'USD' };
    const price = await scrapeTargetPrice(browser, url);
    if (price === null) return product;
    await caches.default.put(
      cacheKey,
      Response.json({ price }, { headers: { 'Cache-Control': `public, max-age=${TARGET_PRICE_CACHE_SECONDS}` } })
    );
    return { ...product, price, currency: 'USD' };
  } catch {
    // Rendering is a best effort; the page details are still useful without a price.
    return product;
  }
}

// ---------- Entry point ----------

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const url = new URL(request.url);
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers });
    if (url.pathname === '/health') return Response.json({ ok: true }, { headers });
    if (url.pathname !== '/fetch') return Response.json({ error: 'Not found.' }, { status: 404, headers });
    try {
      const productUrl = url.searchParams.get('url');
      if (!productUrl || productUrl.length > MAX_URL_LENGTH) {
        throw new Error('Enter a product URL under 2,048 characters.');
      }
      const product = await fetchProduct(productUrl);
      return Response.json(await renderedTargetPrice(product, env.BROWSER), { headers });
    } catch (error) {
      return Response.json(
        { error: error.message || 'Product details could not be fetched.' },
        { status: 400, headers }
      );
    }
  },
};
