import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { fetchIpoFinancialsReport } from './ipoFinancials.ts';
import { buildHdIpoAndroidProjectZip } from './androidApkProject.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';
const LIVE_CACHE_TTL_MS = 60 * 1000;

interface GroundingSource {
  title: string;
  uri: string;
}

interface MergedLiveIpo {
  slug: string;
  companyName: string;
  detailUrl: string;
  logoUrl: string;
  board: 'mainboard' | 'sme';
  status: 'open' | 'upcoming' | 'closed' | 'listed';
  openDate: string;
  closeDate: string;
  listingDate: string;
  openIso: string;
  closeIso: string;
  listingIso: string;
  priceBand: string;
  lotSize: number;
  minInvestment: string;
  issueSize: string;
  issueSizeNum: number;
  pricingMethod: string;
  freshIssue: string;
  freshIssuePct: number | null;
  ofs: string;
  ofsPct: number | null;
  subscription: string;
  subscriptionNum: number | null;
  subscriptionQib: string;
  subscriptionSnii: string;
  subscriptionBnii: string;
  subscriptionNii: string;
  subscriptionRetail: string;
  subscriptionRetailNum: number | null;
  subscriptionEmployee: string;
  subscriptionAsOn: string;
  applications: string;
  gmp: string;
  registrar: string;
  exchange: string;
  nseSymbol: string;
  highlight: string;
  issuePriceNum: number | null;
  listingOpenPrice: number | null;
  listingOpenGainPct: number | null;
  listingClosePrice: number | null;
  listingCloseGainPct: number | null;
  currentMarketPrice: string;
  currentGainPct: number | null;
  sortTime: number;
}

interface CachedFeed {
  fetchedAt: number;
  asOf: string;
  allIpos: MergedLiveIpo[];
  sources: GroundingSource[];
}

let cachedFeed: CachedFeed | null = null;

function stripHtml(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<span[^>]*>.*?<\/span>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTagsKeepText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractHref(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const m = raw.match(/href="([^"]+)"/i);
  return m?.[1] ?? '';
}

function parseNumberOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/^(?:₹|rs\.?)\s*/i, '').replace(/,/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function formatPriceBand(raw: unknown): string {
  const s = stripHtml(raw);
  if (!s) return 'TBA';
  const cleaned = s.replace(/\.00\b/g, '').replace(/\s+to\s+/i, ' - ');
  return cleaned.startsWith('₹') ? cleaned : `₹${cleaned}`;
}

function formatMultiple(val: unknown): string {
  const num = parseNumberOrNull(val);
  if (num === null) return '—';
  return `${num.toFixed(2)}x`;
}

function toIsoDateOnly(raw: unknown): string {
  if (!raw) return '';
  const s = stripHtml(raw).trim();
  if (!s) return '';
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getUTCFullYear();
  if (y < 1990 || y > 2035) return '';
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatIsoDateShort(iso: unknown, fallback: unknown): string {
  const fb = stripHtml(fallback);
  if (fb) return fb;
  if (typeof iso !== 'string' || !iso) return 'TBA';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBA';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function parseCmpAndPct(raw: unknown): { cmp: string; pct: number | null } {
  const text = stripTagsKeepText(raw);
  if (!text) return { cmp: '—', pct: null };
  const priceMatch = text.match(/([\d,]+\.?\d*)/);
  const pctMatch = text.match(/\(([-+]?\d+(?:\.\d+)?)%\)/);
  const cmp = priceMatch ? `₹${priceMatch[1]}` : text;
  const pct = pctMatch ? Number(pctMatch[1]) : null;
  return { cmp, pct: pct !== null && Number.isFinite(pct) ? pct : null };
}

function computeIpoStatus(row: Record<string, unknown>, nowMs: number): 'open' | 'upcoming' | 'closed' | 'listed' {
  const highlight = String(row['~Highlight_Row'] ?? '').toLowerCase();
  if (highlight.includes('green')) return 'open';

  const openIso = String(row['~Issue_Open_Date'] ?? '');
  const closeIso = String(row['~IssueCloseDate'] ?? '');
  const listIso = String(row['~ListingDate'] ?? '');

  const openMs = openIso ? Date.parse(openIso) : NaN;
  const closeEndMs = closeIso ? Date.parse(closeIso) + 24 * 60 * 60 * 1000 : NaN;
  const listMs = listIso ? Date.parse(listIso) : NaN;

  if (Number.isFinite(openMs) && Number.isFinite(closeEndMs)) {
    if (nowMs >= openMs && nowMs <= closeEndMs) return 'open';
    if (nowMs < openMs) return 'upcoming';
    if (Number.isFinite(listMs) && nowMs >= listMs) return 'listed';
    return 'closed';
  }

  if (Number.isFinite(openMs) && nowMs < openMs) return 'upcoming';
  if (Number.isFinite(listMs) && nowMs >= listMs) return 'listed';
  return 'closed';
}

function getIndianFyParams(now: Date) {
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  const fy =
    month >= 4
      ? `${year}-${String(year + 1).slice(-2)}`
      : `${year - 1}-${String(year).slice(-2)}`;
  return { month, year, fy };
}

async function fetchJsonSafe(url: string): Promise<Record<string, unknown>[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
        Referer: 'https://www.chittorgarh.com/',
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { reportTableData?: Record<string, unknown>[] };
    return Array.isArray(data?.reportTableData) ? data.reportTableData : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function getLiveChittorgarhFeed(forceRefresh = false): Promise<CachedFeed> {
  const now = new Date();
  const nowMs = now.getTime();
  if (!forceRefresh && cachedFeed && nowMs - cachedFeed.fetchedAt < LIVE_CACHE_TTL_MS) {
    return cachedFeed;
  }

  const { month, year, fy } = getIndianFyParams(now);
  const baseUrl = `https://webnodejs.chittorgarh.com/cloud/report/data-read`;
  const listUrl = `${baseUrl}/82/1/${month}/${year}/${fy}/0/all/0`;
  const mainSubUrl = `${baseUrl}/21/1/${month}/${year}/${fy}/0/mainboard/0`;
  const smeSubUrl = `${baseUrl}/21/1/${month}/${year}/${fy}/0/sme/0`;
  const perfUrl = `${baseUrl}/125/1/${month}/${year}/${fy}/0/all/0`;

  const [ipoRows, mainSubRows, smeSubRows, perfRows] = await Promise.all([
    fetchJsonSafe(listUrl),
    fetchJsonSafe(mainSubUrl),
    fetchJsonSafe(smeSubUrl),
    fetchJsonSafe(perfUrl),
  ]);

  if (ipoRows.length === 0) {
    throw new Error(
      'Unable to reach live IPO market feed right now. Please try refreshing in a moment.'
    );
  }

  const subBySlug = new Map<string, Record<string, unknown>>();
  for (const row of [...mainSubRows, ...smeSubRows]) {
    const slug = String(row['~URLRewrite_Folder_Name'] ?? '').trim().toLowerCase();
    if (slug) subBySlug.set(slug, row);
  }

  const perfBySlug = new Map<string, Record<string, unknown>>();
  for (const row of perfRows) {
    const slug = String(row['~URLRewrite_Folder_Name'] ?? '').trim().toLowerCase();
    if (slug) perfBySlug.set(slug, row);
  }

  const merged: MergedLiveIpo[] = ipoRows.map((row) => {
    const slug = String(row['~URLRewrite_Folder_Name'] ?? '').trim().toLowerCase();
    const sub = slug ? subBySlug.get(slug) : undefined;
    const perf = slug ? perfBySlug.get(slug) : undefined;

    const companyName = stripHtml(row['Company']) || stripHtml(row['~IPO']) || 'Unnamed IPO';
    const detailUrl = extractHref(row['Company']);
    const categoryRaw = String(row['Issue Category'] ?? '').toLowerCase();
    const board: 'mainboard' | 'sme' = categoryRaw.includes('sme') ? 'sme' : 'mainboard';

    let status = computeIpoStatus(row, nowMs);
    if (perf && parseNumberOrNull(perf['Close Price on Listing (Rs.)']) !== null) {
      status = 'listed';
    }

    const openDate = formatIsoDateShort(row['~Issue_Open_Date'], row['Opening Date']);
    const closeDate = formatIsoDateShort(row['~IssueCloseDate'], row['Closing Date']);
    const listingDate = formatIsoDateShort(
      row['~ListingDate'] || perf?.['~IPO_listing_date'],
      row['Listing Date'] || perf?.['Listing Date']
    );
    const openIso = toIsoDateOnly(row['~Issue_Open_Date'] || row['Opening Date']);
    const closeIso = toIsoDateOnly(row['~IssueCloseDate'] || row['Closing Date']);
    const listingIso = toIsoDateOnly(row['~ListingDate'] || perf?.['~IPO_listing_date'] || row['Listing Date']);

    const issueCrRaw = stripHtml(row['Total Issue Amount (Incl.Firm reservations) (Rs.cr.)']);
    const issueSizeNum = parseNumberOrNull(issueCrRaw) ?? 0;
    const issueSize = issueCrRaw ? `₹${issueCrRaw} Cr` : 'TBA';

    const freshCrRaw = stripHtml(row['Fresh Capital (Rs.cr.)']);
    const freshIssue = freshCrRaw ? `₹${freshCrRaw} Cr` : '—';
    const freshIssuePct = parseNumberOrNull(row['Fresh Capital as % of Issue Amount']);

    const ofsCrRaw = stripHtml(row['Offer for sale (Rs.cr.)']);
    const ofs = ofsCrRaw ? `₹${ofsCrRaw} Cr` : '—';
    const ofsPct = parseNumberOrNull(row['Offer for sale as % of Issue Amount']);

    const pricingMethod = stripHtml(row['Pricing Method']) || 'Bookbuilding';
    const exchange = stripHtml(row['Listing at']) || (board === 'sme' ? 'NSE/BSE SME' : 'NSE, BSE');
    const leadManager = stripHtml(row['Left Lead Manager']);
    const nseSymbol = String(row['~nse_symbol'] || perf?.['~nse_symbol'] || '').trim();

    const subNum = sub
      ? parseNumberOrNull(sub['Total (x)'])
      : perf
      ? parseNumberOrNull(perf['Subscription (x)'])
      : null;
    const subTotal =
      subNum !== null
        ? `${subNum.toFixed(2)}x`
        : status === 'upcoming'
        ? 'Upcoming'
        : '—';

    const subQib = sub ? formatMultiple(sub['QIB (x)']) : '—';
    const subSnii = sub ? formatMultiple(sub['sNII (x)']) : '—';
    const subBnii = sub ? formatMultiple(sub['bNII (x)']) : '—';
    const subNii = sub ? formatMultiple(sub['NII (x)']) : '—';
    const subRetailNum = sub ? parseNumberOrNull(sub['Retail (x)']) : null;
    const subRetail = subRetailNum !== null ? `${subRetailNum.toFixed(2)}x` : '—';
    const subEmployee = sub ? formatMultiple(sub['Employee (x)']) : '—';
    const subscriptionAsOn = sub ? stripHtml(sub['Subscription as on']) : '';
    const applications = sub && sub['Applications'] ? String(sub['Applications']) : '';

    // Listing performance fields
    const issuePriceNum = perf ? parseNumberOrNull(perf['Issue Price (Rs.)']) : null;
    const listingOpenPrice = perf ? parseNumberOrNull(perf['Open Price on Listing (Rs.)']) : null;
    let listingOpenGainPct = perf
      ? parseNumberOrNull(perf['% Gain / Loss (Issue price v/s Open price on Listing)'])
      : null;
    if (
      listingOpenGainPct === null &&
      issuePriceNum !== null &&
      issuePriceNum > 0 &&
      listingOpenPrice !== null
    ) {
      listingOpenGainPct = Number(
        (((listingOpenPrice - issuePriceNum) / issuePriceNum) * 100).toFixed(2)
      );
    }

    const listingClosePrice = perf ? parseNumberOrNull(perf['Close Price on Listing (Rs.)']) : null;
    let listingCloseGainPct = perf
      ? parseNumberOrNull(perf['% Gain / Loss (Issue price v/s Close price on Listing)'])
      : null;
    if (
      listingCloseGainPct === null &&
      issuePriceNum !== null &&
      issuePriceNum > 0 &&
      listingClosePrice !== null
    ) {
      listingCloseGainPct = Number(
        (((listingClosePrice - issuePriceNum) / issuePriceNum) * 100).toFixed(2)
      );
    }

    const { cmp: currentMarketPrice, pct: currentGainPct } = perf
      ? parseCmpAndPct(perf['Market Price (Rs.)'])
      : { cmp: '—', pct: null };

    const openTs = Date.parse(String(row['~Issue_Open_Date'] ?? ''));
    const sortTime = Number.isFinite(openTs) ? openTs : 0;

    const logoRaw = String(row['~compare_image'] ?? '').trim();
    const logoUrl = /^https?:\/\//i.test(logoRaw) ? logoRaw : '';

    return {
      slug,
      companyName,
      detailUrl,
      logoUrl,
      board,
      status,
      openDate,
      closeDate,
      listingDate,
      openIso,
      closeIso,
      listingIso,
      priceBand: formatPriceBand(row['Issue Price (Rs.)']),
      lotSize: 0,
      minInvestment: '—',
      issueSize,
      issueSizeNum,
      pricingMethod,
      freshIssue,
      freshIssuePct,
      ofs,
      ofsPct,
      subscription: subTotal,
      subscriptionNum: subNum,
      subscriptionQib: subQib,
      subscriptionSnii: subSnii,
      subscriptionBnii: subBnii,
      subscriptionNii: subNii,
      subscriptionRetail: subRetail,
      subscriptionRetailNum: subRetailNum,
      subscriptionEmployee: subEmployee,
      subscriptionAsOn,
      applications,
      gmp: applications ? `${applications} bids` : exchange,
      registrar: leadManager || exchange,
      exchange,
      nseSymbol,
      highlight: [
        exchange,
        leadManager ? `Lead Manager: ${leadManager}` : '',
        applications ? `Applications: ${applications}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      issuePriceNum,
      listingOpenPrice,
      listingOpenGainPct,
      listingClosePrice,
      listingCloseGainPct,
      currentMarketPrice,
      currentGainPct,
      sortTime,
    };
  });

  const rank: Record<MergedLiveIpo['status'], number> = {
    open: 0,
    upcoming: 1,
    closed: 2,
    listed: 3,
  };

  merged.sort((a, b) => {
    if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
    if (a.status === 'upcoming') return a.sortTime - b.sortTime;
    return b.sortTime - a.sortTime;
  });

  const feed: CachedFeed = {
    fetchedAt: nowMs,
    asOf: now.toISOString().slice(0, 10),
    allIpos: merged,
    sources: [
      {
        title: 'Chittorgarh Live IPO Calendar (Mainboard & SME)',
        uri: 'https://www.chittorgarh.com/report/ipo-in-india-list-main-board-sme/82/',
      },
      {
        title: 'Chittorgarh Live IPO Subscription Status',
        uri: 'https://www.chittorgarh.com/report/ipo-subscription-status-live-bidding-data-bse-nse/21/',
      },
      {
        title: 'Chittorgarh IPO Listing Day Performance',
        uri: 'https://www.chittorgarh.com/report/ipo-performance-tracker-in-india/125/',
      },
    ],
  };

  cachedFeed = feed;
  return feed;
}

interface CardMetaItem {
  normName: string;
  name: string;
  slug: string;
  board: 'mainboard' | 'sme';
  status: 'open' | 'upcoming' | 'closed' | 'listed';
  logoUrl: string;
  lotSize: number;
  issueSize: string;
  issuePriceNum: number | null;
  registrar: string;
  gmp: number;
  gmpPercent: number;
  subNum: number | null;
  subQib: string;
  subNii: string;
  subRetail: string;
  subAsOn: string;
  ofsPct: number | null;
  freshIssuePct: number | null;
  listingOpenPrice: number | null;
  listingOpenGainPct: number | null;
  listingClosePrice: number | null;
  listingCloseGainPct: number | null;
  cmpPrice: number | null;
  cmpGainPct: number | null;
  priceBand: string;
  openIso: string;
  closeIso: string;
  allotmentIso?: string;
  listingIso: string;
  pe: number;
  upcomingTier?: 'confirmed' | 'shareholder' | 'sebi_approved' | '';
  sebiApprovalDate?: string;
  drhpDate?: string;
  shareholderParent?: string;
}

const SHAREHOLDER_PARENT_RULES: Array<{ re: RegExp; parent: string }> = [
  { re: /\b(mahanadi|south eastern|eastern|western|central|northern|bharat coking)\s+coalfields?\b|\bcmpdi\b|\bcentral mine planning\b/i, parent: 'Coal India Ltd.' },
  { re: /\bnlc india\b/i, parent: 'NLC India Ltd.' },
  { re: /\bjsw\s+(one|cement|energy|infra)/i, parent: 'JSW Steel Ltd.' },
  { re: /\bsbi\s+(funds|mutual|general|payment)/i, parent: 'State Bank of India (SBI)' },
  { re: /\b(jio platforms|reliance jio|reliance retail)\b/i, parent: 'Reliance Industries Ltd.' },
  { re: /\bhero\s+fincorp\b/i, parent: 'Hero MotoCorp Ltd.' },
  { re: /\bcanara\s+(hsbc|robeco)\b/i, parent: 'Canara Bank' },
  { re: /\bntpc\s+(green|renewable|vidyut)/i, parent: 'NTPC Ltd.' },
  { re: /\bongc\s+(green|petro|videsh)/i, parent: 'ONGC Ltd.' },
  { re: /\bhdfc\s+(credila|securities|ergo)\b/i, parent: 'HDFC Bank Ltd.' },
  { re: /\bicici\s+(direct|prudential amc|ventures)\b/i, parent: 'ICICI Bank Ltd.' },
  { re: /\btata\s+(capital|autocomp|play|passenger|electronics|digital)\b/i, parent: 'Tata Group (Check RHP Parent)' },
  { re: /\bgreaves\s+electric\b/i, parent: 'Greaves Cotton Ltd.' },
  { re: /\bprestige\s+hospitality\b/i, parent: 'Prestige Estates Projects' },
  { re: /\bbrigade\s+hotel\b/i, parent: 'Brigade Enterprises Ltd.' },
  { re: /\bsk\s+finance\b/i, parent: '' },
];

function detectShareholderParent(companyName: string): string {
  const s = String(companyName || '').trim();
  for (const rule of SHAREHOLDER_PARENT_RULES) {
    if (rule.parent && rule.re.test(s)) return rule.parent;
  }
  return '';
}

function parseChittorgarhShortDateMs(raw: string): number {
  const clean = stripHtml(raw).trim();
  if (!clean) return 0;
  const ts = Date.parse(clean);
  return Number.isFinite(ts) ? ts : 0;
}

function cleanUpcomingIssueSize(raw: string): string {
  const s = stripHtml(raw).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const rsMatches = [...s.matchAll(/Rs\.?\s*([\d,]+(?:\.\d+)?)\s*cr/gi)];
  if (rsMatches.length) {
    const total = rsMatches.reduce((acc, m) => acc + (parseFloat(m[1].replace(/,/g, '')) || 0), 0);
    if (total > 0) return `₹${Math.round(total).toLocaleString('en-IN')} Cr`;
  }
  return '';
}

let cachedCardsMeta: { fetchedAt: number; items: CardMetaItem[] } | null = null;

function normIpoKey(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/['’`]/g, '')
    .replace(
      /\b(and|the|of|for|limited|ltd|private|pvt|india|indian|ipo|sme|industries|industry|enterprises|enterprise|technologies|technology|tech|services|service|solutions|solution|corp|corporation|company|co|infra|infrastructure|engineering|engg)\b/g,
      ' '
    )
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

async function fetchInvestorGainGmpRows(): Promise<Record<string, unknown>[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch('https://www.investorgain.com/report/ipo-gmp-live/331/', {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) return [];
    const html = await res.text();
    const chunks: string[] = [];
    const re = /self\.__next_f\.push\(\[1,("((?:\\.|[^"\\])*)")\]\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) {
      try {
        chunks.push(JSON.parse(m[1]));
      } catch {
        // ignore malformed chunk
      }
    }
    const full = chunks.join('');
    const idx = full.indexOf('"reportTableData":[');
    if (idx === -1) return [];
    const arrStart = full.indexOf('[', idx);
    let depth = 0;
    let end = -1;
    let inStr = false;
    let esc = false;
    for (let i = arrStart; i < full.length; i++) {
      const ch = full[i];
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === '\\') {
        esc = true;
        continue;
      }
      if (ch === '"') {
        inStr = !inStr;
        continue;
      }
      if (!inStr) {
        if (ch === '[') depth++;
        else if (ch === ']') {
          depth--;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
    }
    if (end === -1) return [];
    const parsed = JSON.parse(full.slice(arrStart, end));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function getHdIpoCardsMeta(forceRefresh = false): Promise<CardMetaItem[]> {
  const nowMs = Date.now();
  if (!forceRefresh && cachedCardsMeta && nowMs - cachedCardsMeta.fetchedAt < LIVE_CACHE_TTL_MS) {
    return cachedCardsMeta.items;
  }

  const { month, year, fy } = getIndianFyParams(new Date());
  const baseUrl = 'https://webnodejs.chittorgarh.com/cloud/report/data-read';
  const [feedResult, gmpRows, mainUpcomingRows, smeUpcomingRows] = await Promise.all([
    getLiveChittorgarhFeed(forceRefresh).catch(() => null),
    fetchInvestorGainGmpRows(),
    fetchJsonSafe(`${baseUrl}/158/1/${month}/${year}/${fy}/0/all/0`),
    fetchJsonSafe(`${baseUrl}/154/1/${month}/${year}/${fy}/0/all/0`),
  ]);

  const byKey = new Map<string, CardMetaItem>();

  if (feedResult && Array.isArray(feedResult.allIpos)) {
    for (const ipo of feedResult.allIpos) {
      const key = normIpoKey(ipo.companyName);
      if (!key) continue;
      const shParent = detectShareholderParent(ipo.companyName);
      byKey.set(key, {
        normName: key,
        name: ipo.companyName,
        slug: ipo.slug,
        board: ipo.board,
        status: ipo.status,
        logoUrl: ipo.logoUrl || '',
        lotSize: ipo.lotSize || 0,
        issueSize: ipo.issueSize && ipo.issueSize !== 'TBA' ? ipo.issueSize : '',
        issuePriceNum: ipo.issuePriceNum ?? null,
        registrar: ipo.registrar || 'NSE / BSE',
        gmp: 0,
        gmpPercent: 0,
        subNum: ipo.subscriptionNum,
        subQib: ipo.subscriptionQib && ipo.subscriptionQib !== '—' ? ipo.subscriptionQib : '',
        subNii: ipo.subscriptionNii && ipo.subscriptionNii !== '—' ? ipo.subscriptionNii : '',
        subRetail: ipo.subscriptionRetail && ipo.subscriptionRetail !== '—' ? ipo.subscriptionRetail : '',
        subAsOn: ipo.subscriptionAsOn || '',
        ofsPct: ipo.ofsPct ?? null,
        freshIssuePct: ipo.freshIssuePct ?? null,
        listingOpenPrice: ipo.listingOpenPrice ?? null,
        listingOpenGainPct: ipo.listingOpenGainPct ?? null,
        listingClosePrice: ipo.listingClosePrice ?? null,
        listingCloseGainPct: ipo.listingCloseGainPct ?? null,
        cmpPrice: parseNumberOrNull(ipo.currentMarketPrice),
        cmpGainPct: ipo.currentGainPct ?? null,
        priceBand: ipo.priceBand && ipo.priceBand !== 'TBA' ? ipo.priceBand : '',
        openIso: ipo.openIso || '',
        closeIso: ipo.closeIso || '',
        listingIso: ipo.listingIso || '',
        pe: 0,
        upcomingTier: ipo.status === 'upcoming' ? 'confirmed' : '',
        shareholderParent: shParent,
      });
    }
  }

  for (const row of gmpRows) {
    const rawName = String(row['~ipo_name'] || '').trim();
    const key = normIpoKey(rawName);
    if (!key) continue;

    const gmpClean = String(row['GMP'] || '')
      .replace(/&#8377;/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const gmpMatch = gmpClean.match(/(-?\d+(?:\.\d+)?)\s*\(\s*(-?\d+(?:\.\d+)?)%\s*\)/);
    const gmpVal = gmpMatch ? Number(gmpMatch[1]) : 0;
    const gmpPctRaw = parseNumberOrNull(row['~gmp_percent_calc']);
    const gmpPct = gmpPctRaw !== null ? gmpPctRaw : gmpMatch ? Number(gmpMatch[2]) : 0;

    const lotVal = Number(String(row['Lot'] || '0').replace(/\D/g, '')) || 0;
    const sizeClean = String(row['IPO Size'] || '')
      .replace(/&#8377;/g, '')
      .replace(/<[^>]+>/g, '')
      .trim();
    const subClean = String(row['Sub'] || '').replace(/<[^>]+>/g, '').replace(/[xX]/g, '').trim();
    const subVal = parseNumberOrNull(subClean);
    const peVal = parseNumberOrNull(row['~P/E']) ?? 0;
    const openIso = toIsoDateOnly(row['~Srt_Open']);
    const closeIso = toIsoDateOnly(row['~Srt_Close']);
    const allotmentIso = toIsoDateOnly(row['~Srt_BoA_Dt'] || row['~Str_BoA_Dt'] || row['BoA Dt'] || row['~BoA_Dt']);
    const listingIso = toIsoDateOnly(row['~Str_Listing']);
    const igCat = String(row['~IPO_Category'] || '').toLowerCase();
    const igBoard: 'mainboard' | 'sme' = igCat.includes('sme') ? 'sme' : 'mainboard';

    let existing = byKey.get(key);
    if (!existing) {
      // Fuzzy prefix match against Chittorgarh entries so logoUrl merges even if suffixes differ
      for (const [ck, cv] of byKey.entries()) {
        if (ck.startsWith(key) || key.startsWith(ck)) {
          existing = cv;
          break;
        }
      }
    }

    const listedAtMatch = String(row['GMP'] || '').match(/L@\s*(?:&#8377;|₹)?\s*(\d+(?:\.\d+)?)/i);
    const listedAtVal = listedAtMatch ? Number(listedAtMatch[1]) : null;
    const priceNumIg = parseNumberOrNull(row['Price (₹)']);
    const listedAtPct =
      listedAtVal !== null && priceNumIg !== null && priceNumIg > 0
        ? Number((((listedAtVal - priceNumIg) / priceNumIg) * 100).toFixed(2))
        : null;

    if (existing) {
      if (lotVal > 0) existing.lotSize = lotVal;
      if (sizeClean && !existing.issueSize) existing.issueSize = sizeClean;
      if (Number.isFinite(gmpVal)) existing.gmp = gmpVal;
      if (Number.isFinite(gmpPct)) existing.gmpPercent = gmpPct;
      if (subVal !== null && (existing.subNum === null || subVal > existing.subNum)) {
        existing.subNum = subVal;
      }
      if (peVal > 0) existing.pe = peVal;
      if (openIso && !existing.openIso) existing.openIso = openIso;
      if (closeIso && !existing.closeIso) existing.closeIso = closeIso;
      if (allotmentIso && !existing.allotmentIso) existing.allotmentIso = allotmentIso;
      if (listingIso && !existing.listingIso) existing.listingIso = listingIso;
      if (listedAtVal !== null && existing.listingOpenPrice === null) {
        existing.listingOpenPrice = listedAtVal;
        existing.listingOpenGainPct = listedAtPct;
      }
    } else {
      const todayIso = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      let igStatus: 'open' | 'upcoming' | 'closed' | 'listed' = 'closed';
      if (listedAtVal !== null) igStatus = 'listed';
      else if (openIso && closeIso && openIso <= todayIso && todayIso <= closeIso) igStatus = 'open';
      else if (openIso && openIso > todayIso) igStatus = 'upcoming';
      else if (!openIso && !closeIso) igStatus = 'upcoming';

      byKey.set(key, {
        normName: key,
        name: rawName,
        slug: String(row['~urlrewrite_folder_name'] || '').replace(/^\/gmp\/|\/$/g, ''),
        board: igBoard,
        status: igStatus,
        logoUrl: '',
        lotSize: lotVal,
        issueSize: sizeClean,
        issuePriceNum: priceNumIg,
        registrar: 'NSE / BSE',
        gmp: Number.isFinite(gmpVal) ? gmpVal : 0,
        gmpPercent: Number.isFinite(gmpPct) ? gmpPct : 0,
        subNum: subVal,
        subQib: '',
        subNii: '',
        subRetail: '',
        subAsOn: '',
        ofsPct: null,
        freshIssuePct: null,
        listingOpenPrice: listedAtVal,
        listingOpenGainPct: listedAtPct,
        listingClosePrice: null,
        listingCloseGainPct: null,
        cmpPrice: null,
        cmpGainPct: null,
        priceBand: row['Price (₹)'] ? `₹${String(row['Price (₹)']).trim()}` : '',
        openIso,
        closeIso,
        allotmentIso,
        listingIso,
        pe: peVal,
        upcomingTier: igStatus === 'upcoming' && openIso ? 'confirmed' : '',
        shareholderParent: detectShareholderParent(rawName),
      });
    }
  }

  // Merge Curated High-Chance Upcoming IPOs (Shareholder Quota + Latest SEBI Approved Mainboard & SME)
  const mergeCuratedUpcoming = (rows: Record<string, unknown>[], board: 'mainboard' | 'sme', maxApproved: number) => {
    const parsed = rows
      .map((r) => {
        const name = stripHtml(r['Company']).trim();
        const statusStr = stripHtml(r['Status']).trim();
        const apprStr = stripHtml(r['Approval Date']).trim();
        const drhpStr = stripHtml(r['DRHP Filing Date']).trim();
        const isApproved = /approval received/i.test(statusStr);
        const apprMs = parseChittorgarhShortDateMs(apprStr);
        const drhpMs = parseChittorgarhShortDateMs(drhpStr);
        const shParent = detectShareholderParent(name);
        const issueSize = cleanUpcomingIssueSize(String(r['Estimated Issue Size'] || ''));
        const rawImg = String(r['~compare_image'] || '').trim();
        const logoUrl = /^https?:\/\//i.test(rawImg) ? rawImg : '';
        const slug = String(r['~URLRewrite_Folder_Name'] || '').trim().toLowerCase();
        return { name, isApproved, apprStr, drhpStr, apprMs, drhpMs, shParent, issueSize, logoUrl, slug };
      })
      .filter((x) => x.name.length > 2);

    const shareholderRows = parsed.filter((x) => Boolean(x.shParent));
    const approvedRows = parsed
      .filter((x) => x.isApproved)
      .sort((a, b) => (b.apprMs || b.drhpMs) - (a.apprMs || a.drhpMs))
      .slice(0, maxApproved);

    const selected = [...shareholderRows, ...approvedRows];
    for (const item of selected) {
      const key = normIpoKey(item.name);
      if (!key) continue;
      const existing = byKey.get(key);
      const tier: 'shareholder' | 'sebi_approved' = item.shParent ? 'shareholder' : 'sebi_approved';
      if (existing) {
        if (item.shParent && !existing.shareholderParent) existing.shareholderParent = item.shParent;
        if (item.apprStr && !existing.sebiApprovalDate) existing.sebiApprovalDate = item.apprStr;
        if (item.drhpStr && !existing.drhpDate) existing.drhpDate = item.drhpStr;
        if (item.issueSize && !existing.issueSize) existing.issueSize = item.issueSize;
        if (item.logoUrl && !existing.logoUrl) existing.logoUrl = item.logoUrl;
        if (item.slug && (!existing.slug || existing.slug === key)) existing.slug = item.slug;
        if (existing.status === 'upcoming' && !existing.upcomingTier) existing.upcomingTier = tier;
      } else {
        byKey.set(key, {
          normName: key,
          name: item.name,
          slug: item.slug || key,
          board,
          status: 'upcoming',
          logoUrl: item.logoUrl,
          lotSize: 0,
          issueSize: item.issueSize,
          issuePriceNum: null,
          registrar: 'NSE / BSE',
          gmp: 0,
          gmpPercent: 0,
          subNum: null,
          subQib: '',
          subNii: '',
          subRetail: '',
          subAsOn: '',
          ofsPct: null,
          freshIssuePct: null,
          listingOpenPrice: null,
          listingOpenGainPct: null,
          listingClosePrice: null,
          listingCloseGainPct: null,
          cmpPrice: null,
          cmpGainPct: null,
          priceBand: '',
          openIso: '',
          closeIso: '',
          listingIso: '',
          pe: 0,
          upcomingTier: tier,
          sebiApprovalDate: item.apprStr || '',
          drhpDate: item.drhpStr || '',
          shareholderParent: item.shParent || '',
        });
      }
    }
  };

  mergeCuratedUpcoming(mainUpcomingRows, 'mainboard', 18);
  mergeCuratedUpcoming(smeUpcomingRows, 'sme', 6);

  const items = Array.from(byKey.values());
  cachedCardsMeta = { fetchedAt: nowMs, items };
  return items;
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractGroundingSources(response: unknown): GroundingSource[] {
  const resp = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
  };
  const chunks = resp?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title || uri || 'Source';
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      sources.push({ title, uri });
    }
  }
  return sources.slice(0, 8);
}

function extractJsonBlock(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/manifest.json', (_req, res) => {
    const prodFile = path.resolve(__dirname, 'dist', 'manifest.json');
    const devFile = path.resolve(__dirname, 'public', 'manifest.json');
    const target = fs.existsSync(prodFile) ? prodFile : devFile;
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(target);
  });

  app.get('/sw.js', (_req, res) => {
    const prodFile = path.resolve(__dirname, 'dist', 'sw.js');
    const devFile = path.resolve(__dirname, 'public', 'sw.js');
    const target = fs.existsSync(prodFile) ? prodFile : devFile;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(target);
  });

  const findLocalBaseApk = (): string | null => {
    const candidates = [
      path.resolve(__dirname, 'dist', 'base.apk'),
      path.resolve(__dirname, 'public', 'base.apk'),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        try {
          const st = fs.statSync(p);
          if (st.isFile() && st.size > 10000) return p;
        } catch {
          // ignore
        }
      }
    }
    return null;
  };

  const normalizeDirectApkUrl = (raw: string): string | null => {
    const trimmed = String(raw || '').trim();
    if (!/^https:\/\/.+/i.test(trimmed)) return null;
    try {
      const u = new URL(trimmed);
      const host = u.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.endsWith('.local') ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return null;
      }
      // Auto-convert Google Drive share links to direct binary download URL
      if (host === 'drive.google.com') {
        const m1 = u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
        const fileId = (m1 && m1[1]) || u.searchParams.get('id');
        if (fileId) {
          return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
        }
      }
      // Auto-convert Dropbox preview links to direct binary download URL
      if (host.endsWith('dropbox.com')) {
        u.searchParams.set('dl', '1');
        return u.toString();
      }
      return u.toString();
    } catch {
      return null;
    }
  };

  const HOSTED_APK_VERSION = 'v1.4';

  app.get('/api/hdipo/apk-status', (_req, res) => {
    const localApk = findLocalBaseApk();
    if (localApk) {
      const st = fs.statSync(localApk);
      res.json({ ok: true, hasLocalApk: true, sizeBytes: st.size, fileName: 'base.apk', version: HOSTED_APK_VERSION });
      return;
    }
    res.json({ ok: true, hasLocalApk: false, sizeBytes: 0, fileName: 'base.apk', version: HOSTED_APK_VERSION });
  });

  const handleBaseApkDownload = async (req: express.Request, res: express.Response) => {
    const rawVer = typeof req.query.v === 'string' && req.query.v.trim() ? req.query.v.trim() : HOSTED_APK_VERSION;
    const safeVer = rawVer.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24) || HOSTED_APK_VERSION;
    const downloadFileName = `HD-IPO-${safeVer}-base.apk`;

    const localApk = findLocalBaseApk();
    if (localApk) {
      const st = fs.statSync(localApk);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadFileName}"`);
      res.setHeader('Content-Length', String(st.size));
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(localApk).pipe(res);
      return;
    }

    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const directUrl = normalizeDirectApkUrl(rawUrl);
    if (!directUrl) {
      res.status(404).send('APK file abhi upload nahi hui hai. App Settings ya Chrome Install App use karein.');
      return;
    }

    try {
      const upstream = await fetch(directUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) HD-IPO-Downloader/1.0' },
      });
      if (!upstream.ok || !upstream.body) {
        res.redirect(302, directUrl);
        return;
      }

      const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        // Upstream returned a confirmation/share HTML page rather than raw APK bytes — hand off to browser directly
        res.redirect(302, directUrl);
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      // Verify standard APK/ZIP magic header (PK\x03\x04) so a corrupt HTML file is never saved as .apk
      const isValidApkZip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
      if (!isValidApkZip) {
        res.redirect(302, directUrl);
        return;
      }

      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadFileName}"`);
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf);
    } catch {
      res.redirect(302, directUrl);
    }
  };

  app.get('/api/download/base.apk', handleBaseApkDownload);
  app.get('/base.apk', handleBaseApkDownload);

  const OWNER_EMAIL = 'prajapatih000@gmail.com';
  const readFirebaseApiKey = (): string => {
    try {
      const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
      if (!fs.existsSync(cfgPath)) return '';
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
      return String(parsed.apiKey || '').trim();
    } catch {
      return '';
    }
  };

  const verifyOwnerFirebaseToken = async (idToken: string): Promise<boolean> => {
    const apiKey = readFirebaseApiKey();
    if (!apiKey || !idToken) return false;
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!resp.ok) return false;
      const data = (await resp.json()) as {
        users?: Array<{ email?: string; emailVerified?: boolean }>;
      };
      const user = data.users?.[0];
      return Boolean(
        user &&
          user.emailVerified === true &&
          String(user.email || '').toLowerCase() === OWNER_EMAIL
      );
    } catch {
      return false;
    }
  };

  // Owner-only direct base.apk upload: validates real signed APK zip + AndroidManifest.xml and hosts it immediately
  app.post(
    '/api/hdipo/upload-apk',
    express.raw({ type: '*/*', limit: '45mb' }),
    async (req, res) => {
      const authHeader = String(req.headers.authorization || '');
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const isOwner = await verifyOwnerFirebaseToken(token);
      if (!isOwner) {
        res.status(403).json({
          ok: false,
          error: 'Sirf App Owner account se hi base.apk upload kar sakte hain.',
        });
        return;
      }

      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length < 1024) {
        res.status(400).json({ ok: false, error: 'APK file khali ya invalid hai.' });
        return;
      }

      // Verify ZIP magic header (PK\x03\x04) and presence of AndroidManifest.xml inside APK
      const isZip = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
      const hasManifest = buf.includes(Buffer.from('AndroidManifest.xml', 'utf8'));
      if (!isZip || !hasManifest) {
        res.status(400).json({
          ok: false,
          error: 'Ye valid Android .apk file nahi lag rahi (AndroidManifest.xml missing). Asli signed base.apk upload karein.',
        });
        return;
      }

      try {
        const publicApkPath = path.join(__dirname, 'public', 'base.apk');
        fs.writeFileSync(publicApkPath, buf);
        const distDir = path.join(__dirname, 'dist');
        if (fs.existsSync(distDir)) {
          fs.writeFileSync(path.join(distDir, 'base.apk'), buf);
        }
        res.json({ ok: true, sizeBytes: buf.length, fileName: 'base.apk' });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'APK file save karne mein error aayi.',
        });
      }
    }
  );

  // Ready-to-Build Android Native WebView + GitHub Actions Auto-APK Project ZIP
  app.get('/api/download/android-project.zip', (req, res) => {
    const rawVer = typeof req.query.v === 'string' ? req.query.v.trim() : 'v1.0';
    const safeVer = rawVer.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24) || 'v1.0';
    const rawUrl = typeof req.query.appUrl === 'string' ? req.query.appUrl.trim() : '';

    let appUrl = '';
    if (rawUrl && /^https:\/\/[a-z0-9.-]+/i.test(rawUrl)) {
      appUrl = rawUrl.replace(/^https:\/\/ais-dev-/i, 'https://ais-pre-');
    } else {
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      appUrl = host
        ? `${proto}://${host}`.replace(/^https:\/\/ais-dev-/i, 'https://ais-pre-')
        : 'https://ais-pre-kagvgilpqnpwpkaqi7qqki-273113077839.asia-northeast1.run.app';
    }

    try {
      const zipBuf = buildHdIpoAndroidProjectZip({
        appUrl,
        versionName: safeVer,
        publicDir: path.join(__dirname, 'public'),
      });
      const fileName = `HD-IPO-${safeVer}-Android-APK-Project.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Length', String(zipBuf.length));
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuf);
    } catch (err) {
      res.status(500).send(err instanceof Error ? err.message : 'Android APK project build error.');
    }
  });

  // Real-time 3-Year RHP Financials + Business Strength vs Market Demand Analysis for HD IPO
  app.get('/api/hdipo/financials', async (req, res) => {
    const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    const slug = typeof req.query.slug === 'string' ? req.query.slug.trim() : '';
    if (!name && !slug) {
      res.status(400).json({ found: false, error: 'Missing IPO name or slug.' });
      return;
    }
    try {
      const report = await fetchIpoFinancialsReport(name, slug);
      if (!report) {
        res.status(404).json({
          found: false,
          error: 'Is IPO ka 3-year RHP financial table abhi exchange directory mein available nahi hai.',
        });
        return;
      }
      res.json(report);
    } catch (err) {
      console.error('HD IPO financials error:', err);
      res.status(502).json({
        found: false,
        error: 'Financial data load nahi ho saka. Thodi der baad dobara try karein.',
      });
    }
  });

  // Live NSE/BSE OHLCV + Intraday 5m VWAP + Volume Strength for 2-Stage Post-Listing Strategy
  const marketQuoteCache = new Map<string, { fetchedAt: number; data: Record<string, unknown> }>();
  const MARKET_QUOTE_TTL_MS = 60 * 1000;

  async function resolveIndianYahooSymbol(symbol: string, name: string, board: string): Promise<string[]> {
    const candidates: string[] = [];
    const cleanSym = symbol.toUpperCase().replace(/[^A-Z0-9&-]/g, '').trim();
    const prefSuffix = board === 'sme' ? ['.NS', '.BO'] : ['.NS', '.BO'];
    if (cleanSym && cleanSym.length >= 2 && cleanSym.length <= 20) {
      for (const sfx of prefSuffix) candidates.push(`${cleanSym}${sfx}`);
    }
    const cleanQuery = name
      .replace(/\b(ipo|limited|ltd\.?|india|private|pvt\.?|sme)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanQuery.length >= 3) {
      try {
        const searchUrl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(cleanQuery)}&quotesCount=6&newsCount=0`;
        const sr = await fetch(searchUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HDIPO/1.4)' },
          signal: AbortSignal.timeout(4500),
        });
        if (sr.ok) {
          const sj = (await sr.json()) as {
            quotes?: Array<{ symbol?: string; exchange?: string; quoteType?: string; shortname?: string }>;
          };
          const indian = (sj.quotes || []).filter(
            (q) =>
              q.symbol &&
              (q.symbol.endsWith('.NS') || q.symbol.endsWith('.BO')) &&
              (!q.quoteType || q.quoteType === 'EQUITY')
          );
          for (const q of indian) {
            if (q.symbol && !candidates.includes(q.symbol)) candidates.push(q.symbol);
          }
        }
      } catch {
        // ignore search failure and try direct symbol candidates
      }
    }
    return candidates.slice(0, 4);
  }

  async function fetchYahooQuoteBundle(ticker: string, listingIso: string): Promise<Record<string, unknown> | null> {
    const headers = { 'User-Agent': 'Mozilla/5.0 (compatible; HDIPO/1.4)' };
    const [intraRes, dailyRes] = await Promise.all([
      fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=5m&range=1d`, {
        headers,
        signal: AbortSignal.timeout(5000),
      }).catch(() => null),
      fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1mo`, {
        headers,
        signal: AbortSignal.timeout(5000),
      }).catch(() => null),
    ]);

    let intraJson: any = null;
    let dailyJson: any = null;
    if (intraRes && intraRes.ok) intraJson = await intraRes.json().catch(() => null);
    if (dailyRes && dailyRes.ok) dailyJson = await dailyRes.json().catch(() => null);

    const intraResult = intraJson?.chart?.result?.[0];
    const dailyResult = dailyJson?.chart?.result?.[0];
    if (!intraResult && !dailyResult) return null;

    // 1. Intraday 5m true VWAP + session OHLCV
    let vwap: number | null = null;
    let open: number | null = null;
    let high: number | null = null;
    let low: number | null = null;
    let close: number | null = null;
    let volume: number | null = null;
    let sessionDate = '';

    if (intraResult) {
      const meta = intraResult.meta || {};
      const q = intraResult.indicators?.quote?.[0] || {};
      const ts: number[] = Array.isArray(intraResult.timestamp) ? intraResult.timestamp : [];
      let pvSum = 0;
      let volSum = 0;
      let firstOpen: number | null = null;
      let lastClose: number | null = null;
      let maxH: number | null = null;
      let minL: number | null = null;

      for (let i = 0; i < ts.length; i++) {
        const o = q.open?.[i];
        const h = q.high?.[i];
        const l = q.low?.[i];
        const c = q.close?.[i];
        const v = q.volume?.[i];
        if (firstOpen === null && typeof o === 'number' && Number.isFinite(o) && o > 0) firstOpen = o;
        if (typeof h === 'number' && Number.isFinite(h) && h > 0) maxH = maxH === null ? h : Math.max(maxH, h);
        if (typeof l === 'number' && Number.isFinite(l) && l > 0) minL = minL === null ? l : Math.min(minL, l);
        if (typeof c === 'number' && Number.isFinite(c) && c > 0) lastClose = c;
        if (
          typeof h === 'number' &&
          typeof l === 'number' &&
          typeof c === 'number' &&
          typeof v === 'number' &&
          v > 0
        ) {
          pvSum += ((h + l + c) / 3) * v;
          volSum += v;
        }
      }
      if (volSum > 0) vwap = Number((pvSum / volSum).toFixed(2));
      open = firstOpen ?? (typeof meta.chartPreviousClose === 'number' ? meta.chartPreviousClose : null);
      high = typeof meta.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0 ? meta.regularMarketDayHigh : maxH;
      low = typeof meta.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0 ? meta.regularMarketDayLow : minL;
      close = typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : lastClose;
      volume = typeof meta.regularMarketVolume === 'number' && meta.regularMarketVolume > 0 ? meta.regularMarketVolume : (volSum > 0 ? volSum : null);
      if (ts.length > 0) {
        sessionDate = new Date(ts[ts.length - 1] * 1000 + 5.5 * 3600000).toISOString().slice(0, 10);
      }
    }

    // 2. Daily 1mo candles -> avgVolume, fallback OHLC, and listing day candle if available
    let avgVolume: number | null = null;
    let listingDayOhlc: Record<string, unknown> | null = null;
    if (dailyResult) {
      const dq = dailyResult.indicators?.quote?.[0] || {};
      const dts: number[] = Array.isArray(dailyResult.timestamp) ? dailyResult.timestamp : [];
      const validVols: number[] = [];
      let lastValidIdx = -1;

      for (let i = 0; i < dts.length; i++) {
        const o = dq.open?.[i];
        const h = dq.high?.[i];
        const l = dq.low?.[i];
        const c = dq.close?.[i];
        const v = dq.volume?.[i];
        if (typeof o === 'number' && typeof h === 'number' && typeof l === 'number' && typeof c === 'number' && o > 0 && h > 0 && l > 0 && c > 0) {
          lastValidIdx = i;
          if (typeof v === 'number' && v > 0) validVols.push(v);
          const dIso = new Date(dts[i] * 1000 + 5.5 * 3600000).toISOString().slice(0, 10);
          if (listingIso && dIso === listingIso) {
            listingDayOhlc = {
              date: dIso,
              open: Number(o.toFixed(2)),
              high: Number(h.toFixed(2)),
              low: Number(l.toFixed(2)),
              close: Number(c.toFixed(2)),
              volume: typeof v === 'number' && v > 0 ? Math.round(v) : null,
            };
          }
        }
      }
      if (validVols.length >= 2) {
        const prior = validVols.slice(0, -1);
        avgVolume = Math.round(prior.reduce((a, b) => a + b, 0) / prior.length);
      } else if (validVols.length === 1) {
        avgVolume = Math.round(validVols[0]);
      }

      if (lastValidIdx >= 0 && (open === null || high === null || low === null || close === null)) {
        open = open ?? Number(dq.open[lastValidIdx].toFixed(2));
        high = high ?? Number(dq.high[lastValidIdx].toFixed(2));
        low = low ?? Number(dq.low[lastValidIdx].toFixed(2));
        close = close ?? Number(dq.close[lastValidIdx].toFixed(2));
        if (volume === null && typeof dq.volume?.[lastValidIdx] === 'number') {
          volume = Math.round(dq.volume[lastValidIdx]);
        }
        if (!sessionDate) {
          sessionDate = new Date(dts[lastValidIdx] * 1000 + 5.5 * 3600000).toISOString().slice(0, 10);
        }
      }
    }

    if (open === null || high === null || low === null || close === null) return null;
    const roundedOpen = Number(open.toFixed(2));
    const roundedHigh = Number(high.toFixed(2));
    const roundedLow = Number(low.toFixed(2));
    const roundedClose = Number(close.toFixed(2));
    const effectiveVwap = vwap ?? Number(((roundedHigh + roundedLow + roundedClose) / 3).toFixed(2));
    const volumeRatio =
      volume && avgVolume && avgVolume > 0 ? Number((volume / avgVolume).toFixed(2)) : null;

    return {
      found: true,
      exchangeSymbol: ticker,
      open: roundedOpen,
      high: roundedHigh,
      low: roundedLow,
      close: roundedClose,
      vwap: effectiveVwap,
      vwapExact: vwap !== null,
      volume: volume ? Math.round(volume) : null,
      avgVolume,
      volumeRatio,
      sessionDate,
      listingDayOhlc,
      source: ticker.endsWith('.BO') ? 'BSE Live OHLCV' : 'NSE Live OHLCV',
    };
  }

  app.get('/api/hdipo/market-quote', async (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim().slice(0, 24) : '';
    const name = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 100) : '';
    const board = typeof req.query.board === 'string' ? req.query.board.trim().toLowerCase() : 'mainboard';
    const listingIso = typeof req.query.listingIso === 'string' ? req.query.listingIso.trim().slice(0, 10) : '';

    if (!symbol && !name) {
      res.status(400).json({ found: false, error: 'Missing symbol or name' });
      return;
    }

    const cacheKey = `${symbol.toUpperCase()}|${name.toLowerCase()}|${listingIso}`;
    const cached = marketQuoteCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < MARKET_QUOTE_TTL_MS) {
      res.json(cached.data);
      return;
    }

    try {
      const tickers = await resolveIndianYahooSymbol(symbol, name, board);
      for (const ticker of tickers) {
        const quote = await fetchYahooQuoteBundle(ticker, listingIso);
        if (quote && quote.found) {
          marketQuoteCache.set(cacheKey, { fetchedAt: Date.now(), data: quote });
          res.json(quote);
          return;
        }
      }
      const notFound = { found: false };
      marketQuoteCache.set(cacheKey, { fetchedAt: Date.now(), data: notFound });
      res.json(notFound);
    } catch (err) {
      console.error('HD IPO market-quote error:', err);
      res.json({ found: false });
    }
  });

  // Live Card Enrichment (Company Logos + Live GMP + Lot Size + Issue Size)
  app.get('/api/hdipo/cards-meta', async (req, res) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    try {
      const items = await getHdIpoCardsMeta(force);
      res.json({ ok: true, count: items.length, items });
    } catch (err) {
      console.error('HD IPO cards-meta error:', err);
      res.json({ ok: false, count: 0, items: [] });
    }
  });

  // Live Indian IPO Feed (direct real-time NSE/BSE Mainboard & SME data + live subscription + listing performance)
  app.get('/api/ipo/live', async (req, res) => {
    const category =
      typeof req.query.category === 'string' ? req.query.category.toLowerCase() : 'all';
    const force = req.query.force === '1' || req.query.force === 'true';

    try {
      const feed = await getLiveChittorgarhFeed(force);
      const filtered =
        category === 'mainboard'
          ? feed.allIpos.filter((i) => i.board === 'mainboard')
          : category === 'sme'
          ? feed.allIpos.filter((i) => i.board === 'sme')
          : feed.allIpos;

      const openCount = filtered.filter((i) => i.status === 'open').length;
      const upcomingCount = filtered.filter((i) => i.status === 'upcoming').length;

      const activeAndRecent = [
        ...filtered.filter((i) => i.status === 'open' || i.status === 'upcoming'),
        ...filtered.filter((i) => i.status === 'closed' || i.status === 'listed').slice(0, 40),
      ];

      const listedPerformance = filtered
        .filter((i) => i.status === 'listed' && i.listingClosePrice !== null)
        .slice(0, 40);

      // Compute real KPIs
      const withSub = activeAndRecent.filter((i) => i.subscriptionNum !== null && i.subscriptionNum > 0);
      const topSub = withSub.sort((a, b) => (b.subscriptionNum ?? 0) - (a.subscriptionNum ?? 0))[0];

      const gainsForAvg = listedPerformance
        .slice(0, 20)
        .map((i) => i.listingCloseGainPct)
        .filter((v): v is number => v !== null && Number.isFinite(v));
      const avgListingGainPct =
        gainsForAvg.length > 0
          ? Number((gainsForAvg.reduce((a, b) => a + b, 0) / gainsForAvg.length).toFixed(1))
          : null;

      res.json({
        asOf: feed.asOf,
        marketSummary: `${openCount} IPO${openCount === 1 ? '' : 's'} currently open for bidding and ${upcomingCount} upcoming across NSE/BSE.`,
        metrics: {
          openCount,
          upcomingCount,
          listedCount: listedPerformance.length,
          topSubscribedName: topSub ? topSub.companyName : '—',
          topSubscribedValue: topSub ? topSub.subscription : '—',
          avgListingGainPct,
        },
        ipos: activeAndRecent,
        listedPerformance,
        sources: feed.sources,
        fetchedAt: new Date(feed.fetchedAt).toISOString(),
      });
    } catch (error) {
      console.error('Live IPO feed error:', error);
      const message =
        error instanceof Error ? error.message : 'Unable to fetch live IPO data right now.';
      res.status(502).json({ error: message });
    }
  });

  // Live IPO Lookup: checks live Chittorgarh directory first (instant, zero quota), falls back to Gemini Search Grounding only if not found
  app.post('/api/ipo/lookup', async (req, res) => {
    const queryText =
      typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 120) : '';
    if (!queryText) {
      res.status(400).json({ error: 'Please enter an IPO name to look up.' });
      return;
    }

    try {
      const feed = await getLiveChittorgarhFeed(false);
      const qLower = queryText.toLowerCase();
      const match =
        feed.allIpos.find((i) => i.companyName.toLowerCase() === qLower) ||
        feed.allIpos.find((i) => i.companyName.toLowerCase().includes(qLower)) ||
        feed.allIpos.find((i) => i.slug.includes(qLower.replace(/\s+/g, '-')));

      if (match) {
        res.json({
          ipo: {
            companyName: match.companyName,
            board: match.board,
            status: match.status,
            openDate: match.openDate,
            closeDate: match.closeDate,
            allotmentDate: 'Check registrar after close',
            listingDate: match.listingDate,
            priceBand: match.priceBand,
            lotSize: match.lotSize,
            minInvestment: match.minInvestment,
            issueSize: match.issueSize,
            gmp: match.gmp,
            subscriptionTotal: match.subscription,
            subscriptionQib: match.subscriptionQib,
            subscriptionNii: match.subscriptionNii,
            subscriptionRetail: match.subscriptionRetail,
            registrar: match.registrar,
            overview: `${match.companyName} is a ${
              match.board === 'sme' ? 'SME' : 'Mainboard'
            } IPO (${match.exchange}, ${match.pricingMethod}) with total issue size ${match.issueSize} (Fresh: ${match.freshIssue}, OFS: ${match.ofs}) and price band ${
              match.priceBand
            }.${match.applications ? ` Total applications received: ${match.applications}.` : ''}${
              match.listingClosePrice !== null
                ? ` Listed at ₹${match.listingOpenPrice ?? match.listingClosePrice} (Day close: ₹${match.listingClosePrice}, ${match.listingCloseGainPct ?? 0}%).`
                : ''
            }`,
          },
          sources: [
            ...(match.detailUrl
              ? [{ title: `${match.companyName} — Live IPO Details`, uri: match.detailUrl }]
              : []),
            ...feed.sources,
          ],
          fetchedAt: new Date(feed.fetchedAt).toISOString(),
        });
        return;
      }

      const ai = getAiClient();
      if (!ai) {
        res.status(404).json({
          error: `No live IPO matching "${queryText}" was found in the current NSE/BSE IPO directory.`,
        });
        return;
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const prompt = [
        `Search the web for the latest live IPO details for "${queryText}" in India (as of ${todayIso}).`,
        'Return ONLY a valid JSON object with fields: companyName, board ("mainboard"|"sme"), status ("open"|"upcoming"|"closed"|"listed"), openDate, closeDate, allotmentDate, listingDate, priceBand, lotSize (number), minInvestment, issueSize, gmp, subscriptionTotal, subscriptionQib, subscriptionNii, subscriptionRetail, registrar, overview.',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: FALLBACK_GEMINI_MODEL,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const parsed = JSON.parse(extractJsonBlock(response.text ?? '')) as Record<string, unknown>;
      res.json({
        ipo: parsed,
        sources: extractGroundingSources(response),
        fetchedAt: new Date().toISOString(),
      });
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : String(error);
      if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error:
            'Search quota limit reached on the current API key. Try searching an active IPO from the live table, or select a billing-enabled API key in Settings > Secrets.',
        });
        return;
      }
      console.error('IPO lookup error:', error);
      res.status(502).json({
        error: `Could not find live IPO details for "${queryText}". Try a shorter company name.`,
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
