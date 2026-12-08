/**
 * Pure, zero-DB domain, URL, email, LinkedIn slug & SSRF defense utilities.
 * Safe for BOTH Next.js server routes AND standalone Node/tsx CLI scripts.
 * ZERO `import "server-only"`.
 */

export type DomainRejectReason =
  | "EMPTY_INPUT"
  | "INVALID_URL"
  | "DISALLOWED_PROTOCOL"
  | "INVALID_HOST"
  | "PRIVATE_OR_LOOPBACK"
  | "IP_ADDRESS"
  | "SKIP_DOMAIN_MARKETPLACE"
  | "SKIP_DOMAIN_SOCIAL_CHAT"
  | "SKIP_DOMAIN_FREE_EMAIL"
  | "SKIP_DOMAIN_DIRECTORY"
  | "SKIP_DOMAIN_LINK_SHORTENER"
  | "SKIP_DOMAIN_HOSTING_BUILDER"
  | "SKIP_DOMAIN_PARKED";

export interface ExtractedDomainResult {
  domain: string | null;
  hostname: string | null;
  reason: DomainRejectReason | null;
}

/**
 * Multi-level public suffixes (ccTLD 2nd-level zones) across SB Interlab target markets & global trade.
 * Ensures e.g. `shop.cosderm.com.my` -> `cosderm.com.my`, `brand.my.id` -> `brand.my.id`, `co.jp` -> `<label>.co.jp`.
 */
export const MULTI_LEVEL_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  // Malaysia
  "com.my", "net.my", "org.my", "gov.my", "edu.my", "mil.my", "name.my",
  // Singapore
  "com.sg", "net.sg", "org.sg", "gov.sg", "edu.sg", "per.sg",
  // Indonesia
  "co.id", "my.id", "biz.id", "web.id", "or.id", "ac.id", "go.id", "sch.id", "net.id", "mil.id", "ponpes.id",
  // Japan
  "co.jp", "or.jp", "ne.jp", "ac.jp", "go.jp", "ed.jp", "gr.jp", "lg.jp", "ad.jp",
  // Philippines
  "com.ph", "net.ph", "org.ph", "gov.ph", "edu.ph", "mil.ph", "ngo.ph",
  // Vietnam
  "com.vn", "net.vn", "org.vn", "gov.vn", "edu.vn", "biz.vn", "info.vn", "pro.vn", "health.vn", "name.vn", "int.vn",
  // Australia
  "com.au", "net.au", "org.au", "gov.au", "edu.au", "asn.au", "id.au",
  // United Kingdom
  "co.uk", "org.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "gov.uk", "ac.uk", "nhs.uk", "sch.uk",
  // Taiwan
  "com.tw", "org.tw", "net.tw", "gov.tw", "edu.tw", "idv.tw", "game.tw", "ebiz.tw", "club.tw",
  // Saudi Arabia
  "com.sa", "net.sa", "org.sa", "gov.sa", "edu.sa", "med.sa", "pub.sa", "sch.sa",
  // Thailand
  "co.th", "in.th", "or.th", "ac.th", "go.th", "mi.th", "net.th",
  // UAE & GCC
  "co.ae", "com.ae", "net.ae", "org.ae", "gov.ae", "ac.ae", "sch.ae",
  "com.bh", "net.bh", "org.bh", "gov.bh", "edu.bh",
  "com.kw", "net.kw", "org.kw", "gov.kw", "edu.kw",
  "com.om", "co.om", "net.om", "org.om", "gov.om", "edu.om",
  "com.qa", "net.qa", "org.qa", "gov.qa", "edu.qa",
  "com.iq", "gov.iq", "edu.iq", "org.iq",
  // Asia-Pacific & India
  "co.kr", "or.kr", "ne.kr", "go.kr", "re.kr", "pe.kr", "ac.kr",
  "com.hk", "org.hk", "net.hk", "gov.hk", "edu.hk", "idv.hk",
  "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn", "ac.cn",
  "co.nz", "net.nz", "org.nz", "govt.nz", "ac.nz", "gen.nz", "geek.nz", "maori.nz",
  "co.in", "net.in", "org.in", "firm.in", "gen.in", "ind.in", "gov.in", "ac.in", "res.in",
  "com.bd", "net.bd", "org.bd", "gov.bd", "edu.bd", "ac.bd",
  "com.pk", "net.pk", "org.pk", "gov.pk", "edu.pk",
  "com.kh", "net.kh", "org.kh", "gov.kh", "edu.kh",
  "com.la", "net.la", "org.la", "gov.la", "edu.la",
  "com.mm", "net.mm", "org.mm", "gov.mm", "edu.mm",
  "com.lk", "org.lk", "gov.lk", "edu.lk",
  // Africa, Americas, Europe, Middle East
  "com.ng", "org.ng", "net.ng", "gov.ng", "edu.ng", "name.ng",
  "co.za", "org.za", "net.za", "gov.za", "ac.za", "web.za",
  "co.ke", "or.ke", "ne.ke", "go.ke", "ac.ke",
  "com.gh", "org.gh", "gov.gh", "edu.gh",
  "com.eg", "org.eg", "net.eg", "gov.eg", "edu.eg",
  "co.il", "org.il", "net.il", "gov.il", "ac.il",
  "com.tr", "org.tr", "net.tr", "gov.tr", "edu.tr", "gen.tr",
  "com.br", "net.br", "org.br", "gov.br", "edu.br", "ind.br",
  "com.mx", "org.mx", "gob.mx", "edu.mx",
  "com.ar", "org.ar", "gob.ar", "edu.ar",
  "com.co", "org.co", "gov.co", "edu.co",
  "com.ua", "org.ua", "net.ua", "gov.ua", "edu.ua",
  "com.ru", "org.ru", "net.ru", "spb.ru", "msk.ru",
  "com.pl", "net.pl", "org.pl", "gov.pl", "edu.pl",
  "com.es", "nom.es", "org.es", "gob.es", "edu.es",
  "co.fr", "asso.fr", "gouv.fr",
]);

const SKIP_MARKETPLACE_EXACT = new Set([
  "shope.ee",
  "tokopedia.com",
  "blibli.com",
  "bukalapak.com",
  "salla.sa",
  "zid.store",
  "zid.sa",
  "noon.com",
  "amzn.to",
  "tiki.vn",
  "sendo.vn",
  "etsy.com",
  "alibaba.com",
  "aliexpress.com",
  "1688.com",
  "made-in-china.com",
  "walmart.com",
  "rakuten.co.jp",
  "tmall.com",
  "taobao.com",
  "jd.com",
  "temu.com",
  "shein.com",
  "flipkart.com",
  "qoo10.sg",
  "qoo10.com",
  "qoo10.jp",
  "shoppable.ph",
  "yesstyle.com",
  "iherb.com",
]);

const SKIP_MARKETPLACE_PREFIXES = [
  "shopee.",
  "lazada.",
  "amazon.",
  "ebay.",
  "carousell.",
  "desertcart.",
  "ubuy.",
  "zalora.",
  "mercadolibre.",
  "mercadolivre.",
  "jumia.",
];

const SKIP_SOCIAL_CHAT_EXACT = new Set([
  "tiktok.com",
  "facebook.com",
  "fb.com",
  "fb.me",
  "instagram.com",
  "instagr.am",
  "youtube.com",
  "youtu.be",
  "twitter.com",
  "x.com",
  "threads.net",
  "reddit.com",
  "quora.com",
  "medium.com",
  "wikipedia.org",
  "wikimedia.org",
  "scribd.com",
  "wa.me",
  "whatsapp.com",
  "zalo.me",
  "line.me",
  "lin.ee",
  "t.me",
  "telegram.me",
  "telegram.org",
  "viber.com",
  "wechat.com",
  "linkedin.com",
  "lnkd.in",
  "snapchat.com",
  "vimeo.com",
  "dailymotion.com",
  "tumblr.com",
  "vk.com",
  "weibo.com",
]);

const SKIP_SOCIAL_CHAT_PREFIXES = ["pinterest."];

const SKIP_LINK_SHORTENER_EXACT = new Set([
  "linktr.ee",
  "linkin.bio",
  "beacons.ai",
  "bio.link",
  "taplink.cc",
  "campsite.bio",
  "bit.ly",
  "tinyurl.com",
  "goo.gl",
  "t.co",
  "rb.gy",
  "shorturl.at",
  "ow.ly",
  "buff.ly",
  "is.gd",
  "rebrand.ly",
  "cutt.ly",
]);

const SKIP_HOSTING_BUILDER_EXACT = new Set([
  "wixsite.com",
  "wix.com",
  "myshopify.com",
  "shopify.com",
  "wordpress.com",
  "blogspot.com",
  "blogger.com",
  "weebly.com",
  "squarespace.com",
  "carrd.co",
  "business.site",
  "github.io",
  "gitlab.io",
  "notion.site",
  "vercel.app",
  "netlify.app",
  "herokuapp.com",
  "web.app",
  "firebaseapp.com",
  "pages.dev",
  "google.com",
  "shoplineapp.com",
  "easystore.co",
  "haravan.com",
  "sapo.vn",
  "canva.site",
]);

const SKIP_HOSTING_BUILDER_PREFIXES = ["blogspot.", "google."];

const SKIP_DIRECTORY_EXACT = new Set([
  "kompass.com",
  "volza.com",
  "panjiva.com",
  "tendata.cn",
  "tendata.com",
  "zauba.com",
  "importgenius.com",
  "importyeti.com",
  "importkey.com",
  "trademo.com",
  "tradeatlas.com",
  "seair.co.in",
  "eximnext.com",
  "billofladingdata.com",
  "exportgenius.in",
  "siccode.co.uk",
  "dnb.com",
  "zoominfo.com",
  "apollo.io",
  "hunter.io",
  "rocketreach.co",
  "lusha.com",
  "crunchbase.com",
  "opencorporates.com",
  "statista.com",
  "yelp.com",
  "kalibrr.com",
  "mynimo.com",
  "bayt.com",
  "tradekey.com",
  "globalsources.com",
  "exporthub.com",
  "go4worldbusiness.com",
  "indiamart.com",
  "ec21.com",
  "ecplaza.net",
  "tradewheel.com",
  "trustpilot.com",
]);

const SKIP_DIRECTORY_PREFIXES = [
  "yellowpages.",
  "glassdoor.",
  "indeed.",
  "jobstreet.",
  "careerjet.",
  "monster.",
  "europages.",
];

const SKIP_PARKED_EXACT = new Set([
  "expireddomains.com",
  "sedoparking.com",
  "hugedomains.com",
  "dan.com",
  "afternic.com",
  "bodis.com",
  "parkingcrew.net",
  "domainmarket.com",
  "sav.com",
  "undeveloped.com",
  "godaddy.com",
]);

export const FREE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "ymail.com",
  "rocketmail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "zoho.com",
  "zohomail.com",
  "mail.com",
  "gmx.com",
  "gmx.net",
  "yandex.com",
  "yandex.ru",
  "qq.com",
  "163.com",
  "126.com",
  "sina.com",
  "sohu.com",
  "naver.com",
  "hanmail.net",
  "daum.net",
  "rediffmail.com",
  "inbox.com",
  "fastmail.com",
  "tutanota.com",
  "tuta.io",
  "mail.ru",
  "bk.ru",
  "list.ru",
  "inbox.ru",
  "hey.com",
  "hushmail.com",
  "web.de",
  "freenet.de",
  "t-online.de",
  "orange.fr",
  "wanadoo.fr",
  "laposte.net",
  "libero.it",
  "seznam.cz",
]);

const FREE_EMAIL_PREFIXES = ["yahoo.", "hotmail.", "outlook.", "live.", "msn.", "ymail."];

/**
 * Flat exported blocklist of all blocked exact domains and wildcard patterns (e.g. `shopee.*`, `amazon.*`).
 */
export const SKIP_DOMAINS: readonly string[] = Object.freeze([
  ...Array.from(SKIP_MARKETPLACE_EXACT),
  ...SKIP_MARKETPLACE_PREFIXES.map((p) => `${p}*`),
  ...Array.from(SKIP_SOCIAL_CHAT_EXACT),
  ...SKIP_SOCIAL_CHAT_PREFIXES.map((p) => `${p}*`),
  ...Array.from(SKIP_LINK_SHORTENER_EXACT),
  ...Array.from(SKIP_HOSTING_BUILDER_EXACT),
  ...SKIP_HOSTING_BUILDER_PREFIXES.map((p) => `${p}*`),
  ...Array.from(SKIP_DIRECTORY_EXACT),
  ...SKIP_DIRECTORY_PREFIXES.map((p) => `${p}*`),
  ...Array.from(SKIP_PARKED_EXACT),
  ...Array.from(FREE_EMAIL_DOMAINS),
  ...FREE_EMAIL_PREFIXES.map((p) => `${p}*`),
]);

const DISALLOWED_SYSTEM_EMAIL_REGEX =
  /^(?:no-?reply|donotreply|do-not-reply|mailer-daemon|postmaster|bounce|bounces|abuse|privacy|security|sentry|notifications?|automated|system)@|@(?:example\.(?:com|org|net)|yourdomain\.\w+|domain\.com|email\.com|test\.com|localhost|wixpress\.com|sentry\.io|cloudflare\.com|schema\.org|brighthems\.com)$/i;

const ROLE_INBOX_LOCAL_REGEX =
  /^(?:info|sales|purchasing|purchase|procurement|import|imports|export|exports|buying|buyer|buyers|contact|contactus|hello|hi|enquir(?:y|ies)|inquir(?:y|ies)|support|cs|customercare|customerservice|care|marketing|office|admin|business|bd|trade|trading|distribution|distributor|wholesale|orders?|general|partnerships?|commercial|brand|brands|supplychain|sourcing|vendor|vendors|merchandising)$/i;

function matchesPrefix(domain: string, prefixes: readonly string[]): boolean {
  for (const prefix of prefixes) {
    if (domain.startsWith(prefix)) return true;
  }
  return false;
}

/**
 * Classifies whether a registrable domain or hostname is in SKIP_DOMAINS and returns the reason code.
 */
export function getSkipDomainReason(domainOrHost: string): DomainRejectReason | null {
  const d = domainOrHost.trim().toLowerCase().replace(/\.$/, "");
  if (!d) return "EMPTY_INPUT";

  if (SKIP_MARKETPLACE_EXACT.has(d) || matchesPrefix(d, SKIP_MARKETPLACE_PREFIXES)) {
    return "SKIP_DOMAIN_MARKETPLACE";
  }
  if (SKIP_SOCIAL_CHAT_EXACT.has(d) || matchesPrefix(d, SKIP_SOCIAL_CHAT_PREFIXES)) {
    return "SKIP_DOMAIN_SOCIAL_CHAT";
  }
  if (FREE_EMAIL_DOMAINS.has(d) || matchesPrefix(d, FREE_EMAIL_PREFIXES)) {
    return "SKIP_DOMAIN_FREE_EMAIL";
  }
  if (SKIP_LINK_SHORTENER_EXACT.has(d)) {
    return "SKIP_DOMAIN_LINK_SHORTENER";
  }
  if (SKIP_HOSTING_BUILDER_EXACT.has(d) || matchesPrefix(d, SKIP_HOSTING_BUILDER_PREFIXES)) {
    return "SKIP_DOMAIN_HOSTING_BUILDER";
  }
  if (SKIP_DIRECTORY_EXACT.has(d) || matchesPrefix(d, SKIP_DIRECTORY_PREFIXES)) {
    return "SKIP_DOMAIN_DIRECTORY";
  }
  if (SKIP_PARKED_EXACT.has(d)) {
    return "SKIP_DOMAIN_PARKED";
  }
  return null;
}

/**
 * Parses IPv4 in dotted-decimal, octal, hex, shorthand (`127.1`), or single 32-bit integer (`2130706433`).
 * Returns 4 octets `[a, b, c, d]` or `null` if not an IPv4 literal.
 */
function parseIpv4Octets(host: string): [number, number, number, number] | null {
  if (!host || /[g-z]/i.test(host.replace(/0x/gi, ""))) return null;
  // Single integer form (e.g. 2130706433 or 0x7f000001)
  if (!host.includes(".")) {
    if (!/^(?:0x[0-9a-f]+|0[0-7]*|[1-9][0-9]*)$/i.test(host)) return null;
    const num = host.toLowerCase().startsWith("0x")
      ? Number.parseInt(host, 16)
      : host.startsWith("0") && host.length > 1
        ? Number.parseInt(host, 8)
        : Number.parseInt(host, 10);
    if (!Number.isFinite(num) || num < 0 || num > 0xffffffff) return null;
    return [(num >>> 24) & 0xff, (num >>> 16) & 0xff, (num >>> 8) & 0xff, num & 0xff];
  }

  const parts = host.split(".");
  if (parts.length < 2 || parts.length > 4) return null;

  const parsed: number[] = [];
  for (const part of parts) {
    if (!part || !/^(?:0x[0-9a-f]+|0[0-7]*|[1-9][0-9]*)$/i.test(part)) return null;
    const val = part.toLowerCase().startsWith("0x")
      ? Number.parseInt(part, 16)
      : part.startsWith("0") && part.length > 1
        ? Number.parseInt(part, 8)
        : Number.parseInt(part, 10);
    if (!Number.isFinite(val) || val < 0) return null;
    parsed.push(val);
  }

  // Standard 4-part dotted IPv4
  if (parsed.length === 4) {
    if (parsed.some((n) => n > 255)) return null;
    return [parsed[0], parsed[1], parsed[2], parsed[3]];
  }
  // Shorthand 2-part (a.b -> a + 24-bit b) or 3-part (a.b.c -> a.b + 16-bit c)
  if (parsed.length === 2) {
    if (parsed[0] > 255 || parsed[1] > 0xffffff) return null;
    return [parsed[0], (parsed[1] >>> 16) & 0xff, (parsed[1] >>> 8) & 0xff, parsed[1] & 0xff];
  }
  if (parsed.length === 3) {
    if (parsed[0] > 255 || parsed[1] > 255 || parsed[2] > 0xffff) return null;
    return [parsed[0], parsed[1], (parsed[2] >>> 8) & 0xff, parsed[2] & 0xff];
  }
  return null;
}

function isPrivateOrReservedIpv4([a, b, c]: [number, number, number, number]): boolean {
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT RFC6598
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255
  return false;
}

/**
 * Expands an IPv6 literal into 8 16-bit groups, or returns `null` if invalid.
 * Handles embedded dotted IPv4 tail (e.g. `::ffff:127.0.0.1`).
 */
function parseIpv6Groups(raw: string): number[] | null {
  let addr = raw.toLowerCase();
  const zoneIdx = addr.indexOf("%");
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  if (!addr.includes(":")) return null;

  // Handle embedded dotted IPv4 suffix (e.g., ::ffff:127.0.0.1)
  const lastColon = addr.lastIndexOf(":");
  const tail = addr.slice(lastColon + 1);
  if (tail.includes(".")) {
    const octets = parseIpv4Octets(tail);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = addr.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegment = (seg: string): number[] | null => {
    if (!seg) return [];
    const items = seg.split(":");
    const out: number[] = [];
    for (const item of items) {
      if (!/^[0-9a-f]{1,4}$/.test(item)) return null;
      out.push(Number.parseInt(item, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegment(doubleColonParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegment(doubleColonParts[0]);
  const right = parseSegment(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateOrReservedIpv6(groups: number[]): boolean {
  const allZero = groups.every((g) => g === 0);
  if (allZero) return true; // :: unspecified

  const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
  if (isLoopback) return true; // ::1 loopback

  const g0 = groups[0];
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique Local Address (ULA)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-Local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 Multicast

  // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96) or NAT64 (64:ff9b::/96)
  const isV4Mapped =
    groups.slice(0, 5).every((g) => g === 0) && (groups[5] === 0xffff || groups[5] === 0x0000);
  const isNat64 =
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0;
  if (isV4Mapped || isNat64) {
    const octets: [number, number, number, number] = [
      (groups[6] >>> 8) & 0xff,
      groups[6] & 0xff,
      (groups[7] >>> 8) & 0xff,
      groups[7] & 0xff,
    ];
    if (isPrivateOrReservedIpv4(octets)) return true;
  }

  // 6to4 (2002::/16) embedding an IPv4 address in groups[1..2]
  if (g0 === 0x2002) {
    const octets: [number, number, number, number] = [
      (groups[1] >>> 8) & 0xff,
      groups[1] & 0xff,
      (groups[2] >>> 8) & 0xff,
      groups[2] & 0xff,
    ];
    if (isPrivateOrReservedIpv4(octets)) return true;
  }

  return false;
}

/**
 * SSRF Defense: returns `true` for loopback, RFC1918 private networks, CGNAT, link-local / cloud metadata IPs,
 * IPv6 ULA/link-local/mapped-private addresses, `.local`/`.internal`/`.localhost`, and single-label internal hostnames.
 */
export function isPrivateOrLoopbackHost(hostname: string | null | undefined): boolean {
  if (!hostname) return true;
  let clean = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!clean) return true;

  // Strip IPv6 brackets and optional port
  if (clean.startsWith("[")) {
    const closeIdx = clean.indexOf("]");
    if (closeIdx === -1) return true;
    clean = clean.slice(1, closeIdx);
  } else if (clean.includes(":") && !clean.includes("::")) {
    // Could be host:port OR full IPv6 without brackets
    const colonCount = (clean.match(/:/g) || []).length;
    if (colonCount === 1) {
      clean = clean.slice(0, clean.indexOf(":"));
    }
  }

  if (!clean) return true;

  // Explicit loopback / internal / cloud metadata hostnames
  if (
    clean === "localhost" ||
    clean === "ip6-localhost" ||
    clean === "ip6-loopback" ||
    clean === "metadata" ||
    clean === "metadata.google.internal" ||
    clean === "metadata.goog" ||
    clean === "instance-data" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".localdomain") ||
    clean.endsWith(".internal") ||
    clean.endsWith(".home.arpa") ||
    clean.endsWith(".corp") ||
    clean.endsWith(".lan") ||
    clean.endsWith(".intranet")
  ) {
    return true;
  }

  // IPv6 check
  if (clean.includes(":")) {
    const v6 = parseIpv6Groups(clean);
    if (!v6) return true; // malformed IPv6 -> fail closed
    return isPrivateOrReservedIpv6(v6);
  }

  // IPv4 check (dotted, octal, hex, shorthand, or single integer)
  const v4 = parseIpv4Octets(clean);
  if (v4) {
    return isPrivateOrReservedIpv4(v4);
  }

  // Single-label hostname (e.g. `redis`, `postgres`, `db`, `admin`) -> internal network risk
  if (!clean.includes(".")) {
    return true;
  }

  return false;
}

/**
 * Extracts raw normalized hostname from a URL or bare host string, rejecting disallowed schemes.
 */
function parseHostnameFromInput(rawUrlOrHost: string): {
  hostname: string | null;
  error: DomainRejectReason | null;
} {
  const trimmed = rawUrlOrHost.trim();
  if (!trimmed) return { hostname: null, error: "EMPTY_INPUT" };

  // Check if an explicit scheme is present
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  let candidateUrl = trimmed;
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    // Distinguish `host:port` (e.g. `example.com:8080`) from schemes like `javascript:` / `ftp:`
    const afterScheme = trimmed.slice(schemeMatch[0].length);
    const looksLikeHostPort = /^\d+(?:\/|$)/.test(afterScheme) && !trimmed.includes("://");
    if (!looksLikeHostPort) {
      if (scheme !== "http" && scheme !== "https") {
        return { hostname: null, error: "DISALLOWED_PROTOCOL" };
      }
    } else {
      candidateUrl = `https://${trimmed}`;
    }
  } else if (trimmed.startsWith("//")) {
    candidateUrl = `https:${trimmed}`;
  } else {
    candidateUrl = `https://${trimmed}`;
  }

  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { hostname: null, error: "DISALLOWED_PROTOCOL" };
    }
    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
    if (!hostname) return { hostname: null, error: "INVALID_HOST" };
    return { hostname, error: null };
  } catch {
    return { hostname: null, error: "INVALID_URL" };
  }
}

/**
 * Computes the PSL-like registrable root domain from a validated hostname WITHOUT applying SKIP_DOMAINS.
 * Returns `null` if the hostname is an IP, private host, single-label host, or bare public suffix.
 */
export function parseRegistrableHost(rawUrlOrHost: string | null | undefined): {
  domain: string | null;
  hostname: string | null;
  reason: DomainRejectReason | null;
} {
  if (!rawUrlOrHost || !rawUrlOrHost.trim()) {
    return { domain: null, hostname: null, reason: "EMPTY_INPUT" };
  }

  const { hostname: rawHost, error } = parseHostnameFromInput(rawUrlOrHost);
  if (error || !rawHost) {
    return { domain: null, hostname: null, reason: error || "INVALID_URL" };
  }

  // Strip IPv6 brackets for SSRF check
  const bareHost = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;

  if (isPrivateOrLoopbackHost(bareHost)) {
    return { domain: null, hostname: bareHost, reason: "PRIVATE_OR_LOOPBACK" };
  }

  // Reject bare public IPv4 or IPv6 literals as corporate domains
  if (bareHost.includes(":") || parseIpv4Octets(bareHost) !== null) {
    return { domain: null, hostname: bareHost, reason: "IP_ADDRESS" };
  }

  const normalizedHost = bareHost.replace(/^www\./, "");
  const parts = normalizedHost.split(".").filter(Boolean);
  if (parts.length < 2) {
    return { domain: null, hostname: normalizedHost, reason: "INVALID_HOST" };
  }

  // Validate labels (RFC 1123 host labels, including punycode `xn--`)
  const tld = parts[parts.length - 1];
  if (!/^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
    return { domain: null, hostname: normalizedHost, reason: "INVALID_HOST" };
  }
  for (const label of parts) {
    if (label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) {
      return { domain: null, hostname: normalizedHost, reason: "INVALID_HOST" };
    }
  }

  const last2 = parts.slice(-2).join(".");
  if (MULTI_LEVEL_PUBLIC_SUFFIXES.has(last2)) {
    // Bare public suffix like `com.my` or `co.uk` without a registrable label is invalid
    if (parts.length < 3) {
      return { domain: null, hostname: normalizedHost, reason: "INVALID_HOST" };
    }
    return {
      domain: parts.slice(-3).join("."),
      hostname: normalizedHost,
      reason: null,
    };
  }

  return {
    domain: last2,
    hostname: normalizedHost,
    reason: null,
  };
}

/**
 * Extracts a registrable corporate root domain from a URL or hostname:
 * - Handles multi-level ccTLDs (`.com.my`, `.com.sg`, `.co.id`, `.my.id`, `.co.jp`, `.or.jp`, `.com.ph`, `.com.vn`, `.com.au`, `.co.uk`, `.com.tw`, `.com.sa`, `.co.th`, etc.)
 * - Strips `www.` and subdomains (`ae.awarid.com` -> `awarid.com`)
 * - Blocks private/loopback hosts (SSRF defense) and bare IP addresses
 * - Blocks all `SKIP_DOMAINS` (marketplaces, social/chat, link shorteners, builders, directories, free email) and returns `{ domain: null, hostname, reason }`.
 */
export function extractRegistrableDomain(rawUrlOrHost: string | null | undefined): ExtractedDomainResult {
  const parsed = parseRegistrableHost(rawUrlOrHost);
  if (!parsed.domain || parsed.reason) {
    return parsed;
  }

  // Check both registrable root domain and full normalized hostname against SKIP_DOMAINS
  const skipReason =
    getSkipDomainReason(parsed.domain) ||
    (parsed.hostname && parsed.hostname !== parsed.domain ? getSkipDomainReason(parsed.hostname) : null);

  if (skipReason) {
    return {
      domain: null,
      hostname: parsed.hostname,
      reason: skipReason,
    };
  }

  return parsed;
}

/**
 * Convenience wrapper returning only the registrable corporate domain string or `null`.
 */
export function extractRegistrableDomainString(rawUrlOrHost: string | null | undefined): string | null {
  return extractRegistrableDomain(rawUrlOrHost).domain;
}

/**
 * Normalizes and strictly validates an email address.
 * Always returns lowercase trimmed email or `null` (NEVER `""`).
 */
export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let cleaned = raw
    .trim()
    .replace(/^mailto:/i, "")
    .replace(/[?#].*$/, "")
    .replace(/^["'<(\s]+|["'>),.;:\s]+$/g, "")
    .trim()
    .toLowerCase();

  if (!cleaned || cleaned.length > 254) return null;

  const atIdx = cleaned.indexOf("@");
  if (atIdx <= 0 || atIdx !== cleaned.lastIndexOf("@")) return null;

  const local = cleaned.slice(0, atIdx);
  const host = cleaned.slice(atIdx + 1);
  if (local.length > 64 || !host || host.length > 253) return null;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return null;

  const parsedHost = parseRegistrableHost(host);
  if (!parsedHost.domain || !parsedHost.hostname) return null;

  cleaned = `${local}@${parsedHost.hostname}`;
  if (DISALLOWED_SYSTEM_EMAIL_REGEX.test(cleaned)) return null;

  return cleaned;
}

/**
 * Returns `true` if the email address or domain belongs to a free webmail provider (e.g. Gmail, Yahoo, Hotmail, Outlook).
 */
export function isFreeEmailDomain(emailOrDomain: string | null | undefined): boolean {
  if (!emailOrDomain) return false;
  const trimmed = emailOrDomain.trim().toLowerCase();
  if (!trimmed) return false;

  const hostPart = trimmed.includes("@") ? trimmed.slice(trimmed.lastIndexOf("@") + 1) : trimmed;
  const parsed = parseRegistrableHost(hostPart);
  const candidate = parsed.domain || hostPart.replace(/^www\./, "").replace(/\.$/, "");
  if (!candidate) return false;

  return FREE_EMAIL_DOMAINS.has(candidate) || matchesPrefix(candidate, FREE_EMAIL_PREFIXES);
}

function extractRegistrableDomainStem(registrableDomain: string): string | null {
  const parts = registrableDomain.toLowerCase().split(".").filter(Boolean);
  if (parts.length < 2) return null;
  const last2 = parts.slice(-2).join(".");
  const stem =
    parts.length >= 3 && MULTI_LEVEL_PUBLIC_SUFFIXES.has(last2)
      ? parts[parts.length - 3]
      : parts[parts.length - 2];
  return stem && stem.length >= 4 ? stem : null;
}

/**
 * Returns `true` if the email is a valid corporate/role inbox whose registrable root domain
 * matches `rootDomain` OR shares an identical corporate second-level stem (>= 4 chars) across
 * sibling TLDs (e.g. `mgmt@dattashree.com` on `dattashree.com.my`, `sales@sg.pigeon.com` on `pigeon.com.sg`),
 * while strictly rejecting all free webmail, `SKIP_DOMAINS`, and unrelated domains.
 */
export function doesEmailMatchRootDomain(
  email: string | null | undefined,
  rootDomain: string | null | undefined
): boolean {
  const normEmail = normalizeEmail(email);
  if (!normEmail) return false;
  if (isFreeEmailDomain(normEmail)) return false;

  const entityDomain = extractRegistrableDomain(rootDomain).domain;
  if (!entityDomain) return false;

  const emailHost = normEmail.slice(normEmail.lastIndexOf("@") + 1);
  const emailRoot = extractRegistrableDomain(emailHost).domain;
  if (!emailRoot) return false;

  if (emailRoot === entityDomain) return true;

  // Allow identical corporate second-level stem >= 4 chars across sibling ccTLD/gTLD (e.g. .com <-> .com.my)
  const emailStem = extractRegistrableDomainStem(emailRoot);
  const entityStem = extractRegistrableDomainStem(entityDomain);
  return Boolean(emailStem && entityStem && emailStem === entityStem);
}

/**
 * Returns `true` if the normalized email local-part is a generic role inbox (e.g. `purchasing@`, `import@`, `info@`).
 */
export function isRoleInboxEmail(email: string | null | undefined): boolean {
  const norm = normalizeEmail(email);
  if (!norm) return false;
  const local = norm.slice(0, norm.indexOf("@")).replace(/[._-]+/g, "");
  return ROLE_INBOX_LOCAL_REGEX.test(local);
}

/**
 * Extracts and canonicalizes a LinkedIn personal profile slug (`/in/<slug>`).
 * Rejects company pages (`/company/...`), posts, jobs, and non-LinkedIn URLs.
 * Always returns canonical lowercase slug or `null` (NEVER `""`).
 */
export function normalizeLinkedinSlug(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^(?:[a-z]{2,3}\.)?linkedin\.com\//i.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) {
      return null;
    }
    const match = /^\/in\/([^/?#]+)/i.exec(parsed.pathname);
    if (!match || !match[1]) return null;

    let slug = match[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // Keep raw percent-encoded slug if malformed
    }
    slug = slug.trim().toLowerCase().replace(/^\/+|\/+$/g, "");
    if (!slug || slug.length < 2 || slug.length > 120) return null;
    if (/\s/.test(slug)) return null;
    return slug;
  } catch {
    return null;
  }
}
