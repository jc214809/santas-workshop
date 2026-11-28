#!/usr/bin/env python3
"""Best-effort product metadata importer for Santa's Workshop (stdlib only).

Command line: fetch a product page and add it to a JSON backup exported from the app.
Legacy ``--serve`` mode: a localhost helper the web app used before the Cloudflare Worker.
"""
from __future__ import annotations

import argparse
import html
import ipaddress
import json
import logging
import re
import socket
import sys
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Iterator
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urljoin, urlparse, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MAX_BYTES = 5_000_000
NAME_LENGTH = 200
FETCH_TIMEOUT_SECONDS = 20
USER_AGENT = 'SantasWorkshopProductImporter/1.0 (+personal shopping list)'
HTML_TYPES = ('text/html', 'application/xhtml+xml')
STORE_NAMES = {
    'target': 'Target',
    'amazon': 'Amazon',
    'walmart': 'Walmart',
    'bestbuy': 'Best Buy',
    'lego': 'LEGO',
    'sharkninja': 'Ninja',
    'ray-ban': 'Ray-Ban',
    'kohls': 'Kohl’s',
    'costco': 'Costco',
    'ebay': 'eBay',
}

# --serve mode: 8765 is the site's local preview, so the helper listens on 8766.
HELPER_HOST = '127.0.0.1'
HELPER_PORT = 8766
HELPER_ORIGINS = {'https://jc214809.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765'}

log = logging.getLogger('fetch_product')
request_log = logging.getLogger('fetch_product.requests')


# ---------- Fetching safely ----------

def check_url(url: str) -> None:
    """Reject anything but a public http(s) address, so the helper can't reach the local network."""
    parts = urlsplit(url)
    if parts.scheme not in ('http', 'https') or not parts.hostname:
        raise ValueError('Product URL must use http:// or https://')
    if parts.username or parts.password:
        raise ValueError('URLs containing credentials are not accepted.')
    port = parts.port or (443 if parts.scheme == 'https' else 80)
    try:
        addresses = socket.getaddrinfo(parts.hostname, port)
    except OSError as exc:
        raise ValueError(f'Could not resolve store host: {exc}') from exc
    for address in addresses:
        if not ipaddress.ip_address(address[4][0]).is_global:
            raise ValueError('Refusing to fetch a private or local network address.')


class SafeRedirect(HTTPRedirectHandler):
    """Checks every redirect target the same way as the original URL."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


# ---------- Reading the page ----------

class Metadata(HTMLParser):
    """Collects <meta> values, JSON-LD blocks and the <title> text from a page."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.jsonld: list[str] = []
        self.title_parts: list[str] = []
        self._in_jsonld = False
        self._jsonld_parts: list[str] = []
        self._title_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        tag = tag.lower()
        if tag == 'meta':
            key = (attributes.get('property') or attributes.get('name') or attributes.get('itemprop') or '').lower()
            content = attributes.get('content')
            if key and content:
                self.meta.setdefault(key, content.strip())
        elif tag == 'script' and (attributes.get('type') or '').lower().split(';')[0] == 'application/ld+json':
            self._in_jsonld = True
            self._jsonld_parts = []
        elif tag == 'title':
            self._title_depth += 1

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag == 'script' and self._in_jsonld:
            self.jsonld.append(''.join(self._jsonld_parts))
            self._in_jsonld = False
        elif tag == 'title' and self._title_depth:
            self._title_depth -= 1

    def handle_data(self, data: str) -> None:
        if self._in_jsonld:
            self._jsonld_parts.append(data)
        if self._title_depth:
            self.title_parts.append(data)


def walk(value: Any) -> Iterator[dict]:
    """Every dict inside a parsed JSON value, depth first."""
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child)


def first_text(*values: Any) -> str | None:
    """The first non-blank string, unescaped, whitespace collapsed and cut to NAME_LENGTH."""
    for value in values:
        if isinstance(value, str) and value.strip():
            return re.sub(r'\s+', ' ', html.unescape(value)).strip()[:NAME_LENGTH]
    return None


def jsonld_products(parser: Metadata) -> list[dict]:
    products = []
    for raw in parser.jsonld:
        try:
            parsed = json.loads(raw)
        except (ValueError, TypeError):
            continue
        for item in walk(parsed):
            types = item.get('@type', [])
            if isinstance(types, str):
                types = [types]
            if any(kind.lower() == 'product' for kind in types):
                products.append(item)
    return products


def first_offer(product: dict) -> dict:
    offers = product.get('offers', {})
    if isinstance(offers, list):
        offers = next((offer for offer in offers if isinstance(offer, dict)), {})
    return offers if isinstance(offers, dict) else {}


def product_image(product: dict, parser: Metadata) -> str | None:
    image = product.get('image')
    if isinstance(image, list):
        image = image[0] if image else None
    if isinstance(image, dict):
        image = image.get('url') or image.get('contentUrl')
    return first_text(image, parser.meta.get('og:image'), parser.meta.get('twitter:image'))


def listed_price(offer: dict, parser: Metadata) -> float | None:
    raw_price = (
        offer.get('price')
        or offer.get('lowPrice')
        or parser.meta.get('product:price:amount')
        or parser.meta.get('price')
    )
    if raw_price is None:
        return None
    try:
        return round(float(str(raw_price).replace(',', '')), 2)
    except ValueError:
        return None


def product_fields(parser: Metadata) -> tuple[str | None, str | None, float | None, str]:
    """Name, image, price and currency from JSON-LD, falling back to meta tags and the title."""
    products = jsonld_products(parser)
    product = products[0] if products else {}
    offer = first_offer(product)
    name = first_text(
        product.get('name'),
        parser.meta.get('og:title'),
        parser.meta.get('twitter:title'),
        ''.join(parser.title_parts),
    )
    currency = first_text(offer.get('priceCurrency'), parser.meta.get('product:price:currency')) or 'USD'
    return name, product_image(product, parser), listed_price(offer, parser), currency


def store_name(host: str) -> str:
    key = host.removeprefix('www.').split('.')[0]
    return STORE_NAMES.get(key, key.replace('-', ' ').title())


def fetch(url: str) -> dict:
    """Fetch a public product page and return the app's product fields."""
    check_url(url)
    request = Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'})
    with build_opener(SafeRedirect()).open(request, timeout=FETCH_TIMEOUT_SECONDS) as response:
        final_url = response.geturl()
        check_url(final_url)
        kind = response.headers.get_content_type()
        if kind not in HTML_TYPES:
            raise ValueError(f'URL returned {kind}, not a product web page.')
        body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError('Page is larger than 5 MB.')
        encoding = response.headers.get_content_charset() or 'utf-8'
    parser = Metadata()
    parser.feed(body.decode(encoding, errors='replace'))
    name, image, price, currency = product_fields(parser)
    return {
        'url': final_url,
        'name': name,
        'store': store_name(urlsplit(final_url).hostname or ''),
        'price': price,
        'currency': currency,
        'imageUrl': urljoin(final_url, image) if image else None,
    }


# ---------- Command line: add to a backup ----------

def parse_args() -> tuple[argparse.ArgumentParser, argparse.Namespace]:
    parser = argparse.ArgumentParser(description='Read public product metadata and add it to an app JSON backup.')
    parser.add_argument('url', nargs='?', help='Product page URL (http or https)')
    parser.add_argument('--serve', action='store_true', help='Run the local helper so the web app can fetch links')
    parser.add_argument('--backup', type=Path, help='Santa’s Workshop JSON backup exported from the app')
    parser.add_argument('--output', type=Path, help='Output backup (default: <backup>-enriched.json)')
    parser.add_argument('--list', choices=('christmas', 'personal'), default='christmas', help='Where to add the product')
    parser.add_argument('--recipient', help='Recipient ID from the backup; default is unassigned')
    parser.add_argument('--name', help='Override the detected product title')
    parser.add_argument('--price', type=float, help='Override the detected price')
    return parser, parser.parse_args()


def load_backup(path: Path) -> dict:
    data = json.loads(path.read_text(encoding='utf-8'))
    if data.get('version') != 1 or not all(isinstance(data.get(key), list) for key in ('recipients', 'gifts', 'watchlist')):
        raise ValueError('Backup is not a Santa’s Workshop version 1 export.')
    return data


def new_item(found: dict, name: str, price: float | None) -> dict:
    return {
        'id': str(uuid.uuid4()),
        'name': name,
        'status': 'Searching',
        'store': found['store'],
        'paid': None,
        'target': price,
        'url': found['url'],
        'imageUrl': found['imageUrl'] or '',
        'notes': (
            f"Imported from product page. Price/currency detected: {price} {found['currency']}. "
            'Verify price and availability before buying.'
        ),
        'icon': '🎁',
    }


def add_item(data: dict, item: dict, list_name: str, recipient: str | None) -> None:
    if list_name != 'christmas':
        data['watchlist'].append(item)
        return
    item['recipientIds'] = [recipient] if recipient else []
    if recipient and not any(person.get('id') == recipient for person in data['recipients']):
        raise ValueError('Recipient ID is not in this backup.')
    data['gifts'].append(item)


def import_product(args: argparse.Namespace) -> None:
    data = load_backup(args.backup)
    found = fetch(args.url)
    name = args.name or found['name']
    if not name:
        raise ValueError('Could not find a product name. Supply --name "Product name".')
    price = args.price if args.price is not None else found['price']
    if price is not None and price < 0:
        raise ValueError('Price cannot be negative.')
    item = new_item(found, name, price)
    add_item(data, item, args.list, args.recipient)
    output = args.output or args.backup.with_name(args.backup.stem + '-enriched.json')
    output.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(json.dumps({'output': str(output), 'product': item, 'currency': found['currency']}, indent=2, ensure_ascii=False))
    if price is None:
        log.warning('No price found; left target price blank. Set one in the app or pass --price.')
    if not found['imageUrl']:
        log.warning('No product image found.')


def configure_logging() -> None:
    """Plain messages: warnings and errors on stderr, the helper's request lines on stdout."""
    errors = logging.StreamHandler(sys.stderr)
    errors.setFormatter(logging.Formatter('%(message)s'))
    log.addHandler(errors)
    log.setLevel(logging.INFO)
    log.propagate = False
    requests = logging.StreamHandler(sys.stdout)
    requests.setFormatter(logging.Formatter('[product helper] %(message)s'))
    request_log.addHandler(requests)
    request_log.setLevel(logging.INFO)
    request_log.propagate = False


def main() -> int:
    configure_logging()
    parser, args = parse_args()
    if args.serve:
        serve()
        return 0
    if not args.url or not args.backup:
        parser.error('provide a product URL and --backup, or use --serve')
    try:
        import_product(args)
    except (OSError, ValueError, HTTPError, URLError, TimeoutError) as exc:
        log.error('Import failed: %s', exc)
        return 1
    return 0


# ---------- Legacy --serve mode ----------

class Handler(BaseHTTPRequestHandler):
    """GET /fetch?url=… for the web app, with CORS for the app's origins only."""

    def send_cors_headers(self) -> None:
        origin = self.headers.get('Origin', '')
        if origin in HELPER_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')

    def send_json(self, status: int, payload: dict, ensure_ascii: bool = False) -> None:
        body = json.dumps(payload, ensure_ascii=ensure_ascii).encode()
        self.send_response(status)
        self.send_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_cors_headers()
        self.send_header('Access-Control-Allow-Methods', 'GET, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def do_GET(self) -> None:
        request = urlparse(self.path)
        if request.path != '/fetch':
            self.send_error(404)
            return
        try:
            url = parse_qs(request.query).get('url', [''])[0]
            result = fetch(url)
        except Exception as exc:  # Any failure becomes a JSON error the app can show.
            self.send_json(400, {'error': str(exc)}, ensure_ascii=True)
            return
        self.send_json(200, result)

    def log_message(self, format: str, *args: Any) -> None:
        request_log.info('%s', args[0])


def serve() -> None:
    server = ThreadingHTTPServer((HELPER_HOST, HELPER_PORT), Handler)
    print(f'Product helper ready at http://{HELPER_HOST}:{HELPER_PORT}. Keep this window open while using Add from link. Press Ctrl+C to stop.')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('Product helper stopped.')
    finally:
        server.server_close()


if __name__ == '__main__':
    raise SystemExit(main())
