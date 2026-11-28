#!/usr/bin/env python3
"""Best-effort product metadata importer for Santa's Workshop (stdlib only)."""
from __future__ import annotations
import argparse, html, json, re, socket, sys, uuid
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import ipaddress

MAX_BYTES = 5_000_000
USER_AGENT = 'SantasWorkshopProductImporter/1.0 (+personal shopping list)'

class SafeRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)

def check_url(url: str) -> None:
    parts = urlsplit(url)
    if parts.scheme not in ('http', 'https') or not parts.hostname:
        raise ValueError('Product URL must use http:// or https://')
    if parts.username or parts.password:
        raise ValueError('URLs containing credentials are not accepted.')
    try:
        addresses = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == 'https' else 80))
    except OSError as exc:
        raise ValueError(f'Could not resolve store host: {exc}') from exc
    for addr in addresses:
        ip = ipaddress.ip_address(addr[4][0])
        if not ip.is_global:
            raise ValueError('Refusing to fetch a private or local network address.')

class Metadata(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta, self.jsonld = {}, []
        self.in_jsonld = False
        self.jsonld_parts = []
        self.title_depth = 0
        self.title_parts = []
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag.lower() == 'meta':
            key = (a.get('property') or a.get('name') or a.get('itemprop') or '').lower()
            if key and a.get('content'): self.meta.setdefault(key, a['content'].strip())
        elif tag.lower() == 'script' and a.get('type', '').lower().split(';')[0] == 'application/ld+json':
            self.in_jsonld = True; self.jsonld_parts = []
        elif tag.lower() == 'title': self.title_depth += 1
    def handle_endtag(self, tag):
        if tag.lower() == 'script' and self.in_jsonld:
            self.jsonld.append(''.join(self.jsonld_parts)); self.in_jsonld = False
        elif tag.lower() == 'title' and self.title_depth: self.title_depth -= 1
    def handle_data(self, data):
        if self.in_jsonld: self.jsonld_parts.append(data)
        if self.title_depth: self.title_parts.append(data)

def walk(obj):
    if isinstance(obj, dict):
        yield obj
        for value in obj.values(): yield from walk(value)
    elif isinstance(obj, list):
        for value in obj: yield from walk(value)

def first_text(*values):
    for value in values:
        if isinstance(value, str) and value.strip(): return re.sub(r'\s+', ' ', html.unescape(value)).strip()[:200]

def product_fields(parser):
    products=[]
    for raw in parser.jsonld:
        try: parsed=json.loads(raw)
        except (ValueError, TypeError): continue
        for obj in walk(parsed):
            typ=obj.get('@type', [])
            if isinstance(typ,str): typ=[typ]
            if any(t.lower()=='product' for t in typ): products.append(obj)
    product=products[0] if products else {}
    offers=product.get('offers', {})
    if isinstance(offers,list): offers=next((x for x in offers if isinstance(x,dict)), {})
    if not isinstance(offers,dict): offers={}
    name=first_text(product.get('name'),parser.meta.get('og:title'),parser.meta.get('twitter:title'),''.join(parser.title_parts))
    image=product.get('image')
    if isinstance(image,list): image=image[0] if image else None
    if isinstance(image,dict): image=image.get('url') or image.get('contentUrl')
    image=first_text(image,parser.meta.get('og:image'),parser.meta.get('twitter:image'))
    raw_price=offers.get('price') or offers.get('lowPrice') or parser.meta.get('product:price:amount') or parser.meta.get('price')
    try: price=round(float(str(raw_price).replace(',','')),2) if raw_price is not None else None
    except ValueError: price=None
    currency=first_text(offers.get('priceCurrency'),parser.meta.get('product:price:currency')) or 'USD'
    return name,image,price,currency

def fetch(url):
    check_url(url)
    req=Request(url,headers={'User-Agent':USER_AGENT,'Accept':'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'})
    with build_opener(SafeRedirect()).open(req,timeout=20) as response:
        final=response.geturl(); check_url(final)
        kind=response.headers.get_content_type()
        if kind not in ('text/html','application/xhtml+xml'):
            raise ValueError(f'URL returned {kind}, not a product web page.')
        body=response.read(MAX_BYTES+1)
        if len(body)>MAX_BYTES: raise ValueError('Page is larger than 5 MB.')
        encoding=response.headers.get_content_charset() or 'utf-8'
    parser=Metadata();parser.feed(body.decode(encoding,errors='replace'))
    name,image,price,currency=product_fields(parser)
    host=urlsplit(final).hostname or ''
    store=host.removeprefix('www.').split('.')[0].replace('-',' ').title()
    stores={'target':'Target','amazon':'Amazon','walmart':'Walmart','bestbuy':'Best Buy','lego':'LEGO','sharkninja':'Ninja','ray-ban':'Ray-Ban','kohls':'Kohl’s','costco':'Costco','ebay':'eBay'}
    store=stores.get(host.removeprefix('www.').split('.')[0],store)
    return {'url':final,'name':name,'store':store,'price':price,'currency':currency,'imageUrl':urljoin(final,image) if image else None}

def main():
    ap=argparse.ArgumentParser(description='Read public product metadata and add it to an app JSON backup.')
    ap.add_argument('url',help='Product page URL (http or https)')
    ap.add_argument('--backup',required=True,type=Path,help='Santa’s Workshop JSON backup exported from the app')
    ap.add_argument('--output',type=Path,help='Output backup (default: <backup>-enriched.json)')
    ap.add_argument('--list',choices=('christmas','personal'),default='christmas',help='Where to add the product')
    ap.add_argument('--recipient',help='Recipient ID from the backup; default is unassigned')
    ap.add_argument('--name',help='Override the detected product title')
    ap.add_argument('--price',type=float,help='Override the detected price')
    args=ap.parse_args()
    try:
        data=json.loads(args.backup.read_text(encoding='utf-8'))
        if data.get('version')!=1 or not all(isinstance(data.get(k),list) for k in ('recipients','gifts','watchlist')):
            raise ValueError('Backup is not a Santa’s Workshop version 1 export.')
        found=fetch(args.url)
        name=args.name or found['name']
        if not name: raise ValueError('Could not find a product name. Supply --name "Product name".')
        price=args.price if args.price is not None else found['price']
        if price is not None and price<0: raise ValueError('Price cannot be negative.')
        item={'id':str(uuid.uuid4()),'name':name,'status':'Searching','store':found['store'],'paid':None,'target':price,'url':found['url'],'imageUrl':found['imageUrl'] or '', 'notes':f"Imported from product page. Price/currency detected: {price} {found['currency']}. Verify price and availability before buying.",'icon':'🎁'}
        if args.list=='christmas':
            item['recipientId']=args.recipient
            if args.recipient and not any(r.get('id')==args.recipient for r in data['recipients']): raise ValueError('Recipient ID is not in this backup.')
            data['gifts'].append(item)
        else: data['watchlist'].append(item)
        output=args.output or args.backup.with_name(args.backup.stem+'-enriched.json')
        output.write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
        print(json.dumps({'output':str(output),'product':item,'currency':found['currency']},indent=2,ensure_ascii=False))
        if price is None: print('No price found; left target price blank. Set one in the app or pass --price.',file=sys.stderr)
        if not found['imageUrl']: print('No product image found.',file=sys.stderr)
    except (OSError,ValueError,HTTPError,URLError,TimeoutError) as exc:
        print(f'Import failed: {exc}',file=sys.stderr);return 1
    return 0
if __name__=='__main__': raise SystemExit(main())
