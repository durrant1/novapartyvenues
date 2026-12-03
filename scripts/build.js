#!/usr/bin/env node
/*
 * NoVA Party Venues - static page generator.
 *
 * Reads public/data.js (the single source of truth) and writes:
 *   public/venues/<slug>/index.html   one page per venue
 *   public/venues/index.html          all venues, grouped by city
 *   public/cities/<slug>/index.html   one page per city with enough venues
 *   public/types/<slug>/index.html    one page per venue type with enough venues
 *   public/assets/style.css           shared styles for generated pages
 *   public/assets/slugs.js            name -> slug map used by the search page
 *   public/sitemap.xml, robots.txt, 404.html
 * and refreshes the "browse" block inside public/index.html.
 *
 * Run from the repo root:  node scripts/build.js
 * Generated folders are deleted and rebuilt each run, so never edit them by hand.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const SITE = 'https://novapartyvenues.com';
const BRAND = 'NoVA Party Venues';
const MIN_PAGE = 3;            // minimum venues before a city or type gets its own page
const CONTACT = 'hello@novapartyvenues.com'; // shown in the "claim your listing" line (forwards via Cloudflare Email Routing)
// Tally claim form; {slug} fills the hidden "listing" field.
// Leave empty to fall back to email. Example:
// 'https://docs.google.com/forms/d/e/FORM_ID/viewform?usp=pp_url&entry.123456789={slug}'
const CLAIM_FORM = 'https://tally.so/r/Ar2E8D?listing={slug}';
const TODAY = new Date().toISOString().slice(0, 10);
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
// About page: Lynn writes this in his own words. While it is empty the About page leaves the section out and the build prints a warning.
const ABOUT_WHO = '';

global.window = {};
require(path.join(PUB, 'data.js'));
const ALL = window.VENUES;

/* ---------- helpers ---------- */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugify = (s) => s.toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const money = (n) => '$' + (n % 1 ? n.toFixed(2) : n.toLocaleString('en-US'));
const typeLabel = (t) => { const p = t.split(' / '); return p.length > 1 ? p.slice(0, -1).join(', ') + ' & ' + p[p.length - 1] : p[0]; };
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…');
const groupBy = (arr, key) => arr.reduce((m, v) => ((m[v[key]] = m[v[key]] || []).push(v), m), {});
const rank = (a, b) => closedRank(a) - closedRank(b) || (b.m || 0) - (a.m || 0) || a.n.localeCompare(b.n);
const host = (w) => { try { return new URL(w).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const joinList = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);

const ALLTYPES = Array.from(new Set(ALL.map((v) => v.t))).sort();
const tIdx = (t) => ALLTYPES.indexOf(t) % 12;
const cityLine = (v) => (v.c === 'Mobile' ? 'Mobile service' : v.c === 'Unknown' ? 'Virginia' : v.c + ', VA');
// Unknowns are hidden, never printed as placeholders. One quiet line covers what is missing.
const dash = (t) => String(t).replace(/(\d)-(\d)/g, '$1–$2');
const guestVal = (v) => (v.mn != null && v.mx != null ? v.mn + '–' + v.mx : v.mx != null ? 'Up to ' + v.mx : v.mn != null ? v.mn + '+' : '');
const settingVal = (v) => (v.s === 'Both' ? 'Indoor & outdoor' : v.s || '');
const quietLine = (v) => { const g = guestVal(v), a = v.age; return !g && !a ? 'Call for ages and group size' : !g ? 'Call for group size' : !a ? 'Call for ages' : ''; };
const sizeText = (v) => (v.mn != null && v.mx != null ? v.mn + '–' + v.mx + ' guests' : v.mx != null ? 'Up to ' + v.mx + ' guests' : v.mn != null ? 'Minimum ' + v.mn + ' guests' : '');
const ageText = (v) => (v.age ? (v.age === 'All ages' ? 'All ages' : 'Ages ' + dash(v.age)) : '');
const foodText = (v) => ({ Yes: 'Food included in packages', 'Add-on': 'Food available as an add-on', No: 'Bring your own food' }[v.f] || '');
const cateringText = (v) => ({ Yes: 'Outside food allowed', 'Cake only': 'Outside cake or cupcakes only', Fee: 'Outside food allowed for a fee', No: 'No outside food' }[v.k] || '');
const puText = (v) => (v.pu ? ' ' + v.pu : v.pk ? ' \u00b7 ' + v.pk : '');
const whenText = (ck) => { const m = /^(\d{4})-(\d{2})/.exec(ck || ''); return m ? MONTHS[+m[2] - 1] + ' ' + m[1] : ''; };
// Dates are shown only when stored: ps = where the price came from, ck = when the listing was last checked.
const datesLine = (v) => [v.ps ? 'Prices from ' + v.ps : '', v.ck && whenText(v.ck) ? 'checked ' + whenText(v.ck) : ''].filter(Boolean).join(' \u00b7 ').replace(/^./, (c) => c.toUpperCase());
const recBadge = (v) => (v.m >= 3 ? '<a class="badge rec" href="/about/#recommendations">Recommended by ' + v.m + ' neighbors</a>' : '');
const titleFor = (v) => { const city = v.c === 'Mobile' ? '' : v.c === 'Unknown' ? ', VA' : ', ' + v.c + ' VA'; const base = v.n + ' Birthday Parties' + city; return [base + ' | ' + BRAND, base, v.n + ' Birthday Parties'].find((t) => t.length <= 68); };
const priceText = (v) => (v.pr != null ? 'From ' + money(v.pr) + puText(v) : '');
// Status: st = seasonal | booking | members | closed (missing = open); sd = short detail shown to parents.
const STATUS_DEFAULT = { seasonal: 'Seasonal', booking: 'Booking opens later', members: 'Members only', closed: 'Closed' };
const statusText = (v) => (v.st ? v.sd || STATUS_DEFAULT[v.st] || '' : '');
const closedRank = (v) => (v.st ? 1 : 0);
// Promotions: pm = text, pe = last day (YYYY-MM-DD). Hidden automatically once pe has passed (at build time and in the browser).
const promoText = (v) => (v.pm && (!v.pe || v.pe >= TODAY) ? v.pm : '');
const endStop = (t) => (/[.!?]$/.test(t) ? t : t + '.');

function parseAddr(a) {
  const m = a.match(/^(.*),\s*([^,]+),\s*(?:VA|Virginia)\s*(\d{5}(?:-\d{4})?)?$/);
  return m
    ? { '@type': 'PostalAddress', streetAddress: m[1], addressLocality: m[2], addressRegion: 'VA', postalCode: m[3], addressCountry: 'US' }
    : { '@type': 'PostalAddress', streetAddress: a, addressRegion: 'VA', addressCountry: 'US' };
}

/* ---------- enrich + group ---------- */
const used = new Set();
for (const v of ALL) {
  v.slug = slugify(v.n);
  if (used.has(v.slug)) throw new Error('Duplicate slug: ' + v.slug);
  used.add(v.slug);
  v.index = true;             // every published venue has a page, a sitemap entry and the same count everywhere; fl only adds the "details to confirm" notice
}
const byGrp = groupBy(ALL.filter((v) => v.grp), 'grp');
const LIVE = ALL.filter((v) => v.index);
const placed = LIVE.filter((v) => v.c !== 'Unknown' && v.c !== 'Mobile');
const byCity = groupBy(placed, 'c');
const byType = groupBy(LIVE, 't');
const bigFirst = (g) => (a, b) => g[b].length - g[a].length || a.localeCompare(b);
const cities = Object.keys(byCity).filter((c) => byCity[c].length >= MIN_PAGE).sort(bigFirst(byCity));
const types = Object.keys(byType).filter((t) => byType[t].length >= MIN_PAGE).sort(bigFirst(byType));
const cityHas = new Set(cities);
const typeHas = new Set(types);
const cityUrl = (c) => '/cities/' + slugify(c) + '/';
const typeUrl = (t) => '/types/' + slugify(t) + '/';
const venueUrl = (v) => '/venues/' + v.slug + '/';
const claimUrl = (v) => CLAIM_FORM
  ? (v ? CLAIM_FORM.replace('{slug}', v.slug) : CLAIM_FORM.replace(/[?&][^?&]*=\{slug\}/, ''))
  : 'mailto:' + CONTACT + (v ? '?subject=' + encodeURIComponent('Claim listing: ' + v.n) : '');
const claimDate = (v) => new Date(v.cl + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/* ---------- output ---------- */
for (const d of ['venues', 'cities', 'types']) fs.rmSync(path.join(PUB, d), { recursive: true, force: true });
const written = [];
function write(rel, content) {
  const f = path.join(PUB, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
  written.push(rel);
}

/* ---------- shared pieces ---------- */
const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Outfit:wght@500..800&family=Figtree:wght@400..700&display=swap">\n';
const ICONS = '<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n<link rel="icon" href="/favicon.ico" sizes="48x48">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n';
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.6l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z"/></svg>';
const favBtn = (n) => '<button type="button" class="fav" data-n="' + esc(n) + '" aria-pressed="false" aria-label="Save ' + esc(n) + ' to favorites">' + STAR + '</button>';
const LOGO = '<svg viewBox="0 0 32 40" aria-hidden="true">' + require('./logo').inner() + '</svg>';
const HEADER = '<header class="site-bar"><div class="bar-in"><a class="brand" href="/">' + LOGO + BRAND + '</a><nav aria-label="Main"><a href="/">Search venues</a><a href="/venues/">All venues</a><a href="/about/">About</a></nav></div></header>';

function footer(venue) {
  const cl = cities.map((c) => '<li><a href="' + cityUrl(c) + '">' + esc(c) + '</a></li>').join('');
  const tl = types.map((t) => '<li><a href="' + typeUrl(t) + '">' + esc(typeLabel(t)) + '</a></li>').join('');
  return '<footer class="site-foot"><div class="foot-in">\n' +
    '<div class="foot-brand wide">' + LOGO + BRAND + '</div>\n' +
    '<div><h2>Browse by city</h2><ul>' + cl + '</ul></div>\n' +
    '<div><h2>Browse by venue type</h2><ul>' + tl + '</ul></div>\n' +
    (CONTACT ? '<p class="claim wide"><strong>Own a party venue?</strong> <a href="' + esc(claimUrl(venue)) + '">Claim or update your listing</a>, free.</p>\n' : '') +
    '<p class="wide foot-links"><a href="/about/">About</a> <a href="/contact/">Contact</a> <a href="/privacy/">Privacy</a></p>\n' +
    '<p class="wide">Details come from each venue\'s own website or official parks page. "From" prices are the lowest package price we found, not a quote. Confirm availability and pricing with the venue before you book. See <a href="/about/#recommendations">how recommendations are counted</a>.</p>\n' +
    '</div></footer>';
}

function layout(o) {
  const url = SITE + o.path;
  const ld = (o.jsonld || []).map((j) => '<script type="application/ld+json">' + JSON.stringify(j).replace(/</g, '\\u003c') + '</script>').join('\n');
  return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + esc(o.title) + '</title>\n' +
    '<meta name="description" content="' + esc(o.desc) + '">\n' +
    '<link rel="canonical" href="' + url + '">\n' +
    (o.noindex ? '<meta name="robots" content="noindex, follow">\n' : '') +
    '<meta property="og:type" content="website">\n<meta property="og:site_name" content="' + BRAND + '">\n' +
    '<meta property="og:title" content="' + esc(o.title) + '">\n<meta property="og:description" content="' + esc(o.desc) + '">\n' +
    '<meta property="og:url" content="' + url + '">\n<meta property="og:image" content="' + SITE + '/og.png">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="theme-color" content="#14161f">\n' +
    ICONS + FONTS + '<link rel="stylesheet" href="/assets/style.css">\n' + ld + '\n</head>\n<body>\n' +
    HEADER + '\n' +
    '<main class="page">\n' + o.body + '\n</main>\n' + footer(o.venue) + '\n<script src="/assets/fav.js" defer></script>\n<script src="/assets/ui.js" defer></script>\n</body>\n</html>\n';
}

function crumbs(items) {
  const html = '<nav class="crumbs" aria-label="Breadcrumb">' +
    items.map((c, i) => (i < items.length - 1 ? '<a href="' + c.url + '">' + esc(c.name) + '</a>' : '<span>' + esc(c.name) + '</span>')).join(' &rsaquo; ') + '</nav>';
  const ld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: SITE + c.url })) };
  return { html, ld };
}

function itemList(list) {
  return { '@context': 'https://schema.org', '@type': 'ItemList',
    itemListElement: list.map((v, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + venueUrl(v), name: v.n })) };
}

function card(v) {
  const facts = [guestVal(v) ? guestVal(v) + ' guests' : '', v.age ? (v.age === 'All ages' ? 'All ages' : 'Ages ' + dash(v.age)) : '', settingVal(v)].filter(Boolean);
  const priceLine = '<div class="priceline">' + (v.pr != null ? '<b class="price">From ' + money(v.pr) + (puText(v) ? ' <small>' + esc(puText(v).trim()) + '</small>' : '') + '</b>' : '<b class="price muted">Call for price</b>') + facts.map((x) => '<span>' + esc(x) + '</span>').join('') + '</div>';
  return '<article class="card t' + tIdx(v.t) + '">' + favBtn(v.n) +
    '<div class="card-top"><span class="card-type"><span class="dot"></span>' + esc(typeLabel(v.t)) + '</span>' + recBadge(v) + (v.grp ? '<span class="badge multi">Multiple locations</span>' : '') + (v.st ? '<span class="badge status">' + esc(statusText(v)) + '</span>' : '') + '</div>' +
    '<div class="card-body"><h3><a href="' + venueUrl(v) + '">' + esc(v.n) + '</a></h3>' +
    '<div class="loc">' + esc(cityLine(v)) + '</div>' + priceLine +
    (quietLine(v) && (guestVal(v) || v.age) ? '<p class="quiet">' + quietLine(v) + '</p>' : '') +
    (v.pn ? '<p class="note">' + esc(v.pn) + '</p>' : '') + '</div></article>';
}
const grid = (list) => '<div class="grid">' + list.map(card).join('\n') + '</div>';

/* ---------- venue pages ---------- */
// Note for businesses with more than one location: links to sibling listings plus any other known locations.
function locBox(v) {
  if (!v.grp) return '';
  const sibs = (byGrp[v.grp] || []).filter((x) => x !== v);
  const extra = v.ol || [];
  if (!sibs.length && !extra.length) return '';
  const total = 1 + sibs.length + extra.length;
  let h = '<div class="locbox"><h2>' + esc(v.grp) + ' has multiple locations</h2><p>This listing is for the <strong>' + esc(v.c) + '</strong> location. Prices and party rules can differ by location.</p>';
  if (sibs.length) h += '<p class="lochead">Other locations on this site</p><ul>' + sibs.map((x) => '<li><a href="' + venueUrl(x) + '">' + esc(x.n) + '</a> <span>' + esc(cityLine(x)) + '</span></li>').join('') + '</ul>';
  if (extra.length) h += '<p class="lochead">Also at</p><ul>' + extra.map((x) => '<li>' + esc((/,/.test(x.c) ? x.c : x.c + ', VA') + (x.a ? ' \u2013 ' + x.a : '')) + '</li>').join('') + '</ul>';
  return h + '</div>\n';
}

function venuePage(v) {
  const peers = LIVE.filter((o) => o !== v);
  const sameCity = peers.filter((o) => o.c === v.c && v.c !== 'Unknown' && v.c !== 'Mobile').sort(rank).slice(0, 4);
  const sameType = peers.filter((o) => o.t === v.t && !sameCity.includes(o)).sort((a, b) => (b.c === v.c) - (a.c === v.c) || rank(a, b)).slice(0, 4);

  const trail = [{ name: 'Home', url: '/' }];
  if (cityHas.has(v.c)) trail.push({ name: v.c, url: cityUrl(v.c) }); else trail.push({ name: 'All venues', url: '/venues/' });
  trail.push({ name: v.n, url: venueUrl(v) });
  const bc = crumbs(trail);

  // Known facts only, in one compact row. Unknowns appear once, quietly, at the end.
  const stats = [[guestVal(v), 'Guests'], [v.age ? dash(v.age) : '', 'Ages'], [settingVal(v), 'Setting']].filter((r) => r[0]);
  const statHtml = stats.length ? '<div class="stats compact">' + stats.map((r) => '<div class="stat"><b>' + esc(r[0]) + '</b><span>' + r[1] + '</span></div>').join('') + '</div>' : '';
  const unknown = [v.pr == null ? 'price' : '', !guestVal(v) ? 'group size' : '', !v.age ? 'ages' : ''].filter(Boolean);
  const goodToKnow = unknown.length ? '<p class="quiet gtk"><strong>Good to know.</strong> This venue has not published ' + joinList(unknown) + '. Call to confirm.</p>' : '';
  const foodRows = (foodText(v) ? '<dt>Food</dt><dd>' + esc(foodText(v)) + '</dd>' : '') + (cateringText(v) ? '<dt>Outside food</dt><dd>' + esc(cateringText(v)) + '</dd>' : '');
  let where = '';
  if (v.a) where += '<dt>Address</dt><dd>' + esc(v.a) + '</dd>';
  if (v.p) where += '<dt>Phone</dt><dd><a href="tel:' + esc(v.p.replace(/[^0-9+]/g, '')) + '">' + esc(v.p) + '</a></dd>';

  const flag = v.fl ? '<p class="notice">Some details for this listing are unconfirmed. Please contact the venue directly before planning around it.</p>' : '';
  const side = '<aside class="side"><div class="side-card"><h2>Plan your party</h2>' +
    (v.w ? '<a class="btn primary block" href="' + esc(v.w) + '" target="_blank" rel="noopener nofollow">Visit venue website</a>' : '') +
    (v.p ? '<a class="btn block" href="tel:' + esc(v.p.replace(/[^0-9+]/g, '')) + '">Call ' + esc(v.p) + '</a>' : '') +
    (v.a ? '<a class="btn block" href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent(v.a) + '" target="_blank" rel="noopener">Get directions</a>' : '') +
    '<p class="small">' + (v.cl ? 'Details updated by the venue on ' + claimDate(v) + '. ' : '') + 'Confirm prices with the venue before you book.</p>' +
    '<p class="small claimline">' + (v.cl ? 'Venue owner? <a href="' + esc(claimUrl(v)) + '">Update this listing</a>' : 'Own this venue? <a href="' + esc(claimUrl(v)) + '">Claim this listing</a>, free') + '</p></div></aside>';
  const priceSec = v.pr != null || promoText(v) ?
    '<section class="vsec"><h2>Price</h2>' + (v.pr != null ? '<p class="priceline-lg"><small>From</small> <b>' + money(v.pr) + '</b>' + (puText(v) ? ' <span>' + esc(puText(v).replace(/^ \u00b7 /, '').trim()) + '</span>' : '') + '</p>' : '') +
    (promoText(v) ? '<p class="promo"><strong>Offer.</strong> ' + esc(endStop(promoText(v))) + '</p>' : '') + '</section>\n' : '';
  const sourceSec = v.w ? '<section class="vsec"><h2>Source</h2><p>Details come from <a href="' + esc(v.w) + '" target="_blank" rel="noopener nofollow">' + esc(host(v.w)) + '</a>.' + (v.ck && whenText(v.ck) ? ' Checked ' + whenText(v.ck) + '.' : '') + (v.ps ? ' Prices from ' + esc(v.ps) + '.' : '') + '</p></section>\n' : '';
  const body = bc.html + '\n<div class="vhero t' + tIdx(v.t) + '"><span class="card-type"><span class="dot"></span>' + esc(typeLabel(v.t)) + '</span>\n<div class="vhead"><h1>' + esc(v.n) + '</h1>' + favBtn(v.n) + '</div>\n' +
    '<div class="vloc"><span>' + esc(cityLine(v)) + '</span>' + recBadge(v) + (v.cl ? '<span class="badge claimed">Confirmed by venue</span>' : '') + '</div></div>\n' + flag +
    (v.st ? '<div class="statusbar ' + esc(v.st) + '"><strong>' + esc(statusText(v)) + '.</strong> ' + esc({ seasonal: 'Check the venue before planning a party.', booking: 'Contact the venue to book.', members: 'Only members can book here.', closed: 'This venue is closed.' }[v.st] || '') + '</div>\n' : '') +
    '<div class="vlayout"><div>\n' +
    (v.pn ? '<section class="vsec"><h2>What’s included</h2><p class="vlead">' + esc(endStop(v.pn)) + '</p></section>\n' : '') + statHtml + '\n' + priceSec +
    (foodRows ? '<section class="vsec"><h2>Food rules</h2><dl class="facts">' + foodRows + '</dl></section>\n' : '') + locBox(v) +
    (v.a || v.p ? '<section class="vsec"><h2>Getting there</h2><dl class="facts">' + where + '</dl>' +
      (v.a ? '<iframe class="vmap" title="Map showing ' + esc(v.n) + '" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://www.google.com/maps?q=' + encodeURIComponent(v.a) + '&amp;output=embed"></iframe>' : '') + '</section>\n' : '') +
    sourceSec + goodToKnow + '\n</div>\n' + side + '</div>\n' +
    (sameCity.length ? '<h2>More venues in ' + esc(v.c) + '</h2>\n' + grid(sameCity) + '\n' : '') +
    (sameType.length ? '<h2>Similar venues: ' + esc(typeLabel(v.t)) + '</h2>\n' + grid(sameType) + '\n' : '') +
    '<p><a href="/">Search and filter all venues</a></p>';

  const ld = [bc.ld];
  if (v.a || v.p || v.w) {
    // Confirmed fields only: each is added when the listing has it.
    const biz = { '@context': 'https://schema.org', '@type': 'EntertainmentBusiness', name: v.n, url: SITE + venueUrl(v) };
    if (v.a) biz.address = parseAddr(v.a);
    if (v.p) biz.telephone = v.p;
    if (v.w) biz.sameAs = v.w;
    if (v.pr != null && !v.pu) biz.priceRange = 'From ' + money(v.pr);
    ld.push(biz);
  }
  const bits = [v.n + ' (' + typeLabel(v.t) + ') in ' + cityLine(v) + '.'];
  if (v.pr != null) bits.push('Starting at ' + money(v.pr) + (v.pu ? ' ' + v.pu : v.pk ? ' for a ' + v.pk : '') + '.');
  if (v.mx != null) bits.push('Up to ' + v.mx + ' guests.');
  bits.push('Compare prices, ages and food policies.');
  return layout({ title: titleFor(v), desc: (() => { const b = bits.slice(); while (b.join(' ').length > 155 && b.length > 1) b.pop(); return b.join(' ').length > 155 ? clip(b.join(' '), 155) : b.join(' '); })(), path: venueUrl(v), body, jsonld: ld, venue: v });
}
for (const v of ALL) write('venues/' + v.slug + '/index.html', venuePage(v));

/* ---------- city + type pages ---------- */
function topCounts(list, key, fmt, k) {
  const m = list.reduce((a, v) => ((a[v[key]] = (a[v[key]] || 0) + 1), a), {});
  return Object.keys(m).sort((a, b) => m[b] - m[a] || a.localeCompare(b)).slice(0, k).map((x) => fmt(x) + ' (' + m[x] + ')');
}
// Intros: plain descriptions only, because nothing more is confirmed yet. Each carries a hidden REVIEW marker.
// To replace one, add the city or type name to INTRO with Lynn's own text; the marker disappears for that page.
const REVIEW = '<!-- REVIEW: plain description only. Replace with confirmed local advice (booking lead times, accessibility, reservation rules) once checked on the official page. -->';
const INTRO = {};
const TYPE_INTRO = {
  'Nature / Park / Pavilion': 'Park shelters, pavilions and nature centers you can reserve for a birthday party, with rental fees and capacity where the park publishes them.',
  'Indoor Play / Trampoline / Arcade': 'Trampoline parks, indoor playgrounds and arcades that host birthday parties, with package prices and age limits where the venue publishes them.',
  'Creative / Craft / Art': 'Art studios, craft rooms and build-your-own venues that host birthday parties, with prices, ages and group sizes where published.',
  'Community / Rental Hall': 'Halls and community rooms you can rent for a birthday party. You bring the food and decorations unless the listing says otherwise.',
  'Pool / Rec Center': 'Pools and recreation centers with birthday party rooms, listed with party prices, guest limits and ages where published.',
  'Bowling / Golf / Skating': 'Bowling alleys, mini golf courses and skating rinks that host birthday parties, with package prices and party sizes where published.',
  'Farm / Zoo / Animal': 'Farms, zoos and animal venues that host birthday parties, with prices, ages and group sizes where published.',
  'Tea / Spa': 'Tea party and spa venues for birthday parties, with prices, ages and group sizes where published.',
  'Active / Sports / Climbing / Ninja': 'Climbing gyms, gymnastics, martial arts and ninja venues that host birthday parties, with prices, ages and group sizes where published.',
  'Museum / Educational': 'Museums and science venues that host birthday parties, with prices, ages and group sizes where published.',
  'Entertainment / Mobile Party Service': 'Theaters, game venues and party services for birthday parties, including some that come to you.'
};
const pick = (opts, max) => opts.find((t) => t.length <= max) || opts[opts.length - 1];
// Hand-written descriptions for type pages (kept under 150 characters). {n} is the venue count.
const TYPE_META = {
  'Nature / Park / Pavilion': '{n} park shelters, pavilions and nature centers for kids’ birthday parties in Northern Virginia, with rental prices and capacity.',
  'Indoor Play / Trampoline / Arcade': '{n} trampoline parks, indoor play spaces and arcades for kids’ birthday parties in Northern Virginia. Compare prices, ages and party size.',
  'Creative / Craft / Art': '{n} art studios, craft and build-your-own venues for kids’ birthday parties in Northern Virginia. Compare prices, ages and group size.',
  'Community / Rental Hall': '{n} community halls and rental rooms you can book for a kids’ birthday party in Northern Virginia. Compare rental fees and capacity.',
  'Pool / Rec Center': '{n} pools and recreation centers with birthday party rooms in Northern Virginia. Compare party prices, guest limits and ages.',
  'Bowling / Golf / Skating': '{n} bowling alleys, mini golf courses and skating rinks for kids’ birthday parties in Northern Virginia. Compare prices and party size.',
  'Farm / Zoo / Animal': '{n} farms, zoos and animal venues for kids’ birthday parties in Northern Virginia. Compare prices, ages and party size.',
  'Tea / Spa': '{n} tea party and spa venues for kids’ birthday parties in Northern Virginia. Compare prices, ages and group size.',
  'Active / Sports / Climbing / Ninja': '{n} climbing gyms, gymnastics, martial arts and ninja venues for kids’ birthday parties in Northern Virginia. Compare prices and ages.',
  'Museum / Educational': '{n} museums and science venues for kids’ birthday parties in Northern Virginia. Compare prices, ages and party size.',
  'Entertainment / Mobile Party Service': '{n} theaters, game venues and party services for kids’ birthday parties in Northern Virginia. Compare prices, ages and party size.'
};
function cityPage(c) {
  const list = byCity[c].slice().sort(rank);
  const tops2 = joinList(topCounts(list, 't', (x) => typeLabel(x).toLowerCase(), 2).map((x) => x.replace(/ \(\d+\)$/, '')));
  const intro = INTRO[c] || 'Kids’ birthday party venues in ' + c + ', Virginia, from ' + tops2 + ', with the starting price, group size, ages and food rules for each.';
  const review = INTRO[c] ? '' : REVIEW;
  const bc = crumbs([{ name: 'Home', url: '/' }, { name: c, url: cityUrl(c) }]);
  const others = cities.filter((x) => x !== c).map((x) => '<li><a href="' + cityUrl(x) + '">' + esc(x) + '</a></li>').join('');
  const body = bc.html + '\n<div class="phero"><h1>Kids’ Birthday Party Venues in ' + esc(c) + ', VA</h1>\n' + review + '<p class="lead">' + esc(intro.replace(/\s+/g, ' ').trim()) + '</p></div>\n' +
    '<p><a href="/">Use the search page to filter by price, guest count, age and food policy.</a></p>\n' +
    '<h2>Venues in ' + esc(c) + '</h2>\n' + grid(list) + '\n<h2>Other cities</h2>\n<ul class="linklist">' + others + '</ul>';
  const base = 'Kids’ Birthday Party Venues in ' + c + ', VA';
  const tops = joinList(topCounts(list, 't', (x) => typeLabel(x).toLowerCase(), 2).map((x) => x.replace(/ \(\d+\)$/, '')));
  const prices = list.filter((v) => v.pr != null && !v.pu).map((v) => v.pr);
  const range = prices.length >= 2 ? ' Prices from ' + money(Math.min(...prices)) + ' to ' + money(Math.max(...prices)) + '.' : '';
  return layout({ title: pick([base + ' | ' + BRAND, base], 68),
    desc: pick([plural(list.length, 'birthday party venue') + ' in ' + c + ', VA, including ' + tops + '.' + range + ' Compare ages and party size.', plural(list.length, 'birthday party venue') + ' in ' + c + ', VA, including ' + tops + '.' + range, plural(list.length, 'birthday party venue') + ' in ' + c + ', VA, including ' + tops + '.'], 150),
    path: cityUrl(c), body, jsonld: [bc.ld, itemList(list)] });
}
function typePage(t) {
  const list = byType[t].slice().sort(rank);
  const label = typeLabel(t);
  const intro = INTRO[t] || TYPE_INTRO[t] || label + ' venues for kids’ birthday parties in Northern Virginia, with the starting price, group size, ages and food rules for each.';
  const review = INTRO[t] ? '' : REVIEW;
  const bc = crumbs([{ name: 'Home', url: '/' }, { name: label, url: typeUrl(t) }]);
  const others = types.filter((x) => x !== t).map((x) => '<li><a href="' + typeUrl(x) + '">' + esc(typeLabel(x)) + '</a></li>').join('');
  const body = bc.html + '\n<div class="phero"><h1>' + esc(label) + ': Kids’ Birthday Party Venues in Northern Virginia</h1>\n' + review + '<p class="lead">' + esc(intro.replace(/\s+/g, ' ').trim()) + '</p></div>\n' +
    '<p><a href="/">Use the search page to filter by city, price, guest count and age.</a></p>\n' +
    '<h2>Venues</h2>\n' + grid(list) + '\n<h2>Other venue types</h2>\n<ul class="linklist">' + others + '</ul>';
  return layout({ title: pick([label + ' Birthday Party Venues in Northern Virginia', label + ' Birthday Parties in Northern Virginia', label + ' Birthday Parties'], 68),
    desc: (TYPE_META[t] || '{n} ' + label.toLowerCase() + ' venues for kids’ birthday parties in Northern Virginia.').replace('{n}', list.length),
    path: typeUrl(t), body, jsonld: [bc.ld, itemList(list)] });
}
for (const c of cities) write('cities/' + slugify(c) + '/index.html', cityPage(c));
for (const t of types) write('types/' + slugify(t) + '/index.html', typePage(t));

/* ---------- all-venues index ---------- */
(function allVenues() {
  const bc = crumbs([{ name: 'Home', url: '/' }, { name: 'All venues', url: '/venues/' }]);
  const groups = groupBy(LIVE.map((v) => Object.assign({}, v, { g: v.c === 'Unknown' ? 'Other' : v.c === 'Mobile' ? 'Mobile services' : v.c })), 'g');
  const names = Object.keys(groups).sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
  const sections = names.map((g) => '<h2>' + esc(g) + ' (' + groups[g].length + ')</h2>\n<ul class="plain">' +
    groups[g].sort((a, b) => a.n.localeCompare(b.n)).map((v) => '<li><a href="' + venueUrl(v) + '">' + esc(v.n) + '</a> <span class="meta">' + esc(typeLabel(v.t)) + (v.pr != null ? ' &middot; from ' + money(v.pr) + esc(puText(v)) : '') + '</span></li>').join('') + '</ul>').join('\n');
  const body = bc.html + '\n<div class="phero"><h1>All Kids’ Birthday Party Venues in Northern Virginia</h1>\n<p class="lead">Every venue on the site, grouped by city. <a href="/">Search and filter instead.</a></p></div>\n' + sections;
  write('venues/index.html', layout({ title: pick(['All Kids’ Birthday Party Venues in Northern Virginia | ' + BRAND, 'All Kids’ Birthday Party Venues in Northern Virginia'], 68),
    desc: 'Every kids’ birthday party venue on NoVA Party Venues, grouped by city.', path: '/venues/', body, jsonld: [bc.ld] }));
})();

/* ---------- trust pages ---------- */
function infoPage(p, title, desc, inner) {
  const bc = crumbs([{ name: 'Home', url: '/' }, { name: title, url: p }]);
  write(p.replace(/^\/|\/$/g, '') + '/index.html', layout({ title: pick([title + ' | ' + BRAND, title], 68), desc, path: p, body: bc.html + '\n<div class="phero"><h1>' + esc(title) + '</h1></div>\n<div class="prose">' + inner + '</div>', jsonld: [bc.ld] }));
}
if (!ABOUT_WHO) console.warn('WARNING About page: ABOUT_WHO is empty. Lynn needs to write the "who runs this site" paragraph in scripts/build.js.');
infoPage('/about/', 'About', 'How NoVA Party Venues gathers and checks kids’ birthday party venue details in Northern Virginia, and how recommendations are counted.',
  (ABOUT_WHO ? '<h2>Who runs this site</h2>\n<p>' + esc(ABOUT_WHO) + '</p>\n<!-- ABOUT_WHO is set in scripts/build.js -->' : '<!-- TODO(Lynn): add one short paragraph about who runs the site. Set ABOUT_WHO in scripts/build.js. -->') +
  '\n<h2>How venues are checked</h2>\n<p>Prices, ages, party sizes and food rules come from each venue’s own website or official parks page. We do not take details from other directories. When a detail is not published, the listing leaves it out instead of guessing. Venues that have a date on their page show when prices were published and when we last checked.</p>' +
  '\n<h2 id="recommendations">How recommendations are counted</h2>\n<p>“Recommended by neighbors” shows how many times a venue was suggested in a local parents’ group. The number is a count of those suggestions. It is not a rating or a review score.</p>' +
  '\n<h2>Spot a mistake?</h2>\n<p>Email <a href="mailto:' + CONTACT + '">' + CONTACT + '</a> or <a href="' + esc(claimUrl()) + '">claim your listing</a> if you run the venue.</p>');
infoPage('/contact/', 'Contact', 'Contact NoVA Party Venues to fix a listing, claim your venue or report a broken link.',
  '<p>Email <a href="mailto:' + CONTACT + '">' + CONTACT + '</a>.</p>\n<ul>\n<li><strong>Wrong price, phone or hours?</strong> Tell us which venue and what is wrong.</li>\n<li><strong>You run a venue?</strong> <a href="' + esc(claimUrl()) + '">Claim or update your listing</a>, free.</li>\n<li><strong>Broken link?</strong> <a href="mailto:' + CONTACT + '?subject=' + encodeURIComponent('Broken link on NoVA Party Venues') + '">Report it</a> with the page address.</li>\n</ul>');
infoPage('/privacy/', 'Privacy', 'What NoVA Party Venues stores on your device and which outside services load on the site.',
  '<p>NoVA Party Venues has no accounts and does not sell data. This site runs no advertising or tracking scripts of its own.</p>\n<h2>Saved venues</h2>\n<p>The star button saves venues in your browser on this device only. We never see that list. Clearing your browser data removes it.</p>\n<h2>Outside services</h2>\n<p>Pages load fonts from Google Fonts. The map loads map tiles from OpenStreetMap and its code from a content network. Those services can see your IP address when they load. The site is hosted on Cloudflare, which keeps standard server logs.</p>\n<h2>Claim forms and email</h2>\n<p>If you claim a listing through the form, the details you enter go to us through Tally and are used only to review the claim. Email sent to <a href="mailto:' + CONTACT + '">' + CONTACT + '</a> is used only to reply.</p>');

/* ---------- assets, sitemap, robots, 404 ---------- */
write('assets/ui.js', fs.readFileSync(path.join(__dirname, 'ui.js'), 'utf8'));
write('assets/fav.js', fs.readFileSync(path.join(__dirname, 'fav.js'), 'utf8'));
write('assets/style.css', fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8'));

const slugMap = {};
for (const v of LIVE) slugMap[v.n] = v.slug;
// Listing ID -> website domain, read by the claims sheet (IMPORTDATA) to check claimant email domains.

write('assets/venue-domains.csv', 'listing,venue,domain\n' + ALL.map((v) => [v.slug, v.n, host(v.w || '')].map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\n') + '\n');
// Website-link check: a venue's Website must be the venue's own site, not a directory, magazine, map, staff page or staging host.
const BAD_HOST = /(^|\.)(macaronikid|mommypoppins|mapquest|yelp|facebook|instagram|tripadvisor|groupon|punchbowl|patch|active|teambuilding|enrichment|kidpass|northernvirginiamag|arlingtonmagazine|alxnow|ffxnow|dullesmoms|washingtonfamily|familydaysout|aarp|roadtrippers|wanderlog|recommended|placefull)\.(com|kids|app|org)$|salesforce\.com$|commercecloud|(^|\.)(staging|stage|dev|test|qa)\./i;
ALL.filter((v) => v.w).forEach((v) => {
  const h = host(v.w);
  if (BAD_HOST.test(h) || /:\d+\//.test(v.w) || /[?&]p=\d+$/.test(v.w)) console.warn('WARNING website link looks wrong: ' + v.n + ' -> ' + v.w);
});
write('assets/slugs.js', '// Generated by scripts/build.js. Do not edit.\nwindow.SLUGS = ' + JSON.stringify(slugMap) + ';\n');

const urls = ['/', '/venues/', '/about/', '/contact/', '/privacy/'].concat(cities.map(cityUrl), types.map(typeUrl), LIVE.map(venueUrl));
write('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  urls.map((u) => '  <url><loc>' + SITE + u + '</loc><lastmod>' + TODAY + '</lastmod></url>').join('\n') + '\n</urlset>\n');
write('robots.txt', 'User-agent: *\nAllow: /\nDisallow: /tools/\n\nSitemap: ' + SITE + '/sitemap.xml\n');
write('404.html', layout({ title: 'Page not found | ' + BRAND, desc: 'This page could not be found.', path: '/404.html', noindex: true,
  body: '<h1>Page not found</h1>\n<p class="lead">That page doesn’t exist or has moved. Search for a venue, or pick a city below.</p>\n' +
    '<form class="nf-search" action="/" method="get" role="search"><label for="nfq">Search venues</label><input type="search" id="nfq" name="q" placeholder="Venue name or activity"><button class="btn primary" type="submit">Search</button></form>\n' +
    '<h2>Biggest cities</h2>\n<ul class="linklist">' + cities.slice(0, 5).map((c) => '<li><a href="' + cityUrl(c) + '">' + esc(c) + '</a></li>').join('') + '</ul>\n' +
    '<p><a href="/venues/">Browse the full list</a> or <a href="mailto:' + CONTACT + '?subject=' + encodeURIComponent('Broken link on NoVA Party Venues') + '">report a broken link</a>.</p>', jsonld: [] }));

/* ---------- refresh the browse block on the search page ---------- */
(function browse() {
  const f = path.join(PUB, 'index.html');
  const html = fs.readFileSync(f, 'utf8');
  const a = '<!-- BROWSE:START -->', b = '<!-- BROWSE:END -->';
  if (!html.includes(a) || !html.includes(b)) { console.warn('index.html has no BROWSE markers; skipped'); return; }
  const block = a + '\n' + footer() + '\n' + b;
  fs.writeFileSync(f, html.slice(0, html.indexOf(a)) + block + html.slice(html.indexOf(b) + b.length));
})();

/* ---------- internal link check ---------- */
(function linkCheck() {
  const bad = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.html') ? [path.join(d, e.name)] : []));
  const exists = (u) => { const p = path.join(PUB, decodeURIComponent(u)); return fs.existsSync(p) && (fs.statSync(p).isFile() || fs.existsSync(path.join(p, 'index.html'))); };
  for (const file of walk(PUB)) {
    const html = fs.readFileSync(file, 'utf8');
    for (const m of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
      const u = m[1].split('#')[0].split('?')[0];
      if (!u || u.startsWith('//') || /['+]/.test(u)) continue;   // protocol-relative links and links built in page scripts
      if (!exists(u)) bad.push(path.relative(PUB, file) + ' -> ' + m[1]);
    }
  }
  if (bad.length) { console.error('BROKEN INTERNAL LINKS (' + bad.length + '):\n' + bad.slice(0, 40).join('\n')); process.exit(1); }
  console.log('Internal link check: ok');
})();

console.log('Venues: ' + ALL.length + ' (' + LIVE.length + ' indexable, ' + (ALL.length - LIVE.length) + ' noindex)');
console.log('City pages: ' + cities.length + ' | Type pages: ' + types.length + ' | Sitemap URLs: ' + urls.length);
console.log('Files written: ' + written.length);
