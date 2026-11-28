'use strict';
// Small shared helpers: DOM lookup, escaping, URL and image checks, money formatting.
const $ = id => document.getElementById(id),
  clone = x => JSON.parse(JSON.stringify(x));
const esc = x =>
  String(x ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const money = x => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(x);
function validURL(s) {
  if (!s) return '';
  try {
    const u = new URL(s);
    return ['https:', 'http:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}
// A product photo: an http(s) link, or a JPEG thumbnail cropped from a screenshot and stored inline (safe in <img>; capped to fit a Sheets cell).
const PHOTO_MAX = 40000;
function validImage(s) {
  return (
    validURL(s) ||
    (typeof s === 'string' && s.length <= PHOTO_MAX && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(s)
      ? s
      : '')
  );
}
