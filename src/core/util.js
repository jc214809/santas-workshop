'use strict';
// Small shared helpers: DOM lookup, escaping, URL and image checks, money formatting.

const $ = id => document.getElementById(id);
const clone = value => JSON.parse(JSON.stringify(value));

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// Every user-supplied string rendered into HTML goes through esc().
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => HTML_ESCAPES[char]);

const money = amount => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

// Links are only ever http(s); anything else (javascript:, data:, junk) becomes ''.
function validURL(text) {
  if (!text) return '';
  try {
    const url = new URL(text);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

// A product photo: an http(s) link, or a JPEG thumbnail cropped from a screenshot and stored inline
// (safe in <img>; capped so it fits in a Sheets cell).
const PHOTO_MAX = 40000;
const INLINE_JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
function validImage(text) {
  if (validURL(text)) return validURL(text);
  return typeof text === 'string' && text.length <= PHOTO_MAX && INLINE_JPEG.test(text) ? text : '';
}
