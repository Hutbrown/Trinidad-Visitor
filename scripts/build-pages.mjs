// Builds plain, Google-readable pages for trinidadcoloradoguide.com
// from the app's Supabase listings. Runs on every Netlify deploy (see netlify.toml).
// The app itself (index.html) is not touched.
//
// Output (written into the site root during the build only, never committed):
//   /guide/                      hub page
//   /neighbors/                  links to other towns' guides (not linked from the app)
//   /<category>/                 one list page per category
//   /<category>/<slug>/          one page per business / place / upcoming event
//   /sitemap.xml, /robots.txt    rewritten for the new domain
//
// Sponsors get fuller pages (hours, app deal, "Featured" badge).
// Free listings get the basics the app shows. Photos can be added later.
//
// Local test:  LISTINGS_FILE=path/to/listings.json node scripts/build-pages.mjs

import fs from "node:fs";
import path from "node:path";

// Primary domain in Netlify is the bare domain; www redirects to it.
const SITE = "https://trinidadcoloradoguide.com";
const APP = "https://trinidadvisitir.netlify.app";
const SUPABASE = "https://ewhbaonztptekvmeqzky.supabase.co";
// Public (publishable) key — the same one the app ships in index.html.
const KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_AwNklRcgSSNpF8BmLe8sSQ_ZWBUHDv1";
const OUT = process.env.OUT_DIR || process.cwd();
const YEAR = new Date().getFullYear();

const CATS = [
  { key: "restaurants", slug: "restaurants", title: "Restaurants", h1: "Restaurants in Trinidad, Colorado", intro: "Where to eat in Trinidad, Colorado — cafes, diners, pizza, Mexican food, bars and more, from the free Trinidad Colorado Guide.", schema: "Restaurant" },
  { key: "shops", slug: "shops", title: "Shops", h1: "Shops in Trinidad, Colorado", intro: "Local shops in Trinidad, Colorado — boutiques, antiques, gifts, crystals, books and more along Main Street and Commercial Street.", schema: "Store" },
  { key: "eatstay", slug: "lodging", title: "Lodging", h1: "Places to Stay in Trinidad, Colorado", intro: "Hotels, inns, motels and bed and breakfasts in Trinidad, Colorado.", schema: "LodgingBusiness" },
  { key: "todo", slug: "things-to-do", title: "Things to Do", h1: "Things to Do in Trinidad, Colorado", intro: "Things to do in Trinidad, Colorado — rentals, recreation, entertainment and family fun.", schema: "LocalBusiness" },
  { key: "events", slug: "events", title: "Events", h1: "Upcoming Events in Trinidad, Colorado", intro: "What's happening in Trinidad, Colorado — concerts, festivals, classes, markets and community events.", schema: "Event" },
  { key: "trails", slug: "trails", title: "Hiking Trails", h1: "Hiking Trails near Trinidad, Colorado", intro: "Hiking and biking trails in and around Trinidad, Colorado, including Fishers Peak and Trinidad Lake State Park.", schema: "Place" },
  { key: "fishing", slug: "fishing", title: "Fishing", h1: "Fishing near Trinidad, Colorado", intro: "Fishing spots near Trinidad, Colorado — species, licenses, access and fees.", schema: "Place" },
  { key: "history", slug: "history-art-culture", title: "History, Art & Culture", h1: "History, Art & Culture in Trinidad, Colorado", intro: "Museums, historic sites, art and culture in Trinidad, Colorado.", schema: "TouristAttraction" },
  { key: "services", slug: "services", title: "Services", h1: "Visitor Services in Trinidad, Colorado", intro: "Useful services for visitors to Trinidad, Colorado — medical, auto, fuel and more.", schema: "LocalBusiness" },
];

// Other towns' visitor guides, shown on /neighbors/. Add a line to add a neighbor.
const NEIGHBORS = [
  { group: "North of Trinidad", name: "Spanish Peaks Country", url: "https://spanishpeakscountry.com/", place: "Walsenburg & La Veta, Huerfano County, Colorado", desc: "Huerfano County's visitor guide, with a newsletter you can sign up for." },
  { group: "North of Trinidad", name: "Fremont360", url: "https://fremont360.com/", place: "Cañon City & Royal Gorge, Fremont County, Colorado", desc: "Events, things to do and a free weekly magazine for Fremont County." },
  { group: "North of Trinidad", name: "EstesPark360", url: "https://estespark360.org/", place: "Estes Park & Rocky Mountain National Park, Colorado", desc: "A free guide to Estes Park and Rocky Mountain National Park, written by local residents. Look here for dining, lodging, trails, wildlife and events." },
  { group: "South over Raton Pass", name: "Explore Raton", url: "https://www.exploreraton.com/", place: "Raton, Colfax County, New Mexico", desc: "Raton's visitor guide, with places to stay and eat, outdoor activities and local events." },
];

// ---------- helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clean = (s) => { const t = String(s ?? "").trim(); return t === "0" ? "" : t; };
const slugify = (s) => clean(s).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "place";
const paras = (s) => clean(s).split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("\n");
const plain = (s, n = 155) => { const t = clean(s).replace(/\s+/g, " "); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t; };

function url(u) {
  u = clean(u);
  if (!u || !/[a-z0-9-]+\.[a-z]{2,}/i.test(u) || /\s/.test(u)) return "";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  try { return new URL(u).href; } catch { return ""; }
}
function phone(p) {
  const d = clean(p).replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (d.length !== 10) return null;
  return { tel: "+1" + d, show: `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` };
}
const mapLink = (addr, name) => "https://maps.apple.com/?q=" + encodeURIComponent(addr || name + ", Trinidad, CO");
const fmtDate = (iso) => { if (!iso) return ""; const d = new Date(iso + "T12:00:00"); return d.toLocaleDateString("en-US", { weekday: "short", month: "long", day: "numeric", year: "numeric", timeZone: "America/Denver" }); };
const todayDenver = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Denver" });

// ---------- data ----------
async function loadListings() {
  if (process.env.LISTINGS_FILE) return JSON.parse(fs.readFileSync(process.env.LISTINGS_FILE, "utf8"));
  const q = `${SUPABASE}/rest/v1/listings?select=id,category,name,sponsored,hours,address,desc,lat,lng,start_date,end_date,sort_order,data&order=sort_order.asc`;
  const res = await fetch(q, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`Supabase returned ${res.status}: ${await res.text()}`);
  return res.json();
}

// ---------- page shell ----------
const CSS = `
/* Colors come from the app palette in index.html */
:root{--blue:#1F5A96;--ink:#1C1A17;--muted:#625E57;--bg:#E3EEF7;--card:#fff;--line:#CBDEEE;--tab:#D3E4F2;--amber:#C9973A}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg);line-height:1.55}
a{color:var(--blue)}header.top{background:var(--blue);color:#fff}
header.top .in{max-width:880px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header.top a{color:#fff;text-decoration:none;font-weight:700}header.top nav a{font-weight:500;margin-left:14px;font-size:.95rem;opacity:.95}
main{max-width:880px;margin:0 auto;padding:22px 20px 40px}h1,ul.list li a,.grid a,header.top .in>a{font-family:Georgia,serif}.grid a span{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}h1{font-size:1.9rem;line-height:1.2;margin:.2em 0 .3em}
.crumbs{font-size:.88rem;color:var(--muted)}.crumbs a{color:var(--muted)}.lead{color:var(--muted);font-size:1.05rem}
.cta{display:inline-block;background:var(--blue);color:#fff;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:10px;margin:6px 8px 6px 0}
.hero{background:linear-gradient(180deg,rgba(43,74,94,0) 0%,rgba(43,74,94,.35) 40%,rgba(43,74,94,.88) 100%),url(/header-peak.jpg) center 36%/cover no-repeat #2B4A5E;color:#fff}.hero .in{max-width:880px;margin:0 auto;padding:130px 20px 20px}.hero h1{margin:0 0 .25em}.hero p{margin:0;max-width:600px;font-size:1.05rem}
.home{display:block;margin:24px 0 18px;background:var(--blue);color:#fff;text-decoration:none;border-radius:14px;padding:16px 18px;text-align:center}.home small,.home strong{display:block}.home small{font-size:.9rem}.home strong{font-size:1.1rem;margin-top:2px}
.cta.alt{background:#fff;color:var(--blue);border:1px solid var(--blue)}
ul.list{list-style:none;padding:0;margin:18px 0;display:grid;gap:10px}ul.list li{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
ul.list li a{font-weight:650;text-decoration:none;font-size:1.05rem}ul.list .sub{display:block;color:var(--muted);font-size:.92rem}
.badge{display:inline-block;background:#FFF8E8;color:#7A5200;border:1px solid var(--amber);font-size:.75rem;font-weight:700;padding:2px 8px;border-radius:99px;margin-left:6px;vertical-align:middle}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
dl.facts dt{font-weight:650}dl.facts dd{margin:0}.deal{background:#FFF8E8;border:1px dashed var(--amber);border-radius:12px;padding:12px 14px;margin:16px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px;margin:18px 0}.grid a{display:block;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;text-decoration:none;font-weight:650}
.grid a span{display:block;color:var(--muted);font-weight:400;font-size:.9rem}
footer{border-top:1px solid var(--line);color:var(--muted);font-size:.85rem}footer .in{max-width:880px;margin:0 auto;padding:18px 20px}
`;

function page({ title, desc, canon, crumbs = [], hero = "", body, jsonld }) {
  const nav = CATS.filter((c) => ["restaurants", "shops", "eatstay", "todo", "events"].includes(c.key))
    .map((c) => `<a href="/${c.slug}/">${esc(c.title)}</a>`).join("");
  const crumbHtml = crumbs.length
    ? `<div class="crumbs">${crumbs.map((c) => (c.href ? `<a href="${c.href}">${esc(c.name)}</a>` : esc(c.name))).join(" › ")}</div>` : "";
  const ld = [jsonld, crumbs.length > 1 && {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: SITE + (c.href || canon) })),
  }].filter(Boolean).map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, "\\u003c")}</script>`).join("\n");
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}${canon}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${canon}"><meta property="og:image" content="${SITE}/og-image.png">
<link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>${CSS}</style>
${ld}
</head><body>
<header class="top"><div class="in"><a href="/guide/">Trinidad Colorado Guide</a><nav>${nav}</nav></div></header>
${hero}
<main>
${crumbHtml}
${body}
</main>
<footer><div class="in">
<p>Trinidad Colorado Guide — the free visitor guide to Trinidad, Colorado. Get the app: <a href="/ios">iPhone</a> · <a href="/android">Android</a> · <a href="${APP}/?src=web">open in your browser</a>.</p>
<p>Listing details can change — please call ahead. Is this your business? <a href="mailto:doug@hutsondesignstudio.com?subject=Trinidad%20Colorado%20Guide%20listing">Update or claim your listing</a>. · <a href="/privacy.html">Privacy</a></p>
<p>© ${YEAR} Hutson Design Studio LLC. All rights reserved.</p>
</div></footer>
</body></html>
`;
}

// ---------- per-category details ----------
function subLine(cat, l) {
  const d = l.data || {};
  switch (cat.key) {
    case "restaurants": return [d.cuisine && cap(d.cuisine), d.priceLevel].filter(Boolean).join(" · ");
    case "shops": return [d.sub || d.category].filter(Boolean).join(" · ");
    case "eatstay": case "todo": case "services": case "history": return clean(d.type);
    case "trails": return [clean(d.miles) && `${clean(d.miles)} mi`, d.difficulty, d.park].filter(Boolean).join(" · ");
    case "fishing": return [d.type, d.park].filter(Boolean).join(" · ");
    case "events": return [fmtDate(l.start_date), d.location].filter(Boolean).join(" · ");
    default: return "";
  }
}
const cap = (s) => clean(s).replace(/^\w/, (c) => c.toUpperCase());

function facts(cat, l) {
  const d = l.data || {};
  const rows = [];
  const add = (k, v) => { v = clean(v); if (v) rows.push([k, esc(v)]); };
  if (cat.key === "events") {
    const s = fmtDate(l.start_date), e = fmtDate(l.end_date);
    add("When", l.end_date && l.end_date !== l.start_date ? `${s} – ${e}` : s);
    if (d.time) add("Time", d.time);
    add("Where", d.location || l.address);
    add("Admission", d.admission);
    add("Type", d.category);
  } else if (cat.key === "restaurants") {
    add("Cuisine", cap(d.cuisine)); add("Price", d.priceLevel); add("Popular", d.menu);
    add("Takeout", d.takeout); add("Reservations", d.reservations);
  } else if (cat.key === "eatstay") {
    add("Type", d.type); add("Price", d.priceLevel); add("Amenities", Array.isArray(d.amenities) ? d.amenities.join(", ") : d.amenities);
  } else if (cat.key === "trails") {
    add("Distance", clean(d.miles) && `${clean(d.miles)} miles`); add("Difficulty", d.difficulty); add("Elevation", d.elev);
    add("Park", d.park); add("Fee", d.fee); add("Getting there", d.directions);
  } else if (cat.key === "fishing") {
    add("Species", d.species); add("Type", d.type); add("Access", d.access); add("Park", d.park);
    add("License", d.license); add("Fee", d.fee); add("Regulations", d.regulation);
  } else if (cat.key === "history") {
    add("Type", d.type); add("Admission", d.admission); add("Time needed", d.duration);
  } else if (cat.key === "shops") {
    add("Type", d.sub || d.category); add("Known for", d.highlight);
  } else {
    add("Type", d.type);
  }
  if (cat.key !== "events" && l.address) rows.push(["Address", esc(l.address)]);
  if (l.sponsored && cat.key !== "events" && clean(l.hours)) rows.push(["Hours", esc(clean(l.hours).replace(/\s*[\t·]\s*/g, " · "))]);
  const p = phone(d.phone);
  if (p) rows.push(["Phone", `<a href="tel:${p.tel}">${p.show}</a>`]);
  const w = url(d.website);
  if (w) rows.push(["Website", `<a href="${esc(w)}" rel="nofollow noopener" target="_blank">${esc(w.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}</a>`]);
  if (!rows.length) return "";
  return `<dl class="facts">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

function detailJsonLd(cat, l, canon) {
  const d = l.data || {};
  const p = phone(d.phone), w = url(d.website);
  if (cat.key === "events") return eventJsonLd(l, canon, w);
  const o = { "@context": "https://schema.org", "@type": cat.schema, name: l.name, url: SITE + canon };
  if (clean(l.desc)) o.description = plain(l.desc, 400);
  if (clean(l.address)) o.address = clean(l.address);
  if (p) o.telephone = p.tel;
  if (w) o.sameAs = [w];
  if (cat.key === "restaurants" && d.cuisine) o.servesCuisine = cap(d.cuisine);
  if ((cat.key === "restaurants" || cat.key === "eatstay") && d.priceLevel) o.priceRange = d.priceLevel;
  const lat = parseFloat(l.lat), lng = parseFloat(l.lng);
  if (lat && lng) o.geo = { "@type": "GeoCoordinates", latitude: lat, longitude: lng };
  return o;
}

// ---------- event structured data (Google "Events" rich results) ----------
// Only fills a field when the listing really has the information — Google prefers
// a missing field to a made-up one.
const VENUES = [
  { match: /131 W(est)? Main/i, name: "Main Street LIVE", url: "https://mainstreetlive.org" },
  { match: /911 Robinson|Mt\.? Carmel/i, name: "Mt. Carmel Wellness & Community Center", url: "https://www.mtcarmelcenter.org" },
  { match: /150 E(ast)? Main/i, name: "A.R. Mitchell Museum of Western Art", url: "https://armitchellmuseum.com" },
  { match: /155 E(ast)? Main/i, name: "The Well", url: "https://wellhoteltrinidad.com" },
  { match: /202 N(orth)? Animas/i, name: "Trinidad Carnegie Public Library" },
  { match: /424 W(est)? Main/i, name: "Skateland", url: "https://www.socoskateland.com" },
];

function eventOrganizer(l) {
  const d = l.data || {};
  const where = [d.location, l.address, d.source].map(clean).join(" | ");
  const v = VENUES.find((x) => x.match.test(where));
  // Known venues only — a park or street address isn't necessarily who runs the event.
  return v ? { "@type": "Organization", name: v.name, ...(v.url ? { url: v.url } : {}) } : undefined;
}

function eventPerformer(l) {
  // Only when the event name itself says who leads it ("hosted by Kevin Cosmico", "with instructor Kay Evans").
  const m = l.name.match(/\b(?:[Hh]osted by|with instructor|featuring|ft\.?|with)\s+([A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,2})\s*$/);
  return m ? { "@type": "Person", name: m[1] } : undefined;
}

// Ticket link: the event's own website. A free event has nothing to buy, so its page here
// will do. A paid event with no link stays blank — our page can't sell the ticket.
// validFrom (when tickets go on sale) is left out on purpose: we don't collect it.
function eventOffers(l, w, pageUrl) {
  const a = clean((l.data || {}).admission);
  if (!a) return undefined;
  const base = { "@type": "Offer", priceCurrency: "USD", availability: "https://schema.org/InStock", url: w || undefined };
  if (/\bfree\b/i.test(a) && !/\$/.test(a)) return { ...base, price: 0, url: w || pageUrl };
  const prices = [...a.matchAll(/\$\s?(\d+(?:\.\d{1,2})?)/g)].map((m) => parseFloat(m[1]));
  if (!prices.length) return undefined;
  return { ...base, price: Math.min(...prices) };
}

// Length in ms of a one-day event, read from a posted range like "7:00 PM – 9:00 PM".
// Ranges past midnight ("8:00 PM – 1:00 AM") work too. Returns 0 unless there is exactly
// one range and its first time matches the event's real start time.
function postedLength(l, start) {
  const d = l.data || {};
  const mins = (h, m, ap) => (Number(h) % 12) * 60 + Number(m || 0) + (/p/i.test(ap) ? 720 : 0);
  const re = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?\s*[-–—]\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/gi;
  const found = [...`${clean(d.date)} | ${clean(d.time)}`.matchAll(re)];
  if (found.length !== 1) return 0;
  const [, h1, m1, a1, h2, m2, a2] = found[0];
  const from = mins(h1, m1, a1), to = mins(h2, m2, a2);
  const local = new Date(start).toLocaleTimeString("en-GB", { timeZone: "America/Denver", hour: "2-digit", minute: "2-digit" });
  const [lh, lm] = local.split(":").map(Number);
  if (lh * 60 + lm !== from) return 0;
  return ((to - from + 1440) % 1440) * 60000;
}

// End date: a full end time if we have one after the start; else the last day if it's a
// later day; else the posted end time of a one-day event; else leave it out (optional for Google, and better than an end before the start).
function eventEnd(l, start) {
  const e = clean((l.data || {}).endISO);
  if (e.includes("T") && start && e > start) return e;
  if (l.end_date && l.start_date && l.end_date > l.start_date) return l.end_date;
  if (start && start.includes("T") && !isNaN(new Date(start))) {
    const len = postedLength(l, start);
    if (len) return new Date(new Date(start).getTime() + len).toISOString();
  }
  return undefined;
}

function eventJsonLd(l, canon, w) {
  const d = l.data || {};
  const where = clean(d.location) || clean(l.address) || "Trinidad, Colorado";
  const img = url(d.image) || `${SITE}/og-image.png`;
  const desc = plain(l.desc, 400) ||
    `${l.name} in Trinidad, Colorado${fmtDate(l.start_date) ? " on " + fmtDate(l.start_date) : ""}${where ? " at " + where : ""}.`;
  const start = clean(d.startISO) || l.start_date || undefined;
  const o = {
    "@context": "https://schema.org", "@type": "Event", name: l.name, description: desc, image: [img],
    startDate: start,
    endDate: eventEnd(l, start),
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode", eventStatus: "https://schema.org/EventScheduled",
    location: { "@type": "Place", name: clean(d.location).split(",")[0] || "Trinidad, Colorado", address: clean(l.address) || where || "Trinidad, CO 81082" },
    url: w || SITE + canon,
  };
  const org = eventOrganizer(l), perf = eventPerformer(l), off = eventOffers(l, w, SITE + canon);
  if (org) o.organizer = org;
  if (perf) o.performer = perf;
  if (off) o.offers = off;
  return o;
}

function appLink(cat, l) {
  const src = "web-" + cat.slug;
  return cat.key === "events" ? `${APP}/?src=${src}&event=${encodeURIComponent(l.id)}` : `${APP}/?src=${src}`;
}

// ---------- build ----------
function write(rel, html) {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, html);
}

async function main() {
  const rows = await loadListings();
  if (!Array.isArray(rows) || rows.length < 20) throw new Error(`Only ${rows?.length} listings came back — refusing to publish a thin site.`);
  const today = todayDenver();
  const urls = [{ loc: "/guide/", pri: "1.0" }];
  const counts = {};

  for (const cat of CATS) {
    let items = rows.filter((l) => l.category === cat.key && clean(l.name)).map((l) => ({ ...l, name: clean(l.name) }));
    if (cat.key === "events") {
      items = items.filter((l) => (l.end_date || l.start_date) && (l.end_date || l.start_date) >= today)
        .sort((a, b) => (a.start_date || "").localeCompare(b.start_date || "") || a.name.localeCompare(b.name));
    } else {
      items.sort((a, b) => (b.sponsored === true) - (a.sponsored === true) || a.name.localeCompare(b.name));
    }
    counts[cat.key] = items.length;
    if (!items.length) continue;

    const used = new Set();
    for (const l of items) {
      let s = slugify(l.name);
      if (cat.key === "events" && l.start_date) s += "-" + l.start_date;
      while (used.has(s)) s += "-" + slugify(l.id);
      used.add(s);
      l._slug = s;
    }

    // list page
    const listCanon = `/${cat.slug}/`;
    const li = items.map((l) => {
      const sub = subLine(cat, l);
      return `<li><a href="/${cat.slug}/${l._slug}/">${esc(l.name)}</a>${l.sponsored && cat.key !== "events" ? '<span class="badge">Featured</span>' : ""}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</li>`;
    }).join("\n");
    write(`${cat.slug}/index.html`, page({
      title: `${cat.h1} | Trinidad Colorado Guide`,
      desc: cat.intro,
      canon: listCanon,
      crumbs: [{ name: "Trinidad Guide", href: "/guide/" }, { name: cat.title }],
      body: `<h1>${esc(cat.h1)}</h1><p class="lead">${esc(cat.intro)}</p>
<a class="cta" href="${APP}/?src=web-${cat.slug}">Open the free app</a>
<ul class="list">\n${li}\n</ul>`,
      jsonld: { "@context": "https://schema.org", "@type": "ItemList", name: cat.h1,
        itemListElement: items.map((l, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE}/${cat.slug}/${l._slug}/`, name: l.name })) },
    }));
    urls.push({ loc: listCanon, pri: "0.9" });

    // detail pages
    for (const l of items) {
      const d = l.data || {};
      const canon = `/${cat.slug}/${l._slug}/`;
      const deal = l.sponsored && clean(d.sponsorDeal || d.deal);
      const sub = subLine(cat, l);
      const titleTail = cat.key === "events" ? (fmtDate(l.start_date) ? ` – ${fmtDate(l.start_date)}` : "") : "";
      const descText = plain(l.desc) || `${l.name} in Trinidad, Colorado${sub ? " — " + sub : ""}.`;
      write(`${cat.slug}/${l._slug}/index.html`, page({
        title: `${l.name}${titleTail} – Trinidad, CO | Trinidad Colorado Guide`,
        desc: descText,
        canon,
        crumbs: [{ name: "Trinidad Guide", href: "/guide/" }, { name: cat.title, href: listCanon }, { name: l.name }],
        body: `<h1>${esc(l.name)}${l.sponsored && cat.key !== "events" ? '<span class="badge">Featured</span>' : ""}</h1>
${sub ? `<p class="lead">${esc(sub)}</p>` : ""}
${paras(l.desc)}
${deal ? `<div class="deal"><strong>App deal:</strong> ${esc(deal)}</div>` : ""}
${facts(cat, l)}
<p>
<a class="cta" href="${esc(appLink(cat, l))}">Open in the app</a>
${cat.key !== "events" || l.address ? `<a class="cta alt" href="${esc(mapLink(l.address, l.name))}" rel="nofollow">Directions</a>` : ""}
</p>
<p><a href="${listCanon}">← More ${esc(cat.title.toLowerCase())} in Trinidad</a></p>`,
        jsonld: detailJsonLd(cat, l, canon),
      }));
      urls.push({ loc: canon, pri: l.sponsored ? "0.8" : "0.6" });
    }
  }

  // hub
  const cards = CATS.filter((c) => counts[c.key]).map((c) => `<a href="/${c.slug}/">${esc(c.title)}<span>${counts[c.key]} ${c.key === "events" ? "upcoming" : "listed"}</span></a>`).join("\n");
  write("guide/index.html", page({
    title: "Trinidad, Colorado Visitor Guide — Restaurants, Shops, Lodging, Events | Trinidad Colorado Guide",
    desc: "The free local guide to Trinidad, Colorado — restaurants, shops, places to stay, things to do, trails, fishing, history and upcoming events.",
    canon: "/guide/",
    body: `<h1>Trinidad, Colorado Visitor Guide</h1>
<p class="lead">Everything to eat, shop, see and do in Trinidad, Colorado — the gateway to Fishers Peak, on I-25 just north of the New Mexico line. Kept up to date by locals.</p>
<p><a class="cta" href="${APP}/?src=web-guide">Open the free app</a><a class="cta alt" href="/ios">iPhone app</a><a class="cta alt" href="/android">Android app</a></p>
<div class="grid">\n${cards}\n</div>`,
    jsonld: { "@context": "https://schema.org", "@type": "WebSite", name: "Trinidad Colorado Guide", url: SITE + "/" },
  }));

  // neighboring town guides
  const nbDesc = "Heading beyond Trinidad, Colorado? Free visitor guides from neighboring towns, picked by the Trinidad Colorado Guide.";
  write("neighbors/index.html", page({
    title: "Neighboring Town Guides | Trinidad Colorado Guide",
    desc: nbDesc,
    canon: "/neighbors/",
    crumbs: [{ name: "Trinidad Guide", href: "/guide/" }, { name: "Neighboring Guides" }],
    hero: `<div class="hero"><div class="in"><h1>Neighboring Town Guides</h1>
<p>Road-tripping past Trinidad? These guides can help you plan the next stop. Nobody paid to be listed.</p></div></div>`,
    body: `
${[...new Set(NEIGHBORS.map((n) => n.group))].map((g) => `<h2>${esc(g)}</h2>
<ul class="list">
${NEIGHBORS.filter((n) => n.group === g).map((n) => `<li><a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.name)}</a><span class="sub">${esc(n.place)}</span><p>${esc(n.desc)}</p></li>`).join("\n")}
</ul>`).join("\n")}
<p>Run a free guide for your town? <a href="mailto:doug@hutsondesignstudio.com?subject=Neighboring%20town%20guide">Tell us about it</a>.</p>
<a class="home" href="${SITE}/?src=neighbors"><small>Staying in Trinidad?</small><strong>Open the free Trinidad Colorado Guide →</strong></a>
<p><a href="/guide/">← Back to the Trinidad guide</a></p>`,
  }));
  urls.push({ loc: "/neighbors/", pri: "0.5" });

  // sitemap + robots (replace the old netlify.app ones in the deploy)
  write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE}/</loc><lastmod>${today}</lastmod><priority>1.0</priority></url>
${urls.map((u) => `  <url><loc>${SITE}${u.loc}</loc><lastmod>${today}</lastmod><priority>${u.pri}</priority></url>`).join("\n")}
</urlset>
`);
  write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

  console.log(`Built ${urls.length} pages:`, counts);
}

main().catch((e) => { console.error("build-pages failed:", e.message); process.exit(1); });
