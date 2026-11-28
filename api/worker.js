const ALLOWED_ORIGIN = 'https://jc214809.github.io';
const ALLOWED_HOSTS = [
  'target.com', 'amazon.com', 'walmart.com', 'bestbuy.com', 'lego.com',
  'sharkninja.com', 'ray-ban.com', 'kohls.com', 'costco.com', 'ebay.com',
  'apple.com', 'beats.com', 'macy.com', 'bestbuy.ca', 'samsclub.com', 'tiktok.com'
];
const MAX_BYTES = 4_000_000;
// A normal desktop browser user agent: some stores (e.g. Sephora) refuse unknown agents.
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

function cors(request) {
  const origin = request.headers.get('Origin');
  const headers = new Headers({ 'Vary': 'Origin', 'Cache-Control': 'no-store' });
  if (origin === ALLOWED_ORIGIN) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  return headers;
}
function allowed(url) {
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_HOSTS.some(domain => host === domain || host.endsWith(`.${domain}`));
}
function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
function meta(html, keys) {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<meta\\b(?=[^>]*(?:property|name|itemprop)=["']${escaped}["'])[^>]*content=["']([^"']*)["'][^>]*>`, 'i');
    let m = html.match(re);
    if (!m) {
      const re2 = new RegExp(`<meta\\b(?=[^>]*(?:property|name|itemprop)=["']${escaped}["'])[^>]*>`, 'i');
      const tag = html.match(re2)?.[0];
      m = tag?.match(/content=["']([^"']*)["']/i);
    }
    if (m?.[1]) return decode(m[1].trim());
  }
  return '';
}
function walk(value, found = []) {
  if (Array.isArray(value)) value.forEach(v => walk(v, found));
  else if (value && typeof value === 'object') {
    const type = value['@type'];
    if ((Array.isArray(type) ? type : [type]).some(t => typeof t === 'string' && t.toLowerCase() === 'product')) found.push(value);
    Object.values(value).forEach(v => walk(v, found));
  }
  return found;
}
function extract(html, pageUrl) {
  const products = [];
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { products.push(...walk(JSON.parse(decode(match[1])))); } catch {}
  }
  const product = products[0] || {};
  let offers = product.offers || {};
  if (Array.isArray(offers)) offers = offers.find(x => x && typeof x === 'object') || {};
  const name = product.name || meta(html, ['og:title', 'twitter:title', 'name']) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
  let image = product.image;
  if (Array.isArray(image)) image = image[0];
  if (image && typeof image === 'object') image = image.url || image.contentUrl;
  image = image || meta(html, ['og:image', 'twitter:image']);
  let rawPrice = offers.price ?? offers.lowPrice ?? meta(html, ['product:price:amount', 'og:price:amount', 'price']);
  const currency = offers.priceCurrency || meta(html, ['product:price:currency', 'og:price:currency']) || 'USD';
  if (typeof rawPrice === 'string') rawPrice = rawPrice.replace(/,/g, '');
  const priceNum = rawPrice === undefined || rawPrice === null || rawPrice === '' ? null : Number(rawPrice);
  const finalUrl = new URL(pageUrl);
  // TikTok Shop products live on shop.tiktok.com, so label by the domain rather than "shop".
  const host = /(^|\.)tiktok\.com$/.test(finalUrl.hostname) ? 'tiktok' : finalUrl.hostname.replace(/^www\./, '').split('.')[0];
  const labels = { tiktok: 'TikTok Shop', target: 'Target', amazon: 'Amazon', walmart: 'Walmart', bestbuy: 'Best Buy', lego: 'LEGO', sharkninja: 'Ninja', 'ray-ban': 'Ray-Ban', kohls: 'Kohl’s', costco: 'Costco', samsclub: 'Sam’s Club', ebay: 'eBay', apple: 'Apple', beats: 'Beats', macys: 'Macy’s' };
  return {
    url: finalUrl.href,
    name: decode(String(name).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 200),
    store: labels[host] || host.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
    price: Number.isFinite(priceNum) && priceNum >= 0 ? Math.round(priceNum * 100) / 100 : null,
    currency: String(currency).toUpperCase(),
    imageUrl: image ? new URL(image, finalUrl).href : ''
  };
}
function htmlText(s) {
  return decode(String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}
function parseJSON(raw) {
  try { return JSON.parse(raw); } catch {}
  try { return JSON.parse(decode(raw)); } catch { return null; }
}
// Amazon publishes no JSON-LD Product, so read its own page markup.
function amazonDetails(html) {
  const details = {};
  const title = html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/i)?.[1];
  if (title && htmlText(title)) details.name = htmlText(title).slice(0, 200);
  // The buy box's offer data: the price Amazon is selling at on this page.
  const box = parseJSON(html.match(/class="[^"]*twister-plus-buying-options-price-data[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || '');
  const offer = box && typeof box === 'object' ? Object.values(box).flat().find(o => o && typeof o.priceAmount === 'number') : null;
  if (offer && Number.isFinite(offer.priceAmount) && offer.priceAmount >= 0) {
    details.price = Math.round(offer.priceAmount * 100) / 100;
    if (/RENEWED|USED/i.test(offer.buyingOptionType || '')) details.note = 'Amazon’s featured offer on this page is renewed or used, not new.';
  } else {
    const shown = html.match(/id="apex-pricetopay-accessibility-label"[^>]*>\s*\$([\d,]+\.\d{2})/i)?.[1];
    if (shown) details.price = Number(shown.replace(/,/g, ''));
  }
  if (details.price != null) details.currency = 'USD';
  const image = html.match(/data-old-hires="(https:[^"]+)"/i)?.[1] || html.match(/"hiRes":"(https:[^"]+)"/)?.[1];
  if (image) details.imageUrl = decode(image);
  return details;
}
// Walmart and Sam's Club share a platform: the product is in the Next.js page data. Other
// products on the page (carousels, ads) carry their own priceInfo, so read only this path.
function walmartDetails(html) {
  const raw = html.match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  const product = raw ? parseJSON(raw)?.props?.pageProps?.initialData?.data?.product : null;
  const details = {};
  if (!product || typeof product !== 'object') return details;
  if (typeof product.name === 'string' && product.name.trim()) details.name = htmlText(product.name).slice(0, 200);
  const current = product.priceInfo?.currentPrice;
  if (typeof current?.price === 'number' && Number.isFinite(current.price) && current.price >= 0) {
    details.price = Math.round(current.price * 100) / 100;
    details.currency = typeof current.currencyUnit === 'string' ? current.currencyUnit.toUpperCase() : 'USD';
  }
  const image = product.imageInfo?.thumbnailUrl;
  if (typeof image === 'string' && image.startsWith('https://')) details.imageUrl = image;
  return details;
}
// TikTok Shop renders the product into its router data, inside the product_info component.
// Other components (alternatives, "you may like") carry their own prices, so read only that one.
// Returns null when the page has no product (e.g. a video or profile link).
function tiktokDetails(html) {
  const raw = html.match(/<script\b[^>]*id=["']__MODERN_ROUTER_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  const pages = raw ? Object.values(parseJSON(raw)?.loaderData || {}) : [];
  const components = pages.flatMap(page => Array.isArray(page?.page_config?.components_map) ? page.page_config.components_map : []);
  const product = components.find(c => c?.component_type === 'product_info')?.component_data?.product_info;
  if (!product || typeof product !== 'object' || typeof product.title !== 'string' || !product.title.trim()) return null;
  const details = { name: htmlText(product.title).slice(0, 200) };
  // min_sku_price is the lowest variant price, the one TikTok shows as the product's price.
  const price = Number(product.price?.min_sku_price);
  if (product.price?.min_sku_price != null && product.price.min_sku_price !== '' && Number.isFinite(price) && price >= 0) {
    details.price = Math.round(price * 100) / 100;
    details.currency = typeof product.price.currency === 'string' ? product.price.currency.toUpperCase() : 'USD';
  }
  const image = product.images?.[0]?.url_list?.[0];
  if (typeof image === 'string' && image.startsWith('https://')) details.imageUrl = image;
  return details;
}
// What a TikTok page without a product holds instead (component types, error codes), for the error detail.
function tiktokPageSummary(html) {
  const raw = html.match(/<script\b[^>]*id=["']__MODERN_ROUTER_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  const data = raw ? parseJSON(raw) : null;
  if (!data || typeof data !== 'object') return {};
  const routes = Object.keys(data.loaderData || {});
  const components = Object.values(data.loaderData || {}).flatMap(page => Array.isArray(page?.page_config?.components_map) ? page.page_config.components_map : []);
  const info = components.find(c => c?.component_type === 'product_info')?.component_data;
  return { routes: routes.slice(0, 5), components: components.map(c => c?.component_type).slice(0, 20),
    productError: info ? { code: info.error_code, message: String(info.error_message || '').slice(0, 120), keys: Object.keys(info).slice(0, 12) } : null };
}
// Bot-check pages come back as HTTP 200 and would otherwise be saved as a product named
// "Robot or human?". Recognise them by title or redirect path.
const BLOCK_TITLES = /^(robot or human\??|access denied|just a moment\.*|access to this page has been denied\.?|robot check|attention required!?.*|let us know you(?:'|’)re not a robot|security check)$/i;
function isBlockPage(html, pageUrl) {
  const title = htmlText(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
  return BLOCK_TITLES.test(title.replace(/\s*[|\-–]\s*[^|\-–]*$/, '').trim()) || BLOCK_TITLES.test(title) || /^\/(blocked|are-you-human)\b/.test(new URL(pageUrl).pathname);
}
function withStoreDetails(product, html) {
  if (product.store === 'Amazon') return { ...product, ...amazonDetails(html) };
  if (product.store === 'Walmart' || product.store === 'Sam’s Club') {
    // Product pages are identified by their path; drop affiliate and tracking parameters.
    const url = new URL(product.url);
    if (url.pathname.startsWith('/ip/')) url.search = '';
    return { ...product, ...walmartDetails(html), url: url.href };
  }
  if (product.store === 'TikTok Shop') {
    const details = tiktokDetails(html);
    if (!details) {
      const page = new URL(product.url);
      throw Object.assign(new Error('That TikTok link isn’t a TikTok Shop product. Open the product in TikTok Shop and use Share → Copy link.'),
        { detail: { page: `${page.host}${page.pathname}`, title: htmlText(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').slice(0, 120), hasRouterData: html.includes('__MODERN_ROUTER_DATA__'), bytes: html.length, ...tiktokPageSummary(html) } });
    }
    // The product ID is in the path; the query is share and tracking data.
    const url = new URL(product.url);
    if (/\/pdp\/|\/view\/product\//.test(url.pathname)) url.search = '';
    return { ...product, price: null, ...details, url: url.href };
  }
  return product;
}
async function fetchProduct(input) {
  let url = new URL(input);
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (!allowed(url)) throw Object.assign(new Error('This store URL is not supported yet.'), redirects ? { detail: { redirectedTo: `${url.protocol}//${url.host}${url.pathname}` } } : {});
    const response = await fetch(url.href, {
      redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': BROWSER_UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' }
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('Location');
      if (!location || redirects === 4) throw new Error('The store redirected too many times.');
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
    if (isBlockPage(html, pageUrl)) throw new Error(`${product.store} blocked the automatic lookup. Enter the details yourself.`);
    return withStoreDetails(product, html);
  }
  throw new Error('Could not reach the product page.');
}
const TARGET_PRICE_SELECTOR = '#above-the-fold-information [data-test="module-product-detail-price-v2"] [data-test="price-cdui"]';

async function renderedTargetPrice(product, browser) {
  if (!browser || product.price !== null || product.store !== 'Target') return product;
  const url = new URL(product.url);
  if (url.hostname !== 'www.target.com' || !/^\/p\/(?:[^/]+\/)?-\/A-\d+$/.test(url.pathname)) return product;
  // Preserve the selected variant and discard unrelated query parameters.
  const variant = url.searchParams.get('preselect');
  url.search = '';
  url.hash = '';
  if (/^\d+$/.test(variant || '')) url.searchParams.set('preselect', variant);
  const cacheKey = new Request('https://www.target.com' + url.pathname + url.search);
  try {
    const cached = await caches.default.match(cacheKey);
    if (cached) return { ...product, price: (await cached.json()).price, currency: 'USD' };
    const response = await browser.quickAction('scrape', {
      url: url.href,
      elements: [{ selector: TARGET_PRICE_SELECTOR }],
      gotoOptions: { waitUntil: 'domcontentloaded', timeout: 10000 },
      waitForSelector: { selector: TARGET_PRICE_SELECTOR + ' [data-test="text-quill-insert-0"]', timeout: 8000 }
    });
    if (!response.ok) return product;
    const { result } = await response.json();
    const prices = result?.[0]?.results ?? [];
    if (prices.length !== 1) return product;
    const amount = prices[0].text?.trim().match(/^\$([\d,]+\.\d{2})(?:\s+reg\s*\$[\d,]+\.\d{2})?(?:\s*\$[\d,.]+\s+off)?$/i);
    if (!amount) return product;
    const price = Number(amount[1].replace(/,/g, ''));
    if (!Number.isFinite(price)) return product;
    await caches.default.put(cacheKey, Response.json({ price }, { headers: { 'Cache-Control': 'public, max-age=300' } }));
    return { ...product, price, currency: 'USD' };
  } catch {
    return product;
  }
}

export default {
  async fetch(request, env) {
    const headers = cors(request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const url = new URL(request.url);
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers });
    if (url.pathname === '/health') return Response.json({ ok: true }, { headers });
    if (url.pathname !== '/fetch') return Response.json({ error: 'Not found.' }, { status: 404, headers });
    try {
      const productUrl = url.searchParams.get('url');
      if (!productUrl || productUrl.length > 2048) throw new Error('Enter a product URL under 2,048 characters.');
      const product = await fetchProduct(productUrl);
      return Response.json(await renderedTargetPrice(product, env.BROWSER), { headers });
    } catch (error) {
      // `detail` (where the lookup ended up) is for debugging; the app shows only `error`.
      return Response.json({ error: error.message || 'Product details could not be fetched.', ...(error.detail ? { detail: error.detail } : {}) }, { status: 400, headers });
    }
  }
};
