let appSettings = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem("hdAppSettings") || "{}");
    return {
      defaultCategory: ["all", "mainboard", "sme"].includes(raw.defaultCategory) ? raw.defaultCategory : "all",
      defaultTab: ["live", "upcoming", "closed", "listed"].includes(raw.defaultTab) ? raw.defaultTab : "live",
      defaultRegistrar: typeof raw.defaultRegistrar === "string" && raw.defaultRegistrar.startsWith("https://")
        ? raw.defaultRegistrar
        : "https://in.mpms.mufg.com/Initial_Offer/public-issues.html",
      autoInstallPopup: raw.autoInstallPopup !== false
    };
  } catch (_) {
    return {
      defaultCategory: "all",
      defaultTab: "live",
      defaultRegistrar: "https://in.mpms.mufg.com/Initial_Offer/public-issues.html",
      autoInstallPopup: true
    };
  }
})();

let currentPage = "home";
let currentCategory = appSettings.defaultCategory;
let currentTab = appSettings.defaultTab;
let currentSearch = "";
let savedIds = JSON.parse(localStorage.getItem("hdIpoSaved") || "[]");
let customIPOs = JSON.parse(localStorage.getItem("hdCustomIPOs") || "[]");
let familyPans = JSON.parse(localStorage.getItem("hdFamilyPans") || "[]");
let remoteIPOs = JSON.parse(localStorage.getItem("hdRemoteIPOs") || "[]");
let priceAlerts = (() => {
  try {
    const parsed = JSON.parse(localStorage.getItem("hdIpoPriceAlerts") || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
})();
let selectedRegistrar = appSettings.defaultRegistrar;
let queueIndex = -1;

const mainContent = document.getElementById("mainContent");
const searchInput = document.getElementById("searchInput");
const searchSection = document.querySelector(".search-section");
const filterSection = document.querySelector(".filter-section");
const tabsBar = document.querySelector(".tabs-bar");
const chips = document.querySelectorAll(".chip");
const tabs = document.querySelectorAll(".tab-btn");
const navItems = document.querySelectorAll(".nav-item");
const analysisModal = document.getElementById("analysisModal");

function getAllIPOs() {
  const baseList = remoteIPOs.length > 0 ? remoteIPOs : ipoDatabase;
  return [...customIPOs, ...baseList];
}

function getVerdictClass(verdict) {
  if (!verdict) return "verdict-pending";
  const v = String(verdict).toUpperCase();
  if (v.includes("WAIT") || v.includes("PENDING")) return "verdict-pending";
  if (v.includes("AVOID") || v.includes("EXIT") || v.includes("WEAK")) return "verdict-avoid";
  if (v.includes("RISKY") || v.includes("HIGH RISK") || v.includes("MODERATE") || v.includes("WATCH") || v.includes("CAUTION")) return "verdict-risky";
  return "verdict-apply";
}

function copyTextSafe(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  } else fallbackCopy(text);
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
}

function showNotice(msg) {
  let el = document.getElementById("hdToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "hdToast";
    el.style.cssText =
      "position:fixed;left:50%;bottom:74px;transform:translateX(-50%);background:#0f172a;color:#fff;padding:10px 14px;border-radius:10px;font-size:12px;font-weight:600;max-width:90%;text-align:center;z-index:9999;box-shadow:0 8px 20px rgba(15,23,42,0.28);transition:opacity 0.2s;";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = "1";
  clearTimeout(window.__hdToastTimer);
  window.__hdToastTimer = setTimeout(() => {
    el.style.opacity = "0";
  }, 2800);
}

function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getScoreTone(val) {
  if (val >= 7.0) return "strong";
  if (val >= 5.0) return "avg";
  return "weak";
}

function computeLiveDemandScore(ipo) {
  const qib = parseFloat(ipo.qibSub) || 0;
  const tot = ipo.totalSubNum != null && Number.isFinite(Number(ipo.totalSubNum)) ? Number(ipo.totalSubNum) : null;
  const gmpPct = parseFloat(ipo.gmpPercent) || 0;
  const listGain = ipo.actualListingGain != null && Number.isFinite(Number(ipo.actualListingGain))
    ? Number(ipo.actualListingGain)
    : (ipo.currGainPct != null && Number.isFinite(Number(ipo.currGainPct)) ? Number(ipo.currGainPct) : null);
  const status = String(ipo.status || "").toLowerCase();

  let d = 5.4;
  if (status === "upcoming" && (tot === null || tot === 0)) {
    d = 5.5;
  } else if (tot !== null) {
    if (tot >= 30) d = 9.0;
    else if (tot >= 10) d = 8.0;
    else if (tot >= 3) d = 6.5;
    else if (tot >= 1) d = 5.6;
    else if (tot > 0) d = (status === "live" || status === "open") ? 4.8 : 3.8;
    else d = (status === "live" || status === "open") ? 4.8 : 4.2;
  }

  if (qib >= 15) d += 0.8;
  else if (qib >= 5) d += 0.4;
  else if (qib > 0 && qib < 1 && status !== "live" && status !== "open" && status !== "upcoming") d -= 0.5;

  if (gmpPct >= 25) d += 0.9;
  else if (gmpPct >= 12) d += 0.5;
  else if (gmpPct >= 5) d += 0.25;
  else if (gmpPct < 0) d -= 1.0;

  if (listGain != null && Number.isFinite(Number(listGain))) {
    if (listGain >= 20) d += 0.7;
    else if (listGain >= 5) d += 0.3;
    else if (listGain < -5) d -= 0.8;
  }

  // Rule: Total Subscription < 10x OR QIB < 5x => Market Demand score must never exceed 6.5/10
  if (tot === null || tot < 10 || qib < 5) {
    d = Math.min(d, 6.5);
  }

  return Math.min(9.6, Math.max(2.5, +d.toFixed(1)));
}

// SECTOR-WISE REALISTIC INDIAN MARKET BENCHMARK P/E (Fallback when RHP Peer P/E is not explicitly provided)
function getSectorBenchmarkPe(ipo) {
  const txt = [
    ipo && ipo.name,
    ipo && ipo.sector,
    ipo && ipo.industry,
    ipo && ipo.business && ipo.business.about
  ].filter(Boolean).join(" ").toLowerCase();

  if (!txt) return 25;
  if (/\b(ev|electric vehicle|defence|defense|aerospace|solar|renewable|green hydrogen|wind energy|battery|semiconductor|ems|electronics manufacturing|drone|data center|robotics|space tech|chip)\b/.test(txt)) return 38;
  if (/\b(software|saas|it services|information technology|cloud|cyber|fintech|digital platform|e-commerce|ecommerce|artificial intelligence|analytics|infotech)\b/.test(txt)) return 34;
  if (/\b(fmcg|retail|jewell|jewelry|hospitality|hotel|qsr|restaurant|food|beverage|consumer|lifestyle|beauty|footwear|luxury|wellness)\b/.test(txt)) return 36;
  if (/\b(pharma|healthcare|hospital|diagnostic|biotech|lifescience|medical|formulation|specialty chemical|chemical|agrochem)\b/.test(txt)) return 28;
  if (/\b(bank|nbfc|housing finance|microfinance|finserv|finance|insurance|broking|amc|asset management|capital market|leasing)\b/.test(txt)) return 16;
  if (/\b(steel|metal|mining|aluminium|aluminum|copper|iron|cement|infra|construction|epc|realty|real estate|highway|bridge|shipping|port)\b/.test(txt)) return 18;
  if (/\b(textile|garment|apparel|yarn|fabric|cotton|paper|packaging|sugar|agro|dairy|fertilizer|logistics|transport|freight|warehousing|printing)\b/.test(txt)) return 20;
  if (/\b(auto|automotive|tyre|power|energy|oil|gas|petroleum|cable|wire|pump|bearing|engineering|machinery|industrial|manufacturing|plastic|polymer|pipe|ceramic|tile)\b/.test(txt)) return 22;
  return 25;
}

function addCalendarDaysIso(iso, days) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function computeAnchorLockInDates(allotmentIso, listingIso, raw30, raw90) {
  const isRealVal = (v) => Boolean(v && !/listing\s*\+/i.test(String(v)) && !/^tba$/i.test(String(v).trim()));
  const baseIso = allotmentIso || listingIso || "";
  const calc30 = baseIso ? formatIsoDisplayShort(addCalendarDaysIso(baseIso, 30)) : "";
  const calc90 = baseIso ? formatIsoDisplayShort(addCalendarDaysIso(baseIso, 90)) : "";
  return {
    lock30: isRealVal(raw30) ? String(raw30) : (calc30 || "TBA"),
    lock90: isRealVal(raw90) ? String(raw90) : (calc90 || "TBA")
  };
}

// AUTO-ANALYST ENGINE (Har IPO ka Real RHP Data + Market Demand Dekh Kar Consistent Score & Verdict Banata Hai)
function runAutoAnalyst(ipo) {
  const pe = parseFloat(ipo.pe) || 0;
  const indPe = parseFloat(ipo.industryPe) || getSectorBenchmarkPe(ipo);
  const roe = parseFloat(ipo.roeVal) || 0;
  const ofsKnown = Boolean(ipo.ofsPctKnown || (ipo.freshIssue && ipo.freshIssue !== "Check RHP"));
  const ofs = parseFloat(ipo.ofsPercent) || 0;
  const qib = parseFloat(ipo.qibSub) || 0;
  const gmpPct = parseFloat(ipo.gmpPercent) || 0;
  const price = parseFloat(ipo.issuePrice) || 0;
  const listGain = ipo.actualListingGain != null && Number.isFinite(Number(ipo.actualListingGain))
    ? Number(ipo.actualListingGain)
    : null;
  const currGain = ipo.currGainPct != null && Number.isFinite(Number(ipo.currGainPct))
    ? Number(ipo.currGainPct)
    : null;
  const de = ipo.debtToEquityNum != null ? Number(ipo.debtToEquityNum) : null;
  const da = ipo.deepAnalysis || null;

  const hasRealBidding = qib > 0 || (ipo.totalSubNum != null && Number(ipo.totalSubNum) > 0);
  const hasListingOrCmp = listGain != null || currGain != null;
  const hasFinancialMetrics = Boolean((da && typeof da.businessScore === "number") || pe > 0 || roe > 0);
  const hasScoringData = Boolean(
    hasFinancialMetrics ||
    hasRealBidding ||
    hasListingOrCmp ||
    (price > 0 && (gmpPct !== 0 || (ofsKnown && (ipo.status !== "upcoming" || Boolean(ipo.openIso)))))
  );

  // Pre-RHP / unpriced upcoming IPOs: never show a fake default 5.4/10 score!
  if (!hasScoringData) {
    const plusPending = [];
    const minusPending = [];
    if (ipo.shareholderParent) {
      plusPending.push(`Shareholder Quota Eligible — Parent: ${ipo.shareholderParent} (RHP se pehle 1 share hold karein)`);
    }
    if (ipo.upcomingTier === "sebi_approved" || ipo.sebiApprovalDate) {
      plusPending.push(`SEBI Approval mil chuka hai${ipo.sebiApprovalDate ? ` (${ipo.sebiApprovalDate})` : ""} — IPO jaldi launch hone ke high chances`);
    } else if (ipo.drhpDate) {
      plusPending.push(`DRHP SEBI mein file ho chuka hai (${ipo.drhpDate})`);
    }
    if (ipo.issueSize && ipo.issueSize !== "TBA") {
      plusPending.push(`Estimated Issue Size: ${formatIssueSizeClean(ipo.issueSize)}`);
    }
    if (!plusPending.length) plusPending.push("Official NSE/BSE/SEBI upcoming pipeline mein listed");
    minusPending.push("Price Band, P/E Valuation aur RHP Dates abhi announce nahi hue hain");
    if (ipo.category === "sme") minusPending.push("SME IPO mein liquidity risk aur bada lot size hota hai");

    ipo.score = null;
    ipo.verdict = "WAIT FOR RHP";
    ipo.plusPoints = plusPending.slice(0, 5);
    ipo.minusPoints = minusPending.slice(0, 5);
    ipo.listingGain = ipo.upcomingTier === "sebi_approved" ? "SEBI Approved" : "Awaiting RHP";
    ipo.shortTerm = "Price Band Aane Par";
    ipo.longTerm = "RHP Financials Aane Par";
    ipo.simpleSummary = "Is IPO ka RHP aur Price Band abhi announce nahi hua hai. Official price band, P/E valuation aur RHP financials aate hi accurate HD Score aur Faisla automatically update ho jayega.";
    ipo.postListing = {
      holdingDays: "RHP aur Price Band announce hone ka wait karein",
      targetPrice: "Price Band Aane Par",
      stopLoss: "Price Band Aane Par",
      advice: ipo.shareholderParent
        ? `Shareholder Quota ke liye RHP filing date se pehle ${ipo.shareholderParent} ka kam se kam 1 share Demat mein rakhna zaroori hai.`
        : "Price band, GMP aur Day-3 QIB subscription aane ke baad hi apply karne ka final decision lein."
    };
    return ipo;
  }

  const lc = getIpoLifecycleInfo(ipo, getTodayIstIso());
  const isListed = lc.stage === "listed";
  const isClosedPreList = lc.stage === "closed_awaiting" || lc.stage === "allotted";
  const isPostClose = isListed || isClosedPreList;
  const isUpcomingStage = lc.stage === "upcoming";
  const isLiveStage = lc.stage === "live";

  const totSubNum = ipo.totalSubNum != null && Number.isFinite(Number(ipo.totalSubNum)) ? Number(ipo.totalSubNum) : null;
  const formatSubX = (val) => `${Number(Number(val).toFixed(2))}x`;
  const qibDisplay = qib > 0 ? formatSubX(qib) : "0x";
  const totDisplay = totSubNum != null ? formatSubX(totSubNum) : null;
  if (ipo.subscription && qib > 0) {
    ipo.subscription.qib = qibDisplay;
  }

  const liveDemand = computeLiveDemandScore(ipo);

  let bizScore;
  if (da && typeof da.businessScore === "number") {
    bizScore = da.businessScore;
    // Keep deepAnalysis demandScore, demandReasons, and verdict strictly synchronized with live QIB & Total Sub
    if (hasRealBidding || gmpPct !== 0 || totSubNum === null || totSubNum < 10 || qib < 5) {
      da.demandScore = liveDemand;
      if (totSubNum === null || totSubNum < 10 || qib < 5) {
        da.demandScore = Math.min(da.demandScore, 6.5);
      }
      if (totSubNum === null && qib <= 0) {
        da.demandLabel = isPostClose ? "Sub Data N/A" : (isUpcomingStage ? "Upcoming (Not Open)" : "Bidding Pending");
      } else {
        da.demandLabel = da.demandScore >= 7.5 ? "High Market Demand" : (da.demandScore >= 5.5 ? "Moderate Demand" : "Low Demand");
      }
    }

    // Rebuild Market Demand Check reasons with stage-accurate tense & exact canonical QIB / Total Sub
    const syncedDemandReasons = [];
    if (totSubNum === null && qib <= 0) {
      if (isPostClose) {
        syncedDemandReasons.push("Is closed/listed IPO ka exact historical subscription breakup exchange feed mein available nahi hai.");
        if (listGain != null) {
          syncedDemandReasons.push(`Listing performance: ${listGain > 0 ? "+" : ""}${listGain.toFixed(1)}%${currGain != null && Math.abs(currGain - listGain) >= 0.5 ? ` | Current vs Issue: ${currGain > 0 ? "+" : ""}${currGain.toFixed(1)}%` : ""}.`);
        }
      } else if (isUpcomingStage) {
        syncedDemandReasons.push("Offer abhi open nahi hua hai — bidding shuru hone par live QIB aur Total subscription yahan update hogi.");
      } else {
        syncedDemandReasons.push("Live bidding data abhi update ho raha hai (Day 2/3 QIB demand zaroor dekhein).");
        syncedDemandReasons.push(`QIB Institutional demand abhi ${qibDisplay} hai.`);
      }
    } else {
      if (totSubNum !== null) {
        if (totSubNum >= 30) {
          syncedDemandReasons.push(isPostClose
            ? `Final Total subscription ${totDisplay} rahi — market mein zabardast craze tha.`
            : `Total subscription ${totDisplay} — market mein zabardast craze hai.`);
        } else if (totSubNum >= 10) {
          syncedDemandReasons.push(isPostClose
            ? `Final Total subscription ${totDisplay} rahi — strong investor interest.`
            : `Total subscription ${totDisplay} — strong investor interest.`);
        } else if (totSubNum >= 3) {
          syncedDemandReasons.push(isPostClose
            ? `Final Total subscription ${totDisplay} rahi — decent demand.`
            : `Total subscription ${totDisplay} — decent demand.`);
        } else if (totSubNum >= 1) {
          syncedDemandReasons.push(isPostClose
            ? `Final Total subscription ${totDisplay} rahi — moderate/normal demand.`
            : `Total subscription ${totDisplay} — normal/early demand.`);
        } else {
          syncedDemandReasons.push(isPostClose
            ? `Final Total subscription sirf ${totDisplay} rahi — weak demand.`
            : `Total subscription abhi sirf ${totDisplay} hai — weak demand.`);
        }
      }
      if (qib >= 15) {
        syncedDemandReasons.push(isPostClose
          ? `Final QIB (Bade Institutions) ne ${qibDisplay} bhara — smart money confidence strong tha.`
          : `QIB (Bade Institutions) ne ${qibDisplay} bhara hai — smart money confidence strong hai.`);
      } else if (qib >= 5) {
        syncedDemandReasons.push(isPostClose
          ? `Final QIB Institutional demand ${qibDisplay} rahi — achha institutional interest.`
          : `QIB Institutional demand ${qibDisplay} — achha institutional interest hai.`);
      } else if (qib >= 1) {
        syncedDemandReasons.push(isPostClose
          ? `Final QIB Institutional demand ${qibDisplay} (5x se kam) rahi.`
          : `QIB Institutional demand abhi ${qibDisplay} (5x se kam) hai.`);
      } else {
        syncedDemandReasons.push(isPostClose
          ? `Final QIB demand sirf ${qibDisplay} (1x se kam) rahi.`
          : `QIB demand abhi ${qibDisplay} (1x se kam) hai.`);
      }
      if (ipo.subscription && ipo.subscription.applications) {
        syncedDemandReasons.push(isPostClose
          ? `Total ${ipo.subscription.applications} applications lagi thi.`
          : `Total ${ipo.subscription.applications} applications lag chuki hain.`);
      }
    }
    da.demandReasons = syncedDemandReasons.slice(0, 4);

    // Stage-accurate verdict headline & summary (never show "Day-3 QIB" / "Apply karein" on Closed or Listed IPOs!)
    const subSummaryTag = totDisplay ? `Total ${totDisplay}, QIB ${qibDisplay}` : `QIB ${qibDisplay}`;
    if (isListed) {
      if (bizScore >= 6.8 && da.demandScore >= 7.0) {
        da.verdictType = "both_strong";
        da.verdictHeadline = "💎 Strong Company + Strong IPO Demand (Listed)";
        da.verdictSummary = `Company ke financials mazboot hain aur IPO mein final demand (${subSummaryTag}) bhi strong rahi. Listing ke baad live price, VWAP aur niche diye gaye Day Low SL ke hisab se position manage karein.`;
      } else if (bizScore >= 6.8 && da.demandScore < 7.0) {
        da.verdictType = "business_strong";
        da.verdictHeadline = "🏭 Strong Business Fundamentals (IPO Demand Moderate Rahi)";
        da.verdictSummary = `Company ke pichhle financials aur business model solid hain, halanki final IPO demand moderate (${subSummaryTag}) rahi. Listed stock mein quarterly results aur Post-Listing SL ko track karein.`;
      } else if (bizScore < 6.8 && da.demandScore >= 7.0) {
        da.verdictType = "demand_hype";
        da.verdictHeadline = "🔥 IPO Demand High Rahi — Par Financials/Valuation Par Dhyan Dein";
        da.verdictSummary = `IPO mein final subscription (${subSummaryTag}) zabardast rahi, lekin fundamentals/valuation average ya risky hain. Listed stock mein tight Stop Loss ke saath hi hold karein ya profit trail karein.`;
      } else {
        da.verdictType = "weak";
        da.verdictHeadline = "⚠️ Financials Average/Weak + IPO Demand Bhi Kam Rahi";
        da.verdictSummary = `Company ke pichhle financials mein strong strength nahi dikhi aur final IPO demand bhi kam (${subSummaryTag}) rahi. Listed stock mein fresh entry risky ho sakti hai — strict Stop Loss aur VWAP trend follow karein.`;
      }
    } else if (isClosedPreList) {
      if (bizScore >= 6.8 && da.demandScore >= 7.0) {
        da.verdictType = "both_strong";
        da.verdictHeadline = "💎 Kaam Bhi Strong + Final IPO Demand Bhi High Rahi!";
        da.verdictSummary = `Bidding band ho chuki hai — company ke financials mazboot hain aur final subscription (${subSummaryTag}) bhi strong rahi. Listing day par pre-open aur VWAP momentum track karein.`;
      } else if (bizScore >= 6.8 && da.demandScore < 7.0) {
        da.verdictType = "business_strong";
        da.verdictHeadline = "🏭 Company Ka Kaam Strong Hai (Final Demand Moderate Rahi)";
        da.verdictSummary = `Bidding close ho chuki hai. Company ke financials solid hain, jabki final subscription moderate (${subSummaryTag}) rahi — allotment ke baad long-term quality aur listing stability dekhein.`;
      } else if (bizScore < 6.8 && da.demandScore >= 7.0) {
        da.verdictType = "demand_hype";
        da.verdictHeadline = "🔥 Final Demand High Rahi — Par Financials/Valuation Risky";
        da.verdictSummary = `IPO mein final demand (${subSummaryTag}) strong rahi, par company ke fundamentals/valuation average ya risky hain. Listing day par gain book karna ya tight Stop Loss lagana safe rehta hai.`;
      } else {
        da.verdictType = "weak";
        da.verdictHeadline = "⚠️ Financials Average/Weak + Final IPO Demand Bhi Kam Rahi";
        da.verdictSummary = `Bidding band ho chuki hai — na toh financials mein strong strength dikhi aur na hi final demand (${subSummaryTag}) tez rahi. Listing par cautious rahein aur strict SL rakhein.`;
      }
    } else if (isUpcomingStage && !hasRealBidding) {
      if (bizScore >= 6.8) {
        da.verdictType = "business_strong";
        da.verdictHeadline = "🏭 Strong RHP Financials — Bidding Abhi Shuru Nahi Hui";
        da.verdictSummary = "Company ke pichhle saalon ke financials aur business model solid lag rahe hain. Offer open hone par Day-2/Day-3 QIB subscription aur GMP dekh kar apply karne ka faisla lein.";
      } else {
        da.verdictType = "weak";
        da.verdictHeadline = "⏳ Bidding Abhi Shuru Nahi Hui — RHP Financials Average/Weak";
        da.verdictSummary = "Is upcoming IPO ki bidding abhi start nahi hui hai, par RHP financials/valuation average lag rahe hain. Offer open hone ke baad Day-3 QIB demand zaroor check karein.";
      }
    } else {
      if (bizScore >= 6.8 && da.demandScore >= 7.0) {
        da.verdictType = "both_strong";
        da.verdictHeadline = "💎 Kaam Bhi Strong Hai + Market Demand Bhi High!";
        da.verdictSummary = "Company ke pichhle 3 saal ke financials mazboot hain aur bade investors (QIB/Market) ki demand bhi acchi hai. Listing gain aur medium-to-long term dono ke liye positive profile hai.";
      } else if (bizScore >= 6.8 && da.demandScore < 7.0) {
        da.verdictType = "business_strong";
        da.verdictHeadline = "🏭 Company Ka Kaam Strong Hai (Market Demand Abhi Moderate/Early)";
        da.verdictSummary = "Financials aur business model solid lag rahe hain, lekin market hype/subscription abhi moderate hai. Apply karne se pehle last day ke QIB numbers zaroor check karein; long-term quality achhi hai.";
      } else if (bizScore < 6.8 && da.demandScore >= 7.0) {
        da.verdictType = "demand_hype";
        da.verdictHeadline = "🔥 Market Demand High Hai — Par Financials/Valuation Par Dhyan Dein";
        da.verdictSummary = "Is IPO mein market craze aur subscription strong hai, par company ke fundamentals (ya valuation/debt) average/risky hain. Aise IPO sirf short-term listing gain + tight Stop Loss ke liye dekhe jaate hain.";
      } else {
        da.verdictType = "weak";
        da.verdictHeadline = "⚠️ Financials Bhi Average/Weak + Market Demand Bhi Kam";
        da.verdictSummary = "Na toh pichhle saalon ke financials mein strong strength dikh rahi hai aur na hi market demand tez hai. Jab tak Day-3 par strong QIB demand na aaye, risk zyada hai.";
      }
    }
  } else {
    let est = 5.4;
    if (pe > 0) {
      if (pe <= 22) est += 0.8;
      else if (pe < indPe) est += 0.4;
      else if (pe > indPe * 1.4) est -= 0.9;
    }
    if (roe >= 18) est += 0.9;
    else if (roe > 0 && roe < 10) est -= 0.6;
    if (ofsKnown) {
      if (ofs <= 30) est += 0.6;
      else if (ofs >= 70) est -= 0.8;
    }
    bizScore = Math.min(9.0, Math.max(3.0, +est.toFixed(1)));
  }

  let score;
  if (isUpcomingStage && !hasRealBidding) {
    score = bizScore * 0.72 + liveDemand * 0.28;
  } else {
    score = bizScore * 0.55 + liveDemand * 0.45;
  }
  if (ipo.category === "sme") score -= 0.3;
  score = Math.min(9.5, Math.max(2.5, +score.toFixed(1)));

  const mq = ipo.marketQuote && ipo.marketQuote.found && ipo.marketQuote.open > 0 && ipo.marketQuote.close > 0 ? ipo.marketQuote : null;
  let verdict;
  if (isListed) {
    const mqRef = mq ? (mq.vwap > 0 ? mq.vwap : mq.open) : 0;
    const isBullClose = Boolean(mq && mq.close > mq.open && mq.close >= mqRef);
    const isBearClose = Boolean(mq && mq.close < mq.open && mq.close < mqRef);
    if (isBullClose && score >= 6.0) verdict = "HOLD / TRAIL SL";
    else if (isBearClose || (currGain != null && currGain <= -10) || score < 5.2) verdict = "CAUTION / EXIT";
    else if (score >= 7.0 || (currGain != null && currGain >= 15 && score >= 6.2)) verdict = "STRONG HOLD";
    else verdict = "HOLD / WATCH";
  } else if (isClosedPreList) {
    verdict = score >= 7.0 ? "STRONG PROFILE" : (score >= 5.2 ? "MODERATE PROFILE" : "WEAK PROFILE");
  } else {
    verdict = score >= 7.0 ? (ipo.category === "sme" ? "APPLY (High Risk)" : "APPLY")
            : score >= 5.2 ? "RISKY / MAY APPLY" : "AVOID";
  }

  const plus = [];
  const minus = [];

  if (da) {
    if (da.revGrowthPct != null) {
      if (da.revGrowthPct >= 15) plus.push(`Revenue mein achhi growth (+${da.revGrowthPct}% YoY)`);
      else if (da.revGrowthPct < 0) minus.push(`Revenue pichhle saal gira hai (${da.revGrowthPct}% YoY)`);
    }
    if (da.patGrowthPct != null) {
      if (da.patGrowthPct >= 15) plus.push(`Profit (PAT) mein tez growth (+${da.patGrowthPct}% YoY)`);
      else if (da.patGrowthPct < 0) minus.push(`Profit (PAT) pichhle saal kam hua (${da.patGrowthPct}% YoY)`);
    }
    if (da.allProfitable && Array.isArray(ipo.financials) && ipo.financials.length >= 2) {
      plus.push(`Pichhle ${ipo.financials.length} periods se lagatar profit-making company`);
    } else if (da.allProfitable === false) {
      minus.push("Pichhle saalon mein company ko loss (negative PAT) hua hai");
    }
  }

  if (pe > 0 && pe < indPe) plus.push(`Valuation reasonable hai (P/E ${pe}x vs Industry ~${indPe}x)`);
  else if (pe > indPe * 1.15) minus.push(`Valuation mehnga lag raha hai (P/E ${pe}x vs Industry ~${indPe}x)`);

  if (roe >= 15) plus.push(`Strong ROE (${roe}%) — shareholders ke paise par achha return`);
  else if (roe > 0 && roe < 10) minus.push(`ROE kamzor (${roe}%) hai`);

  if (de != null) {
    if (de <= 0.5) plus.push(`Low Debt / Karz kam hai (Debt/Equity ${de}x)`);
    else if (de >= 1.5) minus.push(`Company par karz zyada hai (Debt/Equity ${de}x)`);
  }

  if (ofs <= 30 && (ipo.freshIssue && ipo.freshIssue !== "Check RHP")) {
    plus.push(`${100 - ofs}% Fresh Issue — paisa company ke kaam & growth mein lagega`);
  } else if (ofs >= 50) {
    minus.push(isListed
      ? `${ofs}% OFS tha — IPO mein purane investors ne apna hissa becha`
      : `${ofs}% OFS — purane investors apna hissa bech kar nikal rahe hain`);
  }

  if (qib >= 10) plus.push(`${isPostClose ? "Final " : ""}Strong QIB Institutional Demand (${qibDisplay})`);
  else if (isPostClose && qib > 0 && qib < 2) minus.push(`Final QIB Institutional Demand kam (${qibDisplay}) rahi`);
  else if (isLiveStage && qib > 0 && qib < 2) minus.push(`QIB Institutional Demand abhi kam (${qibDisplay}) hai`);

  if (ipo.category === "sme") minus.push("SME IPO mein liquidity risk aur bada lot size hota hai");
  if (!plus.length) plus.push("Official NSE/BSE/SEBI feed se verified data");
  if (!minus.length) minus.push("Listing aur market mood ke hisab se disciplined SL rakhein");

  const hasValidPrice = price > 0;
  const slPrice = hasValidPrice
    ? (() => {
        const rawSl = Math.round(price * (qib >= 15 ? 0.94 : 0.92));
        return rawSl < price ? Math.max(1, rawSl) : Math.max(1, price - 1);
      })()
    : 0;
  const target1Price = hasValidPrice
    ? (() => {
        const rawFairVal = pe > 0 ? Math.round(price * Math.min(1.6, indPe / pe)) : Math.round(price * 1.15);
        const minTarget1 = Math.max(Math.ceil(price * 1.12), slPrice + 1);
        return Math.max(rawFairVal, minTarget1);
      })()
    : 0;
  const target2Price = hasValidPrice
    ? Math.max(
        Math.round(target1Price * (qib >= 15 ? 1.18 : 1.15)),
        Math.ceil(target1Price * 1.15)
      )
    : 0;

  ipo.score = score;
  ipo.verdict = verdict;
  ipo.plusPoints = plus.slice(0, 6);
  ipo.minusPoints = minus.slice(0, 6);

  if (isListed) {
    if (listGain != null && (listGain !== 0 || currGain == null || currGain === 0)) {
      ipo.listingGain = `Listed: ${listGain > 0 ? "+" : ""}${listGain.toFixed(1)}%`;
    } else if (currGain != null) {
      ipo.listingGain = `Live: ${currGain > 0 ? "+" : ""}${currGain.toFixed(1)}%`;
    } else {
      ipo.listingGain = "Listed";
    }
  } else if (isClosedPreList) {
    ipo.listingGain = gmpPct !== 0
      ? `Est. ${gmpPct > 0 ? "+" : ""}${gmpPct}%`
      : (lc.stage === "allotted" ? "Listing Awaited" : "Allotment Awaited");
  } else {
    ipo.listingGain = listGain != null ? `Listed: ${listGain > 0 ? "+" : ""}${listGain.toFixed(1)}%`
                    : (gmpPct !== 0 ? `Est. ${gmpPct > 0 ? "+" : ""}${gmpPct}%` : (qib >= 15 ? "Strong Demand" : "Track Day-3 QIB"));
  }

  if (mq) {
    const mqRef = mq.vwap > 0 ? mq.vwap : mq.open;
    if (mq.close > mq.open && mq.close >= mqRef) ipo.shortTerm = "Momentum Hold (Trail SL)";
    else if (mq.close < mq.open && mq.close < mqRef) ipo.shortTerm = "Weak Close — Strict SL / Exit";
    else ipo.shortTerm = "Track VWAP & Day Low SL";
  } else if (isListed) {
    if (currGain != null && currGain >= 15 && score >= 6.5) ipo.shortTerm = "Trail SL / Partial Book";
    else if (currGain != null && currGain <= -8) ipo.shortTerm = "Weak Trend — Strict SL";
    else ipo.shortTerm = "Track Live VWAP & SL";
  } else if (isClosedPreList) {
    if (qib >= 15 && score >= 7.0) ipo.shortTerm = "Hold 15–45 Days Post-List";
    else if (score < 5.2) ipo.shortTerm = "Exit on Listing / Strict SL";
    else ipo.shortTerm = "Watch Listing Day Open";
  } else if (isUpcomingStage && !hasRealBidding) {
    ipo.shortTerm = hasFinancialMetrics
      ? (score >= 7.0 ? "Track Day-3 QIB (Strong RHP)" : "Wait for Day-3 QIB")
      : "Track Day-3 QIB & RHP";
  } else if (da && da.verdictType === "demand_hype") {
    ipo.shortTerm = "Listing Gain Book Karein";
  } else if (qib >= 15 && score >= 7.0) {
    ipo.shortTerm = "Hold 15-45 Days (QIB Strong)";
  } else if (score >= 7.0) {
    ipo.shortTerm = "Listing Gain / Short Hold";
  } else if (verdict.includes("AVOID")) {
    ipo.shortTerm = "Avoid / Exit on Listing";
  } else {
    ipo.shortTerm = "Book on Listing / Wait";
  }

  ipo.longTerm = !hasFinancialMetrics
    ? "RHP Financials Pending"
    : (da
      ? (da.businessScore >= 7.0 ? "Strong Business Hold" : da.businessScore >= 5.5 ? "Track Qtr Results" : "Avoid Long Term")
      : ((pe > 0 && pe < indPe && roe >= 15) ? "Good Fundamental Hold" : (pe > indPe * 1.4 ? "Expensive — Track Qtr Results" : "Track Qtr Results")));

  if (da && da.verdictSummary) {
    ipo.simpleSummary = `${da.verdictHeadline} — ${da.verdictSummary}`;
  } else if (isListed) {
    ipo.simpleSummary = `Listed Stock Analysis: ${price > 0 ? `Issue Price ₹${price}, ` : ""}Final QIB ${qibDisplay}${ofsKnown ? `, OFS ${ofs}%` : ""}${pe > 0 ? `, P/E ${pe}x (Sector ~${indPe}x)` : ""}. Live price action, VWAP aur Post-Listing SL ke hisab se position manage karein.`;
  } else if (isClosedPreList) {
    ipo.simpleSummary = `Bidding Closed: ${price > 0 ? `Issue Price ₹${price}, ` : ""}Final QIB ${qibDisplay}${ofsKnown ? `, OFS ${ofs}%` : ""}${pe > 0 ? `, P/E ${pe}x (Sector ~${indPe}x)` : ""}. Allotment aur listing day pre-open momentum track karein.`;
  } else if (isUpcomingStage && !hasRealBidding) {
    ipo.simpleSummary = `Upcoming IPO: ${price > 0 ? `Issue Price ₹${price}, ` : ""}${ofsKnown ? `OFS ${ofs}%, ` : ""}${pe > 0 ? `P/E ${pe}x (Sector ~${indPe}x). ` : ""}Bidding open hone par Day-3 QIB demand aur GMP zaroor check karein.`;
  } else {
    ipo.simpleSummary = `Auto-Analysis: ${price > 0 ? `Issue Price ₹${price}, ` : ""}QIB ${qibDisplay}${ofsKnown ? `, OFS ${ofs}%` : ""}${pe > 0 ? `, P/E ${pe}x (Sector ~${indPe}x)` : ""}. ${score >= 7 ? "Demand aur fundamentals achhe hain." : "Apply karne se pehle QIB demand aur valuation zaroor dekhein."}`;
  }

  const isWeakVerdict = verdict.includes("AVOID") || verdict.includes("EXIT") || verdict.includes("WEAK");
  ipo.postListing = {
    holdingDays: !hasValidPrice
      ? "Price Band announce hone ka wait karein"
      : isWeakVerdict
        ? "0 Days (Weak Fundamentals/Demand — Strict SL / Exit)"
        : (da && da.verdictType === "demand_hype")
          ? "1–3 Days (Sirf Hype Demand — Listing Gain Book Karein)"
          : (qib >= 15 || (da && da.businessScore >= 7.2))
            ? "30–60 Days (Anchor Lock-in se pehle review)"
            : "1–5 Days (Momentum Hold)",
    target1: hasValidPrice ? `₹${target1Price} (Fair Value Estimate)` : "Price Band Aane Par",
    target2: hasValidPrice ? `₹${target2Price} (QIB Momentum Target)` : "Price Band Aane Par",
    stopLoss: hasValidPrice ? `₹${slPrice} (Issue / Institutional Support)` : "Price Band Aane Par",
    logic: hasValidPrice
      ? `Yeh Target (₹${target1Price} / ₹${target2Price}) aur SL (₹${slPrice}) RHP P/E (${pe || 'N/A'}x vs Sector ~${indPe}x), ROE (${roe ? roe + '%' : 'N/A'}), QIB (${qibDisplay}), aur OFS (${ofs}%) ke hisab se nikala gaya hai.`
      : "Official Price Band announce hote hi accurate Target aur Stop Loss calculate honge."
  };
  return ipo;
}

function classifyIpoSectorTrend(ipo) {
  const primaryText = [ipo && ipo.name, ipo && ipo.sector, ipo && ipo.industry]
    .filter(Boolean)
    .join(" ");
  const detailText = [
    ipo && ipo.business && ipo.business.about,
    ipo && ipo.business && Array.isArray(ipo.business.strengths) ? ipo.business.strengths.join(" ") : ""
  ]
    .filter(Boolean)
    .join(" ");
  const fullText = `${primaryText} ${detailText}`;

  const sunriseRules = [
    {
      label: "EV & Battery Tech",
      re: /\b(ev|evs|electric\s+vehicle|electric\s+mobility|e-mobility|e-scooter|e-bike|e-rickshaw|lithium(?:-ion)?|battery\s+pack|battery\s+cell|charging\s+station|ev\s+charg\w*|powertrain)\b/i
    },
    {
      label: "Defence & Aerospace",
      re: /\b(defen[cs]e|aerospace|missile|radar|drone|uav|unmanned|avionics|munition|naval|military|space\s+tech|satellite)\b/i
    },
    {
      label: "Solar & Renewable Energy",
      re: /\b(solar|photovoltaic|pv\s+module|pv\s+cell|renewable\s+energy|green\s+energy|wind\s+energy|wind\s+turbine|green\s+hydrogen|clean\s+energy|hydro\s+power|bess|energy\s+storage)\b/i
    },
    {
      label: "Electronics & Semiconductors",
      re: /\b(semiconductor|ems|electronics\s+manufacturing|printed\s+circuit|pcb|pcba|chip\s+design|vlsi|embedded\s+system|smart\s+meter|electronic\s+component|consumer\s+electronics|optoelectronics|microelectronics|electronics)\b/i
    },
    {
      label: "AI, Cloud & Digital Tech",
      re: /\b(artificial\s+intelligence|machine\s+learning|generative\s+ai|data\s+cent(?:er|re)|cloud\s+computing|saas|cybersecurity|cyber\s+security|fintech|healthtech|edtech|deeptech|robotics|iot|internet\s+of\s+things)\b/i
    },
    {
      label: "High-Growth Precision & New-Age Tech",
      re: /\b(railway\s+signalling|metro\s+rail|high-speed\s+rail|precision\s+(?:tech|engineering|component)|medical\s+device|biotech|biotechnology|genomics|specialty\s+chemical|fluorochemical|5g|optical\s+fib(?:er|re))\b/i
    }
  ];

  // Check company name / sector first for highest precision, then full business description
  for (const rule of sunriseRules) {
    if (rule.re.test(primaryText)) {
      return {
        isSunrise: true,
        icon: "🟢",
        text: `Sector Trend: Sunrise Sector (${rule.label}) — yeh company tezi se badhne wale high-growth sector mein kaam karti hai`
      };
    }
  }
  for (const rule of sunriseRules) {
    if (rule.re.test(detailText)) {
      return {
        isSunrise: true,
        icon: "🟢",
        text: `Sector Trend: Sunrise Sector (${rule.label}) — yeh company tezi se badhne wale high-growth sector mein kaam karti hai`
      };
    }
  }

  const traditionalRules = [
    { label: "Banking & Finance", re: /\b(bank|nbfc|microfinance|housing\s+finance|financial\s+services|broking|insurance|capital\s+markets|finance)\b/i },
    { label: "Textiles & Apparel", re: /\b(textile|garment|apparel|spinning|weaving|yarn|fabric|cotton|fashion|footwear|leather)\b/i },
    { label: "Real Estate & Construction", re: /\b(real\s+estate|realty|construction|infrastructure|highway|road|epc|cement|ceramic|tiles|marble|granite|plywood|laminate)\b/i },
    { label: "Metals & Industrial", re: /\b(steel|iron|metal|aluminium|aluminum|copper|brass|forging|casting|wire|pipe|tubes|mining|alloy|foundry)\b/i },
    { label: "Consumer, Retail & Agro", re: /\b(fmcg|food|beverage|agro|agri|dairy|spices|flour|rice|sugar|edible\s+oil|retail|mart|supermarket|jewell?ery|gold|diamond|hotel|hospitality|restaurant)\b/i },
    { label: "Pharma, Healthcare & Chemicals", re: /\b(pharma|pharmaceutical|hospital|healthcare|diagnostic|chemical|polymer|plastic|packaging|paper|printing)\b/i },
    { label: "Auto, Logistics & Trading", re: /\b(auto\s+component|automobile|tyre|logistics|transport|shipping|warehouse|trading|machinery|engineering|pump|valve|cable|transformer|power)\b/i }
  ];

  for (const rule of traditionalRules) {
    if (rule.re.test(fullText)) {
      return {
        isSunrise: false,
        icon: "🟡",
        text: `Sector Trend: Traditional Sector (${rule.label}) — yeh purane aur established sector mein kaam karti hai, jahan growth steady rehti hai`
      };
    }
  }

  return {
    isSunrise: false,
    icon: "🟡",
    text: "Sector Trend: Traditional Sector — yeh purane / conventional business sector mein aati hai (EV, Defence, Electronics ya Solar jaise Sunrise sector mein nahi)"
  };
}

function parseUpperBandPrice(bandStr) {
  if (!bandStr) return 0;
  const nums = String(bandStr).replace(/,/g, "").match(/\d+(?:\.\d+)?/g);
  if (!nums || !nums.length) return 0;
  return Number(nums[nums.length - 1]) || 0;
}

function extractCategorySub(cats, keyword) {
  if (!cats || typeof cats !== "object") return 0;
  for (const [k, v] of Object.entries(cats)) {
    if (k.toLowerCase().includes(keyword)) {
      const t = typeof v === "object" ? v?.times : v;
      if (t != null && Number.isFinite(Number(t))) return Number(t);
    }
  }
  return 0;
}

function normalizeIpoMatchKey(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/['’`]/g, "")
    .replace(/\b(and|the|of|for|limited|ltd|private|pvt|india|indian|ipo|sme|industries|industry|enterprises|enterprise|technologies|technology|tech|services|service|solutions|solution|corp|corporation|company|co|infra|infrastructure|engineering|engg)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function formatIsoShortMonthDay(isoStr) {
  if (!isoStr) return "";
  const m = String(isoStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(isoStr).trim();
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mon = months[parseInt(m[2], 10) - 1] || m[2];
  const day = parseInt(m[3], 10);
  return { mon, day, year: m[1] };
}

function formatOfferDateDisplay(openIso, closeIso, fallbackDates) {
  const o = formatIsoShortMonthDay(openIso);
  const c = formatIsoShortMonthDay(closeIso);
  if (o && typeof o === "object" && c && typeof c === "object") {
    return `${o.mon} ${o.day} - ${c.mon} ${c.day}, ${c.year}`;
  }
  if (o && typeof o === "object") {
    return `${o.mon} ${o.day}, ${o.year}`;
  }
  return fallbackDates || "TBA";
}

function parseLooseDateToIso(raw, fallbackYear) {
  if (!raw) return "";
  const s = String(raw).replace(/\s+T$/i, "").replace(/\(.*?\)/g, "").trim();
  if (!s || /^(tba|n\/a|-|—|check|expected)/i.test(s)) return "";
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const monthsMap = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12"
  };
  const yr = String(fallbackYear || new Date().getFullYear());
  // "26 Nov 2026" or "26-Nov-2026" or "26 Nov"
  let m = s.match(/^(\d{1,2})[\s\-/]+([A-Za-z]{3})[a-z]*[\s,\-/]*(\d{4})?/);
  if (m) {
    const mon = monthsMap[m[2].toLowerCase()];
    if (mon) return `${m[3] || yr}-${mon}-${String(parseInt(m[1], 10)).padStart(2, "0")}`;
  }
  // "Nov 26, 2026" or "Nov 26"
  m = s.match(/^([A-Za-z]{3})[a-z]*[\s\-]+(\d{1,2})(?:st|nd|rd|th)?(?:[\s,]+(\d{4}))?/);
  if (m) {
    const mon = monthsMap[m[1].toLowerCase()];
    if (mon) return `${m[3] || yr}-${mon}-${String(parseInt(m[2], 10)).padStart(2, "0")}`;
  }
  return "";
}

function addWorkingDaysIso(iso, workDays) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return "";
  let left = Math.max(0, Number(workDays) || 0);
  while (left > 0) {
    dt.setUTCDate(dt.getUTCDate() + 1);
    const day = dt.getUTCDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  return dt.toISOString().slice(0, 10);
}

function prevWorkingDayIso(iso, workDays) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return "";
  let left = Math.max(0, Number(workDays) || 0);
  while (left > 0) {
    dt.setUTCDate(dt.getUTCDate() - 1);
    const day = dt.getUTCDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  return dt.toISOString().slice(0, 10);
}

function formatTimelineShortDate(iso, rawFallback) {
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const p = formatIsoShortMonthDay(iso);
    if (p && typeof p === "object") return `${p.day} ${p.mon}`;
  }
  if (rawFallback && !/^(tba|n\/a|-|—|check)/i.test(String(rawFallback).trim())) {
    const cleaned = String(rawFallback).trim();
    const parsed = parseLooseDateToIso(cleaned);
    if (parsed) {
      const p = formatIsoShortMonthDay(parsed);
      if (p && typeof p === "object") return `${p.day} ${p.mon}`;
    }
    return cleaned.slice(0, 11);
  }
  return "TBA";
}

function getIpoLifecycleInfo(ipo, todayIsoArg) {
  const todayIso = todayIsoArg || getTodayIstIso();
  const refYear = parseInt(todayIso.slice(0, 4), 10);

  let openIso = parseLooseDateToIso(ipo.openIso, refYear);
  let closeIso = parseLooseDateToIso(ipo.closeIso, refYear);

  // Fallback parse from ipo.dates string (e.g. "21 Nov - 25 Nov" or "2026-11-21 to 2026-11-25")
  if ((!openIso || !closeIso) && ipo.dates && /(?:\s+to\s+|\s*[-–]\s*)/i.test(String(ipo.dates))) {
    const parts = String(ipo.dates).split(/\s+to\s+|\s*[-–]\s*/i);
    if (!openIso && parts[0]) openIso = parseLooseDateToIso(parts[0], refYear);
    if (!closeIso && parts[1]) closeIso = parseLooseDateToIso(parts[1], refYear);
  }

  let listingIso = parseLooseDateToIso(ipo.listingIso || ipo.listingDate, closeIso ? parseInt(closeIso.slice(0, 4), 10) : refYear);
  let allotmentIso = parseLooseDateToIso(ipo.allotmentIso || ipo.allotmentDate, closeIso ? parseInt(closeIso.slice(0, 4), 10) : refYear);

  // SEBI T+3 schedule fallback when closeIso is known
  if (!listingIso && closeIso) {
    listingIso = addWorkingDaysIso(closeIso, 3);
  }
  if (!allotmentIso && closeIso) {
    let estAllot = addWorkingDaysIso(closeIso, 1);
    if (listingIso && estAllot >= listingIso) {
      const prev = prevWorkingDayIso(listingIso, 1);
      if (prev > closeIso) estAllot = prev;
    }
    allotmentIso = estAllot;
  }

  const hasListedMarketPrice = Number(ipo.listPrice) > 0 || Number(ipo.currPrice) > 0;
  const rawStatus = String(ipo.status || "").toLowerCase();

  let stage = "listed";
  if (hasListedMarketPrice || (listingIso && todayIso >= listingIso)) {
    stage = "listed";
  } else if (openIso && closeIso && openIso <= todayIso && todayIso <= closeIso) {
    stage = "live";
  } else if (openIso && !closeIso && openIso === todayIso) {
    stage = "live";
  } else if (openIso && todayIso < openIso) {
    stage = "upcoming";
  } else if (closeIso && todayIso > closeIso) {
    if (allotmentIso && todayIso >= allotmentIso) {
      stage = "allotted";
    } else {
      stage = "closed_awaiting";
    }
  } else if (rawStatus === "live" || rawStatus === "open") {
    stage = "live";
  } else if (rawStatus === "upcoming") {
    stage = "upcoming";
  } else {
    stage = "listed";
  }

  const stageMeta = {
    live: { label: "Live / Open", badgeClass: "stage-live" },
    closed_awaiting: { label: "Closed (Allotment Awaiting)", badgeClass: "stage-closed" },
    allotted: { label: "Allotted (Listing Awaiting)", badgeClass: "stage-allotted" },
    listed: { label: "Listed", badgeClass: "stage-listed" },
    upcoming: { label: "Upcoming", badgeClass: "stage-upcoming" }
  };
  const meta = stageMeta[stage] || stageMeta.listed;

  const openDone = stage !== "upcoming";
  const closeDone = stage === "closed_awaiting" || stage === "allotted" || stage === "listed";
  const allotDone = stage === "allotted" || stage === "listed";
  const listDone = stage === "listed";

  const steps = [
    { key: "open", label: "Offer Open", date: formatTimelineShortDate(openIso), done: openDone, current: stage === "upcoming" },
    { key: "close", label: "Offer Close", date: formatTimelineShortDate(closeIso), done: closeDone, current: stage === "live" },
    { key: "allotment", label: "Allotment", date: formatTimelineShortDate(allotmentIso, ipo.allotmentDate), done: allotDone, current: stage === "closed_awaiting" },
    { key: "listing", label: "Listing", date: formatTimelineShortDate(listingIso, ipo.listingDate), done: listDone, current: stage === "allotted" }
  ];

  return {
    stage,
    label: meta.label,
    badgeClass: meta.badgeClass,
    dates: { openIso, closeIso, allotmentIso, listingIso },
    steps
  };
}

function buildStageBadgeHtml(lc) {
  if (!lc) return "";
  const dot = lc.stage === "live" ? `<span class="stage-dot-live"></span>` : "";
  return `<span class="stage-badge ${lc.badgeClass}">${dot}${escapeHtml(lc.label)}</span>`;
}

function buildIpoTimelineStrip(ipo, todayIsoArg) {
  const lc = getIpoLifecycleInfo(ipo, todayIsoArg);
  const stepsHtml = lc.steps.map((s) => {
    const cls = s.done ? "done" : (s.current ? "current" : "");
    const dotContent = s.done ? "✓" : "•";
    return `
      <div class="ipo-tl-step ${cls}">
        <div class="ipo-tl-dot">${dotContent}</div>
        <div class="ipo-tl-label">${escapeHtml(s.label)}</div>
        <div class="ipo-tl-date">${escapeHtml(s.date)}</div>
      </div>
    `;
  }).join("");

  return `
    <div class="ipo-timeline-card">
      <div class="ipo-tl-head">
        <span class="ipo-tl-title">📅 IPO Date Timeline</span>
        ${buildStageBadgeHtml(lc)}
      </div>
      <div class="ipo-tl-track">${stepsHtml}</div>
    </div>
  `;
}

function formatOfferPriceClean(priceBand, issuePrice) {
  if (!priceBand) return issuePrice ? String(issuePrice) : "TBA";
  const cleaned = String(priceBand)
    .replace(/₹|Rs\.?/gi, "")
    .replace(/\.00\b/g, "")
    .replace(/\s*(?:to|-|–)\s*/gi, "-")
    .trim();
  return cleaned || (issuePrice ? String(issuePrice) : "TBA");
}

function formatIssueSizeClean(issueSize) {
  if (!issueSize || issueSize === "NSE/BSE" || issueSize === "TBA") return "TBA";
  return String(issueSize).replace(/^₹\s*/, "").trim();
}

function getCompanyShortTag(name) {
  const words = String(name || "HD")
    .replace(/\b(limited|ltd|private|pvt|india|indian|ipo)\b/gi, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0] + (words[2] ? words[2][0] : "")).toUpperCase().slice(0, 3);
  return String(words[0] || "HD").slice(0, 3).toUpperCase();
}

function getTodayIstIso() {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const ist = new Date(utcMs + 5.5 * 3600000);
  const y = ist.getFullYear();
  const m = String(ist.getMonth() + 1).padStart(2, "0");
  const d = String(ist.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function cleanIsoDate(val) {
  if (!val) return "";
  const m = String(val).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

// NORMALIZE ANY IPOS.MARKETS OR CHITTORGARH/INVESTORGAIN RECORD
function mapOfficialRecord(item, subObj, metaObj) {
  const todayIso = getTodayIstIso();
  const rawStage = String(item.stage || item.status || "").toLowerCase();
  const board = String(item.board || item.segment || metaObj?.board || "").toLowerCase();
  const category = board.includes("sme") ? "sme" : "mainboard";
  const rawBand = item.band || metaObj?.priceBand || "";
  const issuePrice = Number(
    item.price || item.issue_price || item.price_high || item.upper_price || item.price_band_high || metaObj?.issuePriceNum || parseUpperBandPrice(rawBand) || 0
  ) || 0;
  const lowPrice = Number(item.price_low || item.lower_price || item.price_band_low || 0);
  const priceBand = rawBand
    ? (String(rawBand).startsWith("₹") || String(rawBand).toLowerCase().startsWith("rs") ? String(rawBand) : `₹${rawBand}`)
    : (issuePrice > 0
      ? (lowPrice && lowPrice !== issuePrice ? `₹${lowPrice} - ₹${issuePrice}` : `₹${issuePrice}`)
      : "TBA");
  const lotSize = Number(item.lot_size || item.market_lot || metaObj?.lotSize || 0);
  const minInvest = (lotSize > 1 && issuePrice > 0)
    ? `₹${Math.round(issuePrice * lotSize).toLocaleString("en-IN")}`
    : (issuePrice > 0 ? "Check Lot" : "TBA");

  let openD = cleanIsoDate(item.open || item.open_date || item.opens || item.bidding_start) || cleanIsoDate(metaObj?.openIso);
  let closeD = cleanIsoDate(item.close || item.close_date || item.closes || item.bidding_end) || cleanIsoDate(metaObj?.closeIso);
  const allotmentIso = cleanIsoDate(item.allotment || item.allotment_date || item.boa_date) || cleanIsoDate(metaObj?.allotmentIso);
  const listingIso = cleanIsoDate(item.listing || item.listing_date || item.listed_on) || cleanIsoDate(metaObj?.listingIso);
  const listingD = listingIso || item.listing || item.listing_date || item.listed_on || "TBA";

  // Guard against corrupted feed dates (e.g. 1995/1998 post_listing stocks stamped with 2026-2027 rights/buyback dates)
  const itemYear = Number(item.year || 0);
  const openYr = openD ? parseInt(openD.slice(0, 4), 10) : 0;
  const closeYr = closeD ? parseInt(closeD.slice(0, 4), 10) : 0;
  const listYr = listingIso ? parseInt(listingIso.slice(0, 4), 10) : 0;
  const isCorruptedHistorical =
    (listYr > 1980 && openYr > 0 && openYr > listYr + 1) ||
    (listYr > 1980 && closeYr > 0 && closeYr > listYr + 1) ||
    (itemYear > 1980 && itemYear <= 2022 && (openYr >= 2025 || closeYr >= 2025)) ||
    (rawStage === "post_listing" && closeD && closeD > todayIso);

  if (isCorruptedHistorical) {
    openD = "";
    closeD = "";
  }

  // Date-accurate status classification (prevents future/2027 dates in Closed & keeps Live/Upcoming exact)
  let status = "closed";
  const metaStatus = String(metaObj?.status || "").toLowerCase();
  if (rawStage === "post_listing" || metaStatus === "listed" || (listingIso && listingIso <= todayIso && !openD)) {
    status = "closed";
  } else if (openD && closeD) {
    if (openD <= todayIso && todayIso <= closeD) status = "live";
    else if (openD > todayIso) status = "upcoming";
    else status = "closed";
  } else if (openD) {
    status = openD > todayIso ? "upcoming" : (openD === todayIso ? "live" : "closed");
  } else if (metaStatus === "open" || rawStage === "open" || rawStage === "live") {
    status = "live";
  } else if (metaStatus === "upcoming" || rawStage.includes("upcoming") || rawStage.includes("pipeline") || rawStage.includes("drhp") || rawStage.includes("sebi") || rawStage.includes("announce")) {
    status = "upcoming";
  } else {
    status = "closed";
  }

  const dates = openD && closeD ? `${openD} to ${closeD}` : (openD || (listingD !== "TBA" ? `List: ${listingD}` : "Check Schedule"));
  const offerDateDisplay = formatOfferDateDisplay(openD, closeD, dates);

  const parseSubNumSafe = (val) => {
    if (val == null || val === "") return null;
    const n = Number(String(val).replace(/[^0-9.\-]/g, ""));
    return Number.isFinite(n) ? n : null;
  };
  const rawTotSub = parseSubNumSafe(subObj?.total_times ?? subObj?.lower_bound_times ?? item.sub ?? item.subscription_total ?? item.total_times);
  const metaTotSub = parseSubNumSafe(metaObj?.subNum);
  let totSub = null;
  if (rawTotSub != null && metaTotSub != null) totSub = Math.max(rawTotSub, metaTotSub);
  else if (metaTotSub != null) totSub = metaTotSub;
  else if (rawTotSub != null) totSub = rawTotSub;

  const qibSub = Math.max(
    Number(subObj?.categories?.QIB?.times ?? extractCategorySub(subObj?.categories, "qib") ?? item.qib_times ?? 0) || 0,
    parseSubNumSafe(metaObj?.subQib) || 0
  );
  const niiSub = Math.max(
    Number(subObj?.categories?.NII?.times ?? extractCategorySub(subObj?.categories, "non institutional") ?? item.nii_times ?? 0) || 0,
    parseSubNumSafe(metaObj?.subNii) || 0
  );
  const riiSub = Math.max(
    Number(subObj?.categories?.RII?.times ?? extractCategorySub(subObj?.categories, "retail") ?? item.rii_times ?? 0) || 0,
    parseSubNumSafe(metaObj?.subRetail) || 0
  );

  const listPrice = Number(metaObj?.listingOpenPrice || item.listing_open || item.listing_price || item.listing_close || 0);
  const listingGainPct =
    listPrice > 0 && issuePrice > 0
      ? +(((listPrice - issuePrice) / issuePrice) * 100).toFixed(2)
      : (metaObj?.listingOpenGainPct != null && Number.isFinite(Number(metaObj.listingOpenGainPct))
        ? Number(metaObj.listingOpenGainPct)
        : null);

  const currPrice = Number(
    metaObj?.cmpPrice ||
    item.cmp ||
    item.current_price ||
    item.ltp ||
    metaObj?.listingClosePrice ||
    item.listing_close ||
    listPrice ||
    0
  );
  const currGainPct =
    currPrice > 0 && issuePrice > 0
      ? +(((currPrice - issuePrice) / issuePrice) * 100).toFixed(2)
      : (metaObj?.cmpGainPct != null && Number.isFinite(Number(metaObj.cmpGainPct))
        ? Number(metaObj.cmpGainPct)
        : listingGainPct);
  const actualListingGain = listingGainPct != null ? listingGainPct : currGainPct;

  const gmp = Number(item.gmp || metaObj?.gmp || 0);
  const gmpPercent = metaObj?.gmpPercent
    ? +Number(metaObj.gmpPercent).toFixed(1)
    : (gmp !== 0 && issuePrice > 0
      ? +((gmp / issuePrice) * 100).toFixed(1)
      : (actualListingGain != null ? +actualListingGain.toFixed(1) : 0));

  const sizeNum = item.size ?? item.issue_size_cr;
  const issueSize = sizeNum
    ? `₹${Number(sizeNum).toLocaleString("en-IN")} Cr`
    : (metaObj?.issueSize || item.issue_size || "TBA");

  const rawOfs = item.ofs_pct ?? item.ofs_percent ?? metaObj?.ofsPct;
  const ofsPctKnown = rawOfs != null && Number.isFinite(Number(rawOfs));
  const ofsPctVal = ofsPctKnown ? Math.round(Number(rawOfs)) : 0;
  const freshIssuePctVal = metaObj?.freshIssuePct != null ? Math.round(Number(metaObj.freshIssuePct)) : (ofsPctKnown ? Math.max(0, 100 - ofsPctVal) : null);

  const mapped = {
    id: item.slug || item.symbol || item.name,
    slug: item.slug || "",
    symbol: item.symbol || item.exchange?.nse || "",
    name: item.name || item.company_name || "IPO Issue",
    logoUrl: metaObj?.logoUrl || "",
    category, status, dates, offerDateDisplay,
    openIso: openD,
    closeIso: closeD,
    allotmentIso,
    listingIso,
    listingDate: listingD,
    openSort: openD || listingIso || (item.year ? `${item.year}-01-01` : "1999-01-01"),
    closeSort: closeD || listingIso || openD || (item.year ? `${item.year}-01-01` : "1999-01-01"),
    priceBand, issuePrice, lotSize: lotSize || 1, minInvest,
    issueSize,
    ofsPercent: ofsPctVal,
    ofsPctKnown,
    freshIssue: ofsPctKnown ? `${freshIssuePctVal}% Fresh / ${ofsPctVal}% OFS` : "Check RHP",
    upcomingTier: metaObj?.upcomingTier || (openD && openD > todayIso ? "confirmed" : (rawStage === "announced" || rawStage === "sebi_observations" ? "sebi_approved" : "")),
    sebiApprovalDate: metaObj?.sebiApprovalDate || "",
    drhpDate: metaObj?.drhpDate || "",
    shareholderParent: metaObj?.shareholderParent || "",
    gmp, gmpPercent, listPrice, listingGainPct,
    listingClosePrice: Number(metaObj?.listingClosePrice || item.listing_close || 0),
    currPrice, currGainPct, actualListingGain,
    subscription: {
      total: totSub != null ? Number(totSub).toFixed(2) + "x" : (status === "upcoming" ? "0.0x" : "View"),
      qib: qibSub ? qibSub.toFixed(2) + "x" : (metaObj?.subQib || "-"),
      nii: niiSub ? niiSub.toFixed(2) + "x" : (metaObj?.subNii || "-"),
      retail: riiSub ? riiSub.toFixed(2) + "x" : (metaObj?.subRetail || "-"),
      asOn: metaObj?.subAsOn || ""
    },
    qibSub,
    niiSub,
    totalSubNum: totSub != null ? Number(totSub) : null,
    registrar: sanitizeRegistrarName(item.registrar || item.rta || ""),
    pe: Number(item.pe || item.pe_ratio || metaObj?.pe || 0),
    industryPe: Number(item.industry_pe || 0),
    roeVal: Number(item.roe || item.ronw || 0),
    financials: item.financials || [{ year: "Latest", revenue: "Tap to Load RHP", profit: "-", netWorth: "-" }],
    fundamentals: {
      peRatio: (item.pe || metaObj?.pe) ? `${item.pe || metaObj.pe}x` : "Tap to Load RHP",
      roe: item.roe ? `${item.roe}%` : "Tap to Load RHP",
      debtToEquity: item.debt_to_equity || "Check RHP"
    },
    smartMoney: (() => {
      const locks = computeAnchorLockInDates(allotmentIso, listingIso, item.lock_in_30, item.lock_in_90);
      return {
        fiiAllocation: qibSub ? `QIB ${qibSub.toFixed(2)}x` : "Exchange Book",
        anchorInvestors: item.anchor_amount ? `Anchor ₹${item.anchor_amount} Cr` : (item.anchor_pct ? `Anchor ${item.anchor_pct}%` : "Check RHP"),
        anchorLockIn30: locks.lock30,
        anchorLockIn90: locks.lock90,
        marketMood: "Live Market"
      };
    })()
  };
  return runAutoAnalyst(mapped);
}

// 100% AUTOMATIC LIVE + PAST + FUTURE SYNC (Works on Web AND Pure Standalone Android APK)
let lastLiveSyncMs = 0;
let isSyncingLive = false;

const isNativeApkRuntime =
  window.location.protocol === "file:" ||
  Boolean(window.HdAndroid) ||
  /HDIPOApp\//i.test(navigator.userAgent || "");

window.__hdNativeCbs = window.__hdNativeCbs || {};
let __hdNativeSeq = 1;

function decodeUtf8Base64(b64) {
  if (!b64) return "";
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (typeof TextDecoder === "function") {
      return new TextDecoder("utf-8").decode(bytes);
    }
    return decodeURIComponent(escape(bin));
  } catch (_) {
    try { return atob(b64); } catch (__) { return ""; }
  }
}

// Primary chunked UTF-8 bridge callback (handles 1.3MB+ live feeds with zero Binder 1MB limit!)
window.__hdNativeDone = function (cbId, status, totalLen) {
  const cb = window.__hdNativeCbs[cbId];
  let body = "";
  try {
    if (status >= 200 && status < 400 && totalLen > 0 && window.HdAndroid && typeof window.HdAndroid.readFetchChunk === "function") {
      const chunks = [];
      const CHUNK = 180000;
      for (let off = 0; off < totalLen; off += CHUNK) {
        const part = window.HdAndroid.readFetchChunk(cbId, off, CHUNK);
        if (typeof part === "string" && part.length > 0) chunks.push(part);
        else break;
      }
      body = chunks.join("");
    }
  } catch (_) {
    body = "";
  } finally {
    try {
      if (window.HdAndroid && typeof window.HdAndroid.releaseFetch === "function") {
        window.HdAndroid.releaseFetch(cbId);
      }
    } catch (_) {}
  }
  if (typeof cb === "function") {
    cb(status >= 200 && status < 400 && body.length > 0, body);
  }
};

// Backwards-compatible Base64 callback
window.__hdNativeResolve = function (cbId, status, bodyB64) {
  const cb = window.__hdNativeCbs[cbId];
  if (typeof cb === "function") {
    const ok = status >= 200 && status < 400;
    const text = ok ? decodeUtf8Base64(bodyB64) : "";
    cb(ok && text.length > 0, text);
  }
};

function hdFetchText(url, referer = "") {
  if (window.HdAndroid && typeof window.HdAndroid.fetchUrlAsync === "function") {
    return new Promise((resolve) => {
      const cbId = "cb_" + (__hdNativeSeq++);
      const timer = setTimeout(() => {
        delete window.__hdNativeCbs[cbId];
        resolve({ ok: false, text: async () => "", json: async () => { throw new Error("timeout"); } });
      }, 24000);
      window.__hdNativeCbs[cbId] = (ok, bodyText) => {
        clearTimeout(timer);
        delete window.__hdNativeCbs[cbId];
        const raw = typeof bodyText === "string" ? bodyText : "";
        resolve({
          ok: Boolean(ok) && raw.length > 0,
          text: async () => raw,
          json: async () => JSON.parse(raw),
        });
      };
      try {
        window.HdAndroid.fetchUrlAsync(cbId, String(url), String(referer || ""));
      } catch (_) {
        clearTimeout(timer);
        delete window.__hdNativeCbs[cbId];
        resolve({ ok: false, text: async () => "", json: async () => { throw new Error("bridge"); } });
      }
    });
  }
  return fetch(url);
}

async function fetchStandaloneApkLiveMeta(forceRefresh = false) {
  if (typeof window.fetchNativeFullCardsMeta === "function") {
    return window.fetchNativeFullCardsMeta(Boolean(forceRefresh));
  }
  return Array.isArray(window.HD_BUNDLED_CARDS_META)
    ? window.HD_BUNDLED_CARDS_META.map((x) => ({ ...x }))
    : [];
}

async function syncLiveData(manualClick = false, silentAuto = false) {
  if (isSyncingLive && !manualClick) return;
  isSyncingLive = true;
  const btn = document.getElementById("syncBtn");
  if (btn && !silentAuto) btn.innerHTML = `<span class="dot"></span> SYNCING...`;
  try {
    const [idxRes, subRes, metaRes] = await Promise.all([
      hdFetchText("https://ipos.markets/data/issues_index.json?v=" + Date.now()).catch(() => null),
      hdFetchText("https://ipos.markets/api/v1/subscription?v=" + Date.now()).catch(() => null),
      isNativeApkRuntime
        ? Promise.resolve(null)
        : fetch(`/api/hdipo/cards-meta${manualClick ? "?force=1&v=" : "?v="}${Date.now()}`).catch(() => null)
    ]);

    let rawIdx = null;
    if (idxRes && idxRes.ok) {
      rawIdx = await idxRes.json().catch(() => null);
    }
    if (!rawIdx && Array.isArray(window.HD_BUNDLED_INDEX) && window.HD_BUNDLED_INDEX.length) {
      rawIdx = window.HD_BUNDLED_INDEX;
    }
    if (!rawIdx) throw new Error("Feed error");
    const list = Array.isArray(rawIdx) ? rawIdx : (rawIdx.issues || rawIdx.data || Object.values(rawIdx));

    const subMap = {};
    if (subRes && subRes.ok) {
      const rawSub = await subRes.json().catch(() => null);
      const sList = Array.isArray(rawSub) ? rawSub : (rawSub?.issues || []);
      sList.forEach(s => {
        if (s.slug) subMap[s.slug] = s;
        if (s.symbol) subMap[s.symbol] = s;
      });
    }

    const metaMap = new Map();
    if (isNativeApkRuntime) {
      const mList = await fetchStandaloneApkLiveMeta(manualClick);
      mList.forEach(m => {
        if (m && m.normName) metaMap.set(m.normName, m);
      });
    } else if (metaRes && metaRes.ok) {
      const rawMeta = await metaRes.json();
      const mList = Array.isArray(rawMeta.items) ? rawMeta.items : [];
      mList.forEach(m => {
        if (m.normName) metaMap.set(m.normName, m);
      });
    }

    const matchedMetaKeys = new Set();
    const findCardMeta = (item) => {
      const k = normalizeIpoMatchKey(item.name || item.company_name || "");
      if (!k) return null;
      if (metaMap.has(k)) {
        matchedMetaKeys.add(k);
        return metaMap.get(k);
      }
      if (k.length >= 6) {
        for (const [mk, mv] of metaMap.entries()) {
          if (mk.length >= 6 && (mk.startsWith(k) || k.startsWith(mk))) {
            matchedMetaKeys.add(mk);
            return mv;
          }
        }
      }
      return null;
    };

    const prevById = new Map();
    remoteIPOs.forEach(prev => {
      if (prev && prev.id != null) prevById.set(String(prev.id), prev);
    });

    const preserveLoadedRhp = (mapped) => {
      const prev = prevById.get(String(mapped.id));
      if (!prev) return mapped;
      let changed = false;
      if (prev.marketQuote && prev.marketQuote.found) {
        mapped.marketQuote = prev.marketQuote;
        mapped.marketQuoteLoaded = true;
        mapped.marketQuoteFetchedAt = prev.marketQuoteFetchedAt || Date.now();
        if (prev.marketQuote.close > 0 && (!mapped.currPrice || prev.marketQuote.source)) {
          mapped.currPrice = Number(prev.marketQuote.close);
        }
        const prevListOpen = Number(prev.marketQuote.listingDayOhlc?.open || 0) || Number(prev.marketQuote.open || 0);
        if (prevListOpen > 0 && !mapped.listPrice) {
          mapped.listPrice = prevListOpen;
        }
        changed = true;
      }
      if (prev.allotmentIso && !mapped.allotmentIso) { mapped.allotmentIso = prev.allotmentIso; changed = true; }
      if (prev.allotmentDate && !mapped.allotmentDate) { mapped.allotmentDate = prev.allotmentDate; changed = true; }
      if (prev.listingIso && !mapped.listingIso) { mapped.listingIso = prev.listingIso; changed = true; }
      if (prev.openIso && !mapped.openIso) { mapped.openIso = prev.openIso; changed = true; }
      if (prev.closeIso && !mapped.closeIso) { mapped.closeIso = prev.closeIso; changed = true; }
      if (prev.issuePrice > 0 && (!mapped.issuePrice || mapped.issuePrice <= 0)) {
        mapped.issuePrice = prev.issuePrice;
        if (prev.priceBand && (!mapped.priceBand || mapped.priceBand === "TBA")) mapped.priceBand = prev.priceBand;
        changed = true;
      }
      if (prev.lotSize > 1 && (!mapped.lotSize || mapped.lotSize <= 1)) {
        mapped.lotSize = prev.lotSize;
        changed = true;
      }
      if (mapped.lotSize > 1 && mapped.issuePrice > 0 && (!mapped.minInvest || mapped.minInvest === "TBA" || mapped.minInvest === "Check Lot")) {
        mapped.minInvest = `₹${Math.round(mapped.issuePrice * mapped.lotSize).toLocaleString("en-IN")}`;
      }
      if (prev.financialsLoaded) {
        mapped.financialsLoaded = true;
        mapped.financialsUnavailable = false;
        mapped.rhpSourceUrl = prev.rhpSourceUrl || "";
        mapped.financials = prev.financials;
        mapped.kpis = prev.kpis;
        mapped.fundamentals = prev.fundamentals;
        mapped.business = prev.business;
        mapped.deepAnalysis = prev.deepAnalysis ? { ...prev.deepAnalysis } : null;
        if (prev.pe) mapped.pe = prev.pe;
        if (prev.roeVal) mapped.roeVal = prev.roeVal;
        if (prev.debtToEquityNum != null) mapped.debtToEquityNum = prev.debtToEquityNum;
        if (prev.ofsPctKnown) {
          mapped.ofsPercent = prev.ofsPercent;
          mapped.ofsPctKnown = true;
          mapped.freshIssue = prev.freshIssue;
        }
        if (prev.registrar && mapped.registrar === "NSE / BSE") mapped.registrar = prev.registrar;
        changed = true;
      }
      if (mapped.smartMoney && (mapped.allotmentIso || mapped.listingIso || prev.smartMoney)) {
        const locks = computeAnchorLockInDates(
          mapped.allotmentIso,
          mapped.listingIso,
          mapped.smartMoney.anchorLockIn30 !== "TBA" ? mapped.smartMoney.anchorLockIn30 : prev.smartMoney?.anchorLockIn30,
          mapped.smartMoney.anchorLockIn90 !== "TBA" ? mapped.smartMoney.anchorLockIn90 : prev.smartMoney?.anchorLockIn90
        );
        mapped.smartMoney.anchorLockIn30 = locks.lock30;
        mapped.smartMoney.anchorLockIn90 = locks.lock90;
      }
      if (changed) {
        if (mapped.issuePrice > 0) {
          if (mapped.listPrice > 0) mapped.listingGainPct = +(((mapped.listPrice - mapped.issuePrice) / mapped.issuePrice) * 100).toFixed(2);
          if (mapped.currPrice > 0) mapped.currGainPct = +(((mapped.currPrice - mapped.issuePrice) / mapped.issuePrice) * 100).toFixed(2);
          if (mapped.listingGainPct != null || mapped.currGainPct != null) {
            mapped.actualListingGain = mapped.listingGainPct != null ? mapped.listingGainPct : mapped.currGainPct;
          }
        }
        runAutoAnalyst(mapped);
      }
      return mapped;
    };

    const equityFromPrimary = list
      .filter(i => !String(i.board || i.instrument || i.offer_type || "").toLowerCase().includes("debt"))
      .map(i => preserveLoadedRhp(mapOfficialRecord(i, subMap[i.slug] || subMap[i.symbol], findCardMeta(i))));

    // Merge ALL remaining IPOs from Chittorgarh / InvestorGain that are truly missing in ipos.markets
    const extraFromMeta = [];
    for (const [mk, mv] of metaMap.entries()) {
      if (matchedMetaKeys.has(mk)) continue;
      if (!mv || !mv.name) continue;
      const synthetic = {
        slug: mv.slug || mk.replace(/\s+/g, "-"),
        name: mv.name,
        board: mv.board || "mainboard",
        stage: mv.status === "open" ? "open" : (mv.status === "upcoming" ? "upcoming" : (mv.status === "listed" ? "post_listing" : "closed")),
        band: mv.priceBand || "",
        price: mv.issuePriceNum || undefined,
        lot_size: mv.lotSize || 0,
        open: mv.openIso || "",
        close: mv.closeIso || "",
        allotment: mv.allotmentIso || "",
        listing: mv.listingIso || "",
        registrar: mv.registrar || "NSE / BSE",
        pe: mv.pe || 0,
        ofs_pct: mv.ofsPct != null ? mv.ofsPct : undefined
      };
      extraFromMeta.push(preserveLoadedRhp(mapOfficialRecord(synthetic, null, mv)));
    }

    // Strict final deduplication across all feeds (prevents any duplicate card & merges missing fields from loser)
    const richnessScore = (x) =>
      (x.logoUrl ? 3 : 0) +
      (x.listPrice > 0 ? 3 : 0) +
      (x.currPrice > 0 ? 2 : 0) +
      (x.totalSubNum != null ? 2 : 0) +
      (x.financialsLoaded ? 4 : 0) +
      (x.shareholderParent ? 2 : 0) +
      (x.upcomingTier ? 1 : 0) +
      (x.openIso ? 1 : 0);

    const dedupMap = new Map();
    for (const rec of [...equityFromPrimary, ...extraFromMeta]) {
      const nk = normalizeIpoMatchKey(rec.name);
      const yrMonth = String(rec.openIso || rec.closeSort || rec.openSort || "").slice(0, 7);
      const dedupKey = nk ? `${nk}|${yrMonth >= "2024-01" ? "recent" : yrMonth}` : String(rec.id);
      const existing = dedupMap.get(dedupKey);
      if (!existing) {
        dedupMap.set(dedupKey, rec);
      } else {
        const winner = richnessScore(rec) > richnessScore(existing) ? rec : existing;
        const loser = winner === rec ? existing : rec;
        let merged = false;
        if (!winner.shareholderParent && loser.shareholderParent) { winner.shareholderParent = loser.shareholderParent; merged = true; }
        if (!winner.upcomingTier && loser.upcomingTier) { winner.upcomingTier = loser.upcomingTier; merged = true; }
        if (!winner.sebiApprovalDate && loser.sebiApprovalDate) { winner.sebiApprovalDate = loser.sebiApprovalDate; merged = true; }
        if (!winner.drhpDate && loser.drhpDate) { winner.drhpDate = loser.drhpDate; merged = true; }
        if (!winner.logoUrl && loser.logoUrl) { winner.logoUrl = loser.logoUrl; merged = true; }
        if (!winner.openIso && loser.openIso) { winner.openIso = loser.openIso; merged = true; }
        if (!winner.closeIso && loser.closeIso) { winner.closeIso = loser.closeIso; merged = true; }
        if (!winner.allotmentIso && loser.allotmentIso) { winner.allotmentIso = loser.allotmentIso; merged = true; }
        if (!winner.listingIso && loser.listingIso) { winner.listingIso = loser.listingIso; merged = true; }
        if ((!winner.issuePrice || winner.issuePrice <= 0) && loser.issuePrice > 0) {
          winner.issuePrice = loser.issuePrice;
          if (!winner.priceBand || winner.priceBand === "TBA") winner.priceBand = loser.priceBand;
          merged = true;
        }
        if ((!winner.lotSize || winner.lotSize <= 1) && loser.lotSize > 1) {
          winner.lotSize = loser.lotSize;
          merged = true;
        }
        if (winner.lotSize > 1 && winner.issuePrice > 0 && (!winner.minInvest || winner.minInvest === "TBA" || winner.minInvest === "Check Lot")) {
          winner.minInvest = `₹${Math.round(winner.issuePrice * winner.lotSize).toLocaleString("en-IN")}`;
        }
        if (!winner.gmp && loser.gmp) {
          winner.gmp = loser.gmp;
          winner.gmpPercent = loser.gmpPercent || (winner.issuePrice > 0 ? +((loser.gmp / winner.issuePrice) * 100).toFixed(1) : 0);
          merged = true;
        }
        if (!winner.listPrice && loser.listPrice > 0) { winner.listPrice = loser.listPrice; merged = true; }
        if (!winner.currPrice && loser.currPrice > 0) { winner.currPrice = loser.currPrice; merged = true; }
        if (loser.totalSubNum != null && (winner.totalSubNum == null || loser.totalSubNum > winner.totalSubNum)) {
          winner.totalSubNum = loser.totalSubNum;
          winner.subscription.total = `${Number(loser.totalSubNum).toFixed(2)}x`;
          merged = true;
        }
        if (loser.qibSub > (winner.qibSub || 0)) {
          winner.qibSub = loser.qibSub;
          winner.subscription.qib = `${Number(loser.qibSub).toFixed(2)}x`;
          merged = true;
        }
        if (loser.niiSub > (winner.niiSub || 0)) {
          winner.niiSub = loser.niiSub;
          winner.subscription.nii = `${Number(loser.niiSub).toFixed(2)}x`;
          merged = true;
        }
        if (merged) {
          if (winner.smartMoney && (winner.allotmentIso || winner.listingIso)) {
            const locks = computeAnchorLockInDates(winner.allotmentIso, winner.listingIso, winner.smartMoney.anchorLockIn30, winner.smartMoney.anchorLockIn90);
            winner.smartMoney.anchorLockIn30 = locks.lock30;
            winner.smartMoney.anchorLockIn90 = locks.lock90;
          }
          if (winner.issuePrice > 0) {
            if (winner.listPrice > 0) winner.listingGainPct = +(((winner.listPrice - winner.issuePrice) / winner.issuePrice) * 100).toFixed(2);
            if (winner.currPrice > 0) winner.currGainPct = +(((winner.currPrice - winner.issuePrice) / winner.issuePrice) * 100).toFixed(2);
            if (winner.listingGainPct != null || winner.currGainPct != null) {
              winner.actualListingGain = winner.listingGainPct != null ? winner.listingGainPct : winner.currGainPct;
            }
          }
          runAutoAnalyst(winner);
        }
        dedupMap.set(dedupKey, winner);
      }
    }

    const equityOnly = Array.from(dedupMap.values())
      .sort((a, b) => String(b.closeSort || b.openSort).localeCompare(String(a.closeSort || a.openSort)));

    if (equityOnly.length > 0) {
      remoteIPOs = equityOnly;
      lastLiveSyncMs = Date.now();
      saveRemoteIposCache();
      evaluateAllPriceAlerts(remoteIPOs);
      renderCurrentPage();
      hydrateMissingListedPrices();
      prewarmLiveIpoFinancials();
      if (manualClick) showNotice(`Live Sync Complete! ${equityOnly.length} IPOs (Live, Upcoming & Closed updated).`);
    }
  } catch (e) {
    if (manualClick) showNotice("Internet check karein ya thodi der baad SYNC LIVE dabayein!");
  } finally {
    isSyncingLive = false;
    if (btn) btn.innerHTML = `<span class="dot"></span> SYNC`;
  }
}

let isHydratingListedPrices = false;
async function hydrateMissingListedPrices() {
  if (isHydratingListedPrices || !Array.isArray(remoteIPOs) || !remoteIPOs.length) return;
  const todayIso = getTodayIstIso();
  const nowMs = Date.now();

  const listedAll = remoteIPOs.filter((x) => {
    if (!x) return false;
    const lc = getIpoLifecycleInfo(x, todayIso);
    return lc.stage === "listed";
  });
  if (!listedAll.length) return;

  // Priority 1: Listed IPOs missing listPrice or currPrice (e.g., today's newly listed IPOs)
  const missingPrice = listedAll.filter(
    (x) => (!(Number(x.listPrice) > 0) || !(Number(x.currPrice) > 0)) && (!x.marketQuoteFetchedAt || nowMs - x.marketQuoteFetchedAt > 60000)
  );
  // Priority 2: Most recently listed IPOs for fresh live Current Price during/after market
  const recentListed = listedAll
    .filter((x) => (!x.marketQuoteFetchedAt || nowMs - x.marketQuoteFetchedAt > 90000))
    .slice(0, 6);

  const seen = new Set();
  const queue = [];
  for (const item of [...missingPrice.slice(0, 8), ...recentListed]) {
    const key = String(item.id);
    if (seen.has(key)) continue;
    seen.add(key);
    queue.push(item);
    if (queue.length >= 10) break;
  }
  if (!queue.length) return;

  isHydratingListedPrices = true;
  try {
    let anyUpdated = false;
    for (let i = 0; i < queue.length; i += 4) {
      const batch = queue.slice(i, i + 4);
      await Promise.all(
        batch.map(async (ipo) => {
          try {
            const q = await fetchMarketQuoteUnified(ipo);
            ipo.marketQuoteLoaded = true;
            ipo.marketQuoteFetchedAt = Date.now();
            if (q && q.found) {
              ipo.marketQuote = q;
              const listingOpen = Number(q.listingDayOhlc?.open || 0) || Number(q.open || 0);
              if (listingOpen > 0 && !(Number(ipo.listPrice) > 0)) {
                ipo.listPrice = listingOpen;
              }
              if (Number(q.close) > 0) {
                ipo.currPrice = Number(q.close);
              }
              if (ipo.issuePrice > 0) {
                if (ipo.listPrice > 0) ipo.listingGainPct = +(((ipo.listPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(2);
                if (ipo.currPrice > 0) ipo.currGainPct = +(((ipo.currPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(2);
                if (ipo.listingGainPct != null || ipo.currGainPct != null) {
                  ipo.actualListingGain = ipo.listingGainPct != null ? ipo.listingGainPct : ipo.currGainPct;
                }
              }
              runAutoAnalyst(ipo);
              evaluatePriceAlertsForIpo(ipo);
              anyUpdated = true;
              if (activeAnalysisIpoId === String(ipo.id)) {
                drawModal(ipo, false);
              }
            }
          } catch (_) {
            ipo.marketQuoteFetchedAt = Date.now();
          }
        })
      );
      if (anyUpdated) {
        saveRemoteIposCache();
        renderCurrentPage();
      }
    }
  } finally {
    isHydratingListedPrices = false;
  }
}

function saveRemoteIposCache() {
  if (!Array.isArray(remoteIPOs) || !remoteIPOs.length) return;
  try {
    const isPriority = (x) =>
      x && (x.status === "live" || x.status === "open" || x.upcomingTier || x.shareholderParent || x.financialsLoaded || x.marketQuoteLoaded);
    const prioritized = [
      ...remoteIPOs.filter(isPriority),
      ...remoteIPOs.filter((x) => !isPriority(x))
    ];
    localStorage.setItem("hdRemoteIPOs", JSON.stringify(prioritized.slice(0, 180)));
  } catch (_) {}
}

// Auto live-update subscription & GMP every 45 seconds while app is open
setInterval(() => {
  if (document.visibilityState === "visible") {
    syncLiveData(false, true);
  }
}, 45000);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastLiveSyncMs > 30000) {
    syncLiveData(false, true);
  }
});

let visibleIpoLimit = 60;
let upcomingSubFilter = "all";
let closedSubFilter = "all";
function setUpcomingSubFilter(val) {
  upcomingSubFilter = val;
  visibleIpoLimit = 60;
  renderIPOs();
}
function setClosedSubFilter(val) {
  closedSubFilter = val;
  visibleIpoLimit = 60;
  renderIPOs();
}

function loadMoreIPOs() {
  visibleIpoLimit += 60;
  renderIPOs();
}

function renderCurrentPage() {
  const isHome = currentPage === "home";
  searchSection.classList.toggle("hidden", !isHome);
  filterSection.classList.toggle("hidden", !isHome);
  tabsBar.classList.toggle("hidden", !isHome);

  if (currentPage === "home") renderIPOs();
  else if (currentPage === "gmp") renderGMPPage();
  else if (currentPage === "watchlist") renderSavedPage();
  else if (currentPage === "allotment") renderAllotmentPage();
  else if (currentPage === "admin") renderAdminPage();
}

function isCuratedUpcomingIpo(ipo, todayIso) {
  if (ipo.openIso && ipo.openIso >= todayIso) return true;
  if (ipo.shareholderParent) return true;
  if (ipo.upcomingTier === "confirmed" || ipo.upcomingTier === "shareholder" || ipo.upcomingTier === "sebi_approved") return true;
  if (ipo.gmp && Number(ipo.gmp) > 0) return true;
  return false;
}

function renderIPOs() {
  const q = currentSearch.trim().toLowerCase();
  const todayIso = getTodayIstIso();
  const allBase = getAllIPOs().filter((ipo) => {
    const matchCategory = currentCategory === "all" || ipo.category === currentCategory;
    const lc = getIpoLifecycleInfo(ipo, todayIso);
    let matchTab = true;
    if (!q) {
      if (currentTab === "live") matchTab = lc.stage === "live";
      else if (currentTab === "upcoming") matchTab = lc.stage === "upcoming";
      else if (currentTab === "closed") matchTab = lc.stage === "closed_awaiting" || lc.stage === "allotted";
      else if (currentTab === "listed") matchTab = lc.stage === "listed";
      else matchTab = ipo.status === currentTab;
    }
    const matchSearch = ipo.name.toLowerCase().includes(q) || String(ipo.symbol || "").toLowerCase().includes(q);
    return matchCategory && matchTab && matchSearch;
  });

  let filtered = allBase;
  let upcomingFilterBarHtml = "";

  // Clean per-tab filtering & ordering:
  // - Upcoming: ONLY Confirmed Dates + Shareholder Quota + High-Chance SEBI Approved (clean, short, zero DRHP clutter)
  if (!q && currentTab === "upcoming") {
    const curated = allBase.filter((ipo) => isCuratedUpcomingIpo(ipo, todayIso));
    const countConfirmed = curated.filter(i => (i.openIso && i.openIso >= todayIso) || i.upcomingTier === "confirmed").length;
    const countShareholder = curated.filter(i => Boolean(i.shareholderParent)).length;
    const countApproved = curated.filter(i => i.upcomingTier === "sebi_approved" && !(i.openIso && i.openIso >= todayIso)).length;

    upcomingFilterBarHtml = `
      <div class="upcoming-sub-bar">
        <button class="up-chip ${upcomingSubFilter === "all" ? "active" : ""}" onclick="setUpcomingSubFilter('all')">⭐ Top Confirmed (${curated.length})</button>
        <button class="up-chip ${upcomingSubFilter === "confirmed" ? "active" : ""}" onclick="setUpcomingSubFilter('confirmed')">📅 Date Confirmed (${countConfirmed})</button>
        <button class="up-chip up-chip-quota ${upcomingSubFilter === "shareholder" ? "active" : ""}" onclick="setUpcomingSubFilter('shareholder')">🎁 Shareholder Quota (${countShareholder})</button>
        <button class="up-chip ${upcomingSubFilter === "sebi_approved" ? "active" : ""}" onclick="setUpcomingSubFilter('sebi_approved')">✅ SEBI Approved (${countApproved})</button>
      </div>
    `;

    if (upcomingSubFilter === "confirmed") {
      filtered = curated.filter(i => (i.openIso && i.openIso >= todayIso) || i.upcomingTier === "confirmed");
    } else if (upcomingSubFilter === "shareholder") {
      filtered = curated.filter(i => Boolean(i.shareholderParent));
    } else if (upcomingSubFilter === "sebi_approved") {
      filtered = curated.filter(i => i.upcomingTier === "sebi_approved" && !(i.openIso && i.openIso >= todayIso));
    } else {
      filtered = curated;
    }

    const tierRank = (x) => {
      if ((x.openIso && x.openIso >= todayIso) || x.upcomingTier === "confirmed") return 0;
      if (x.shareholderParent) return 1;
      if (x.upcomingTier === "sebi_approved") return 2;
      return 3;
    };
    filtered.sort((a, b) => {
      const ra = tierRank(a), rb = tierRank(b);
      if (ra !== rb) return ra - rb;
      if (ra === 0 && a.openIso && b.openIso) return a.openIso.localeCompare(b.openIso);
      const da = a.sebiApprovalDate ? Date.parse(a.sebiApprovalDate) || 0 : (a.drhpDate ? Date.parse(a.drhpDate) || 0 : 0);
      const db = b.sebiApprovalDate ? Date.parse(b.sebiApprovalDate) || 0 : (b.drhpDate ? Date.parse(b.drhpDate) || 0 : 0);
      return db - da;
    });
  } else if (!q && currentTab === "closed") {
    const countAwaiting = allBase.filter(i => getIpoLifecycleInfo(i, todayIso).stage === "closed_awaiting").length;
    const countAllotted = allBase.filter(i => getIpoLifecycleInfo(i, todayIso).stage === "allotted").length;
    upcomingFilterBarHtml = `
      <div class="upcoming-sub-bar">
        <button class="up-chip ${closedSubFilter === "all" ? "active" : ""}" onclick="setClosedSubFilter('all')">All Closed (${allBase.length})</button>
        <button class="up-chip ${closedSubFilter === "closed_awaiting" ? "active" : ""}" onclick="setClosedSubFilter('closed_awaiting')">⏳ Allotment Awaiting (${countAwaiting})</button>
        <button class="up-chip ${closedSubFilter === "allotted" ? "active" : ""}" onclick="setClosedSubFilter('allotted')">🎉 Allotted • Listing Awaiting (${countAllotted})</button>
      </div>
    `;
    if (closedSubFilter === "closed_awaiting") {
      filtered = allBase.filter(i => getIpoLifecycleInfo(i, todayIso).stage === "closed_awaiting");
    } else if (closedSubFilter === "allotted") {
      filtered = allBase.filter(i => getIpoLifecycleInfo(i, todayIso).stage === "allotted");
    }
    filtered.sort((a, b) => {
      const aKey = a.closeIso || a.closeSort || "1999-01-01";
      const bKey = b.closeIso || b.closeSort || "1999-01-01";
      return bKey.localeCompare(aKey);
    });
  } else if (!q) {
    if (currentTab === "live") {
      filtered.sort((a, b) => {
        const aOpen = a.openIso || "";
        const bOpen = b.openIso || "";
        if (aOpen !== bOpen) return bOpen.localeCompare(aOpen);
        return (Number(b.totalSubNum) || 0) - (Number(a.totalSubNum) || 0);
      });
    } else if (currentTab === "listed") {
      filtered.sort((a, b) => {
        const aLc = getIpoLifecycleInfo(a, todayIso).dates;
        const bLc = getIpoLifecycleInfo(b, todayIso).dates;
        const aKey = (aLc.listingIso && aLc.listingIso <= todayIso) ? aLc.listingIso : ((a.closeSort && a.closeSort <= todayIso) ? a.closeSort : (a.openSort && a.openSort <= todayIso ? a.openSort : "1999-01-01"));
        const bKey = (bLc.listingIso && bLc.listingIso <= todayIso) ? bLc.listingIso : ((b.closeSort && b.closeSort <= todayIso) ? b.closeSort : (b.openSort && b.openSort <= todayIso ? b.openSort : "1999-01-01"));
        return bKey.localeCompare(aKey);
      });
    }
  }

  if (filtered.length === 0) {
    const emptyMsg = currentTab === "closed"
      ? "Abhi koi IPO Allotment ya Listing waiting mein nahi hai. Listed IPOs dekhne ke liye upar 'Listed' tab par click karein."
      : "Is category mein abhi koi IPO nahi mila. (Upar Search mein koi bhi naam type karein!)";
    mainContent.innerHTML = upcomingFilterBarHtml + `<div class="empty-box">${emptyMsg}</div>`;
    return;
  }

  const totalCount = filtered.length;
  const shown = filtered.slice(0, visibleIpoLimit);
  const showBanner = !isStandaloneApp && !sessionStorage.getItem("hdInstallBannerDismissed");
  const cfg = getAppConfigSafe();
  const verLabel = cfg.appVersion || BUNDLED_APK_VERSION;
  const localVerLabel = getLocalAppVersion(verLabel);
  const updateAvailableNow = Boolean(
    cfg.loaded &&
    compareAppVersions(verLabel, localVerLabel) > 0 &&
    (!isNativeApkRuntime || hasAnyApkAvailable(cfg))
  );
  const isMajorUpdateNow = updateAvailableNow && isMajorAppUpdate(verLabel, localVerLabel, cfg.updateNotes, cfg.isMajor);
  const cleanNotesBanner = cleanUpdateNotesDisplay(cfg.updateNotes);
  const bannerShareSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>`;
  const installBannerHtml = updateAvailableNow ? `
    <div class="install-banner" style="background:${isMajorUpdateNow ? "linear-gradient(135deg,#fef2f2,#eff6ff)" : "linear-gradient(135deg,#eff6ff,#dbeafe)"};border-color:${isMajorUpdateNow ? "#93c5fd" : "#93c5fd"};">
      <div class="install-banner-left">
        <b style="color:#1e3a8a;">${isMajorUpdateNow ? "🚀 Major Update Available" : "🔔 Update Available"} (${escapeHtml(verLabel)})</b>
        <small style="color:#1d4ed8;">${escapeHtml(cleanNotesBanner || "New live features & improvements ready")}</small>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
        <button class="btn-analyze" style="background:#15803d;" onclick="openUpdatePopup(false)">Update Now</button>
      </div>
    </div>
  ` : (showBanner ? `
    <div class="install-banner">
      <div class="install-banner-left">
        <b>HD IPO Live App</b>
        <small>Live GMP, Financials & Family Allotment</small>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
        <button class="btn-analyze" style="background:#1d4ed8;" onclick="openInstallPopup()">Install</button>
        <button type="button" class="btn-share-inline" style="background:#ffffff;" onclick="openShareModal()" title="Share HD IPO Live" aria-label="Share HD IPO Live">${bannerShareSvg}</button>
        <button class="banner-close" onclick="sessionStorage.setItem('hdInstallBannerDismissed','1');renderIPOs();" aria-label="Close">✕</button>
      </div>
    </div>
  ` : "");

  const freshLabel = (() => {
    if (!lastLiveSyncMs) return "";
    const secs = Math.max(0, Math.round((Date.now() - lastLiveSyncMs) / 1000));
    if (secs < 25) return "● Live • Just now";
    if (secs < 60) return `● Live • ${secs}s ago`;
    const mins = Math.round(secs / 60);
    return mins < 60 ? `● Live • ${mins}m ago` : "";
  })();
  const freshTagHtml = freshLabel ? `<span class="live-fresh-tag">${freshLabel}</span>` : "";

  const noteText = q
    ? `Search Results across Past, Live & Future: <b>${totalCount}</b> found`
    : (currentTab === "upcoming"
      ? `Showing <b>${totalCount}</b> High-Chance Upcoming IPOs`
      : (totalCount > shown.length
        ? `Showing <b>${shown.length}</b> of <b>${totalCount}</b> IPOs`
        : `Total <b>${totalCount}</b> IPOs loaded`));
  const note = `<div class="live-freshness-row"><span>${noteText}</span>${freshTagHtml}</div>`;

  const loadMoreHtml = totalCount > shown.length
    ? `<div style="text-align:center;margin:14px 0 22px;"><button class="btn-analyze" style="height:38px;padding:0 20px;font-size:13px;" onclick="loadMoreIPOs()">Load More IPOs (${totalCount - shown.length} remaining) ↓</button></div>`
    : "";

  mainContent.innerHTML = installBannerHtml + upcomingFilterBarHtml + note + shown.map(buildIPOCard).join("") + loadMoreHtml;
}

function isIndianMarketOpenNow() {
  try {
    const now = new Date();
    const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
    const ist = new Date(utcMs + 5.5 * 3600000);
    const day = ist.getDay(); // 0=Sun, 6=Sat
    if (day === 0 || day === 6) return false;
    const mins = ist.getHours() * 60 + ist.getMinutes();
    return mins >= 555 && mins <= 930; // 09:15 to 15:30 IST
  } catch (_) {
    return false;
  }
}

function formatPriceRupee(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return "—";
  return n % 1 === 0 ? `₹${n.toLocaleString("en-IN")}` : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatSignedPct(pct) {
  if (pct == null || !Number.isFinite(Number(pct))) return "";
  const n = Number(pct);
  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function formatIsoDisplayShort(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[m - 1] || ""} ${y}`;
}

function buildShareholderQuotaStrip(ipo, todayIso) {
  if (!ipo || !ipo.shareholderParent) return "";
  const parentSafe = escapeHtml(ipo.shareholderParent);
  const st = String(ipo.status || "").toLowerCase();

  // Closed / Listed IPOs: ONLY show clean subtle tag for actual shareholder-quota IPOs (never show buy prompt)
  if (st === "closed") {
    return `<div class="quota-strip quota-strip-closed"><span>🎁 <b>Shareholder Quota</b> • Parent: <strong>${parentSafe}</strong></span><span class="quota-closed-tag">Closed</span></div>`;
  }

  // Live / Open IPOs: RHP is already filed, so share-buying window for quota is closed
  if (st === "live" || st === "open") {
    return `
      <div class="quota-strip quota-strip-closed-win">
        <div>🎁 <b>Shareholder Quota</b> • Parent: <strong>${parentSafe}</strong></div>
        <div class="quota-subline">🔒 <b>Share Kharidne Ki Last Date:</b> Closed (RHP filed — sirf RHP se pehle hold karne wale eligible)</div>
      </div>
    `;
  }

  // Upcoming IPOs: show exact/estimated Last Buy Date once dates announce, otherwise clearly state RHP TBA
  if (ipo.openIso && /^\d{4}-\d{2}-\d{2}$/.test(ipo.openIso) && ipo.openIso >= todayIso) {
    const openDt = new Date(`${ipo.openIso}T00:00:00Z`);
    const todayDt = new Date(`${todayIso}T00:00:00Z`);
    const daysUntilOpen = Math.round((openDt.getTime() - todayDt.getTime()) / 86400000);
    if (daysUntilOpen <= 5) {
      return `
        <div class="quota-strip quota-strip-closed-win">
          <div>🎁 <b>Shareholder Quota</b> • Parent: <strong>${parentSafe}</strong></div>
          <div class="quota-subline">🔒 <b>Share Kharidne Ki Last Date:</b> Closed (RHP filed — sirf RHP se pehle hold karne wale eligible)</div>
        </div>
      `;
    }
    const estBuy = new Date(openDt.getTime() - 6 * 86400000);
    while (estBuy.getUTCDay() === 0 || estBuy.getUTCDay() === 6) {
      estBuy.setUTCDate(estBuy.getUTCDate() - 1);
    }
    const estBuyIso = estBuy.toISOString().slice(0, 10);
    return `
      <div class="quota-strip">
        <div>🎁 <b>Shareholder Quota</b> • Parent: <strong>${parentSafe}</strong></div>
        <div class="quota-subline">📅 <b>Share Kharidne Ki Last Date (Est.):</b> <strong>${escapeHtml(formatIsoDisplayShort(estBuyIso))}</strong> (RHP se pehle 1 share buy karein)</div>
      </div>
    `;
  }

  return `
    <div class="quota-strip">
      <div>🎁 <b>Shareholder Quota</b> • Parent: <strong>${parentSafe}</strong></div>
      <div class="quota-subline">📅 <b>Share Kharidne Ki Last Date:</b> RHP Date announce hone par update hogi (Abhi 1 share buy kar sakte hain)</div>
    </div>
  `;
}

function buildIPOCard(ipo) {
  const safeId = String(ipo.id).replace(/'/g, "\\'");
  const shortTag = getCompanyShortTag(ipo.name);
  const catBadge = ipo.category === "sme"
    ? `<span class="badge badge-sme badge-under-logo">SME</span>`
    : `<span class="badge badge-mainboard badge-under-logo">Mainboard</span>`;
  const offerDateText = ipo.offerDateDisplay || formatOfferDateDisplay(ipo.openIso, ipo.closeIso, ipo.dates);

  const gmpClass = ipo.gmpPercent >= 10 || (ipo.gmp && Number(ipo.gmp) > 0) ? "gmp-green" : (ipo.gmpPercent < 0 ? "gmp-red" : "");
  const cleanedOfferPrice = formatOfferPriceClean(ipo.priceBand, ipo.issuePrice);
  const offerPriceDisplay = cleanedOfferPrice === "TBA" ? "TBA" : `₹${cleanedOfferPrice}`;
  const minInvestSub = ipo.lotSize && ipo.lotSize > 1 ? ` (${ipo.lotSize} sh)` : "";

  const lc = getIpoLifecycleInfo(ipo, getTodayIstIso());
  const isListedClosed = lc.stage === "listed" || (ipo.status === "closed" && (Number(ipo.listPrice) > 0 || Number(ipo.currPrice) > 0));
  const mktOpen = isIndianMarketOpenNow();

  let cardGridHtml = "";
  if (isListedClosed) {
    const lp = Number(ipo.listPrice) || 0;
    const lpPct = ipo.listingGainPct != null && Number.isFinite(Number(ipo.listingGainPct))
      ? Number(ipo.listingGainPct)
      : (lp > 0 && ipo.issuePrice > 0 ? +(((lp - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(1) : null);
    const lpTone = lpPct != null ? (lpPct > 0 ? "gmp-green" : (lpPct < 0 ? "gmp-red" : "")) : "";

    const cp = Number(ipo.currPrice) || lp;
    const cpPct = ipo.currGainPct != null && Number.isFinite(Number(ipo.currGainPct))
      ? Number(ipo.currGainPct)
      : (cp > 0 && ipo.issuePrice > 0 ? +(((cp - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(1) : lpPct);
    const cpTone = cpPct != null ? (cpPct > 0 ? "gmp-green" : (cpPct < 0 ? "gmp-red" : "")) : "";
    const cmpLabelHtml = mktOpen
      ? `<span class="live-mkt-dot"></span>Current Price`
      : `Closing Price`;
    const pendingPriceText = !ipo.marketQuoteLoaded ? "Syncing..." : "—";

    cardGridHtml = `
      <div class="card-grid">
        <div>
          <div class="metric-label">Offer Price</div>
          <div class="metric-val metric-val-lg">${escapeHtml(offerPriceDisplay)}</div>
        </div>
        <div>
          <div class="metric-label">Listing Price</div>
          <div class="metric-val metric-val-lg ${lp > 0 ? lpTone : ""}">${lp > 0 ? escapeHtml(formatPriceRupee(lp)) : pendingPriceText}</div>
          ${lp > 0 && lpPct != null ? `<span class="metric-pct-sub ${lpTone}">${escapeHtml(formatSignedPct(lpPct))}</span>` : ""}
        </div>
        <div>
          <div class="metric-label metric-label-inline">${cmpLabelHtml}</div>
          <div class="metric-val metric-val-lg ${cp > 0 ? cpTone : ""}">${cp > 0 ? escapeHtml(formatPriceRupee(cp)) : pendingPriceText}</div>
          ${cp > 0 && cpPct != null ? `<span class="metric-pct-sub ${cpTone}">${escapeHtml(formatSignedPct(cpPct))}</span>` : ""}
        </div>
      </div>
    `;
  } else {
    const isListedCard = lc.stage === "listed";
    const rightMetricLabel = ipo.currPrice > 0
      ? (mktOpen ? "Current Price" : "Closing Price")
      : (!isListedCard && ipo.gmp ? "Est. GMP" : "Status");
    let rightMetricVal = lc.stage === "listed"
      ? "Listed"
      : (lc.stage === "allotted" ? "Allotted" : (lc.stage === "closed_awaiting" ? "Allot Wait" : ipo.status.toUpperCase()));
    if (ipo.currPrice > 0) {
      const cpPct = ipo.currGainPct != null ? ipo.currGainPct : ipo.actualListingGain;
      rightMetricVal = `${formatPriceRupee(ipo.currPrice)} (${cpPct != null ? formatSignedPct(cpPct) : "Listed"})`;
    } else if (!isListedCard && ipo.gmp && Number(ipo.gmp) !== 0) {
      const gNum = Number(ipo.gmp);
      const pNum = ipo.gmpPercent ? Number(ipo.gmpPercent).toFixed(1).replace(/\.0$/, "") : "0";
      rightMetricVal = `₹${gNum % 1 === 0 ? gNum : gNum.toFixed(1)} (${gNum > 0 ? "+" : ""}${pNum}%)`;
    }
    cardGridHtml = `
      <div class="card-grid">
        <div>
          <div class="metric-label">Offer Price</div>
          <div class="metric-val metric-val-lg">${escapeHtml(offerPriceDisplay)}</div>
        </div>
        <div>
          <div class="metric-label">Min Invest</div>
          <div class="metric-val metric-val-lg">${escapeHtml(ipo.minInvest)}<span class="metric-lot-sub">${escapeHtml(minInvestSub)}</span></div>
        </div>
        <div>
          <div class="metric-label">${rightMetricLabel}</div>
          <div class="metric-val metric-val-lg ${gmpClass}">${escapeHtml(rightMetricVal)}</div>
        </div>
      </div>
    `;
  }

  const subNumVal = ipo.totalSubNum != null && Number.isFinite(Number(ipo.totalSubNum)) ? Number(ipo.totalSubNum) : null;
  const subTotalDisplay = subNumVal != null
    ? `${subNumVal.toFixed(2)}x`
    : (ipo.subscription?.total || "-");
  const isLiveOpen = ipo.status === "live" || ipo.status === "open";
  const subHighlightClass = subNumVal != null && subNumVal >= 1
    ? "sub-highlight sub-highlight-hot"
    : (subNumVal != null && subNumVal > 0 ? "sub-highlight sub-highlight-active" : "sub-highlight sub-highlight-neutral");
  const liveDotHtml = isLiveOpen ? `<span class="sub-live-dot" title="Live Updating"></span>` : "";
  const sizeClean = formatIssueSizeClean(ipo.issueSize);

  const logoThumbHtml = ipo.logoUrl
    ? `<div class="card-logo-thumb"><img src="${escapeHtml(ipo.logoUrl)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"><span style="display:none;">${escapeHtml(shortTag)}</span></div>`
    : `<div class="card-logo-thumb"><span>${escapeHtml(shortTag)}</span></div>`;

  const shareSvg = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>`;
  const calSvg = `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>`;

  const dateBadgeText = (ipo.status === "upcoming" && (!ipo.openIso || offerDateText === "Check Schedule"))
    ? (ipo.sebiApprovalDate ? `SEBI Approved: ${ipo.sebiApprovalDate}` : (ipo.drhpDate ? `DRHP Filed: ${ipo.drhpDate}` : "Expected Soon"))
    : offerDateText;

  const quotaStripHtml = buildShareholderQuotaStrip(ipo, getTodayIstIso())
    || (ipo.status === "upcoming" && ipo.upcomingTier === "confirmed"
      ? `<div class="upcoming-confirmed-strip">📅 <b>Confirmed Upcoming IPO</b> — Dates Officially Announced</div>`
      : (ipo.status === "upcoming" && ipo.upcomingTier === "sebi_approved"
        ? `<div class="upcoming-sebi-strip">✅ <b>SEBI Approved</b> — High Chance Launch Soon${ipo.sebiApprovalDate ? ` (${escapeHtml(ipo.sebiApprovalDate)})` : ""}</div>`
        : ""));

  const scoreDisplayHtml = ipo.score != null
    ? `<div class="score-text">Score: ${ipo.score}/10</div>`
    : `<div class="score-text score-pending">Score: RHP Pending</div>`;

  return `
    <div class="ipo-card" onclick="openAnalysis('${safeId}')">
      <div class="card-top">
        <div class="card-brand-left">
          <div class="card-logo-col">
            ${logoThumbHtml}
            ${catBadge}
          </div>
          <div class="card-title-col">
            <div class="ipo-name">${escapeHtml(ipo.name)}</div>
            <div class="card-meta-row">
              <span class="card-date-pill">${calSvg}<span>${escapeHtml(dateBadgeText)}</span></span>
              ${buildStageBadgeHtml(lc)}
            </div>
          </div>
        </div>
        <div class="verdict-box">
          <span class="verdict-pill ${getVerdictClass(ipo.verdict)}">${escapeHtml(ipo.verdict)}</span>
          ${scoreDisplayHtml}
        </div>
      </div>

      ${quotaStripHtml}

      ${cardGridHtml}

      <div class="card-targets">
        <div class="target-info">
          <div class="target-sub-row">
            <span class="${subHighlightClass}">${liveDotHtml}Sub: <strong>${escapeHtml(subTotalDisplay)}</strong></span>
          </div>
          <div class="target-submeta">
            <span><b>QIB:</b> ${escapeHtml(ipo.subscription.qib)}</span>
            ${sizeClean !== "TBA" ? `<span class="sub-sep">•</span><span><b>Size:</b> ${escapeHtml(sizeClean)}</span>` : ""}
          </div>
        </div>
        <div class="card-action-group">
          <button type="button" class="btn-share-inline" onclick="event.stopPropagation();shareSingleIpo('${safeId}')" title="Share IPO" aria-label="Share IPO">${shareSvg}</button>
          <button class="btn-analyze">Full Analysis →</button>
        </div>
      </div>
    </div>
  `;
}

function shareSingleIpo(id) {
  const ipo = getAllIPOs().find(item => String(item.id) === String(id));
  if (!ipo) {
    openShareModal();
    return;
  }
  const url = getShareAppLink();
  const displayName = String(ipo.name || "IPO").replace(/\s+(Limited|Ltd\.?)$/i, "").trim();
  const offerDateText = ipo.offerDateDisplay || ipo.dates || "TBA";
  const cleanedPrice = formatOfferPriceClean(ipo.priceBand, ipo.issuePrice);
  const priceText = cleanedPrice === "TBA" ? "TBA" : `₹${cleanedPrice}`;
  const lotText = ipo.lotSize && ipo.lotSize > 1 ? `${ipo.lotSize} Shares` : "Check App";
  const subText = ipo.totalSubNum != null ? `${Number(ipo.totalSubNum).toFixed(2)} times` : (ipo.subscription?.total || "TBA");
  const lcShare = getIpoLifecycleInfo(ipo, getTodayIstIso());
  const isListedShare = lcShare.stage === "listed";
  const gmpText = ipo.gmp ? `₹${ipo.gmp} (${ipo.gmpPercent}%)` : (ipo.actualListingGain != null ? `${ipo.actualListingGain.toFixed(1)}%` : "Check Live");
  const listedPriceShare = ipo.currPrice > 0
    ? `${formatPriceRupee(ipo.currPrice)}${ipo.currGainPct != null ? ` (${formatSignedPct(ipo.currGainPct)})` : ""}`
    : (ipo.listPrice > 0 ? `${formatPriceRupee(ipo.listPrice)}${ipo.listingGainPct != null ? ` (${formatSignedPct(ipo.listingGainPct)})` : ""}` : "Listed");
  const sizeText = formatIssueSizeClean(ipo.issueSize);

  const msg = [
    `📊 *${displayName} IPO — ${isListedShare ? "Listed Stock Update" : "Live Update"}*`,
    `📅 Offer Date: ${offerDateText}`,
    `💰 Offer Price: ${priceText} | Lot Size: ${lotText}`,
    isListedShare
      ? `📈 Live / Listed Price: *${listedPriceShare}*`
      : `🔥 Exp. Premium (GMP): *${gmpText}*`,
    `📊 ${isListedShare ? "Final " : ""}Subscription: ${subText} | Issue Size: ${sizeText}`,
    ``,
    `3–4 Saal ka Financial Data, Company Analysis & Family PAN Allotment ke liye *HD IPO Live* install karein:`,
    `📲 ${url}`
  ].join("\n");

  if (!popupOverlay) {
    if (navigator.share) {
      navigator.share({ title: `${displayName} IPO - HD IPO Live`, text: msg, url }).catch(() => {
        copyTextSafe(msg);
        showNotice(`${displayName} IPO details copied!`);
      });
    } else {
      copyTextSafe(msg);
      showNotice(`${displayName} IPO details copied!`);
    }
    return;
  }

  const waUrl = "https://wa.me/?text=" + encodeURIComponent(msg);
  popupOverlay.innerHTML = `
    <div class="hd-popup-card">
      <button class="hd-popup-x" onclick="closePopupOverlay()" aria-label="Close">✕</button>
      <div class="hd-popup-brand">
        <img src="pwa-192x192.png" alt="HD IPO" class="hd-popup-icon">
        <div>
          <div class="hd-popup-badge">SHARE IPO UPDATE</div>
          <h3 class="hd-popup-title">${escapeHtml(displayName)}</h3>
        </div>
      </div>

      <div class="share-preview-box">${escapeHtml(msg).replace(/\n/g, "<br>")}</div>

      <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="hd-popup-btn-primary" style="text-decoration:none;display:block;text-align:center;">
        💬 WhatsApp par Bhejein
      </a>

      <div class="hd-popup-row" style="margin-top:8px;">
        <button class="hd-popup-btn-blue" style="margin-top:0;flex:1;" onclick="navigator.share ? navigator.share({title:'${escapeHtml(displayName)} IPO',text:decodeURIComponent('${encodeURIComponent(msg)}'),url:'${escapeHtml(url)}'}).catch(()=>{}) : (copyTextSafe(decodeURIComponent('${encodeURIComponent(msg)}')),showNotice('Copied!'))">📲 Share</button>
        <button class="hd-popup-btn-outline" style="flex:1;" onclick="copyTextSafe(decodeURIComponent('${encodeURIComponent(msg)}'));showNotice('IPO Update Copied!')">📋 Copy</button>
      </div>
    </div>
  `;
  popupOverlay.classList.remove("hidden");
}

function sanitizeRegistrarName(raw) {
  const s = String(raw || "").trim();
  if (!s || /^(nse|bse|nse\s*\/\s*bse|nse,\s*bse|nse\/bse\s*sme|tba|n\/a|-)$/i.test(s)) {
    return "Check RHP";
  }
  // Known Indian IPO Registrars (RTAs) — always keep
  if (/(intime|mufg|kfin|karvy|bigshare|skyline|cameo|maashitla|purva|integrated|beetal|alankit|accurate|mas\s*services|k\s*fin|skydrive|venture\s*capital|aarthi|niche|satellite|abhipra|adroit|ankit|cb\s*management|in-time|link\s*intime|rta)/i.test(s)) {
    return s;
  }
  // Merchant Bankers / Lead Managers mistakenly passed as registrar — never display as Registrar
  if (/(capital|advisors?|securities|merchant|investment\s*bank|horizon\s*management|d&a\s*financial|finserv|wealth|broking|corp\s*fin|axis\s*bank|icici|kotak|hdfc|sbi\s*caps|jm\s*financial|motilal|edelweiss|nuvama|iifl|jefferies|morgan|goldman|citigroup|nomura|bofa|hsbc|equirus|sarthi|erudore|hem\s*sec|gyr|beeline|shreni|swastika|gretex|fedex|expert\s*global|unisto|smart\s*horizon)/i.test(s)) {
    return "Check RHP";
  }
  return s;
}

function renderGMPPage() {
  const todayIso = getTodayIstIso();
  const all = getAllIPOs();
  const activeList = all
    .filter((i) => {
      const st = getIpoLifecycleInfo(i, todayIso).stage;
      return st === "live" || st === "upcoming" || st === "closed_awaiting" || st === "allotted";
    })
    .filter((i) => i.status === "live" || (Number(i.gmp) || 0) !== 0 || (i.openIso && i.openIso >= todayIso) || getIpoLifecycleInfo(i, todayIso).stage === "closed_awaiting" || getIpoLifecycleInfo(i, todayIso).stage === "allotted")
    .sort((a, b) => {
      const ga = Number(a.gmpPercent) || 0;
      const gb = Number(b.gmpPercent) || 0;
      if (gb !== ga) return gb - ga;
      const stageRank = (x) => {
        const s = getIpoLifecycleInfo(x, todayIso).stage;
        return s === "live" ? 0 : (s === "closed_awaiting" || s === "allotted" ? 1 : 2);
      };
      return stageRank(a) - stageRank(b);
    });

  const listedTop = all
    .filter((i) => getIpoLifecycleInfo(i, todayIso).stage === "listed" && (i.actualListingGain != null || i.currGainPct != null))
    .sort((a, b) => {
      const aPct = Number(a.actualListingGain ?? a.currGainPct ?? 0);
      const bPct = Number(b.actualListingGain ?? b.currGainPct ?? 0);
      return bPct - aPct;
    })
    .slice(0, 25);

  const renderGmpRow = (ipo, isListedRow) => {
    const gmpRs = Number(ipo.gmp) || 0;
    const pctVal = isListedRow
      ? Number((ipo.actualListingGain ?? ipo.currGainPct ?? ipo.gmpPercent ?? 0))
      : (Number(ipo.gmpPercent) || (ipo.issuePrice > 0 && gmpRs ? +((gmpRs / ipo.issuePrice) * 100).toFixed(1) : 0));
    const pctClean = Number.isFinite(pctVal) ? Number(pctVal.toFixed(1)) : 0;
    const gmpColor = pctClean >= 10 ? "#16a34a" : (pctClean > 0 ? "#d97706" : (pctClean < 0 ? "#dc2626" : "#475569"));
    const lc = getIpoLifecycleInfo(ipo, todayIso);
    const rightMain = !isListedRow && gmpRs !== 0
      ? `${gmpRs > 0 ? "+" : ""}₹${gmpRs % 1 === 0 ? gmpRs : gmpRs.toFixed(1)} (${pctClean > 0 ? "+" : ""}${pctClean}%)`
      : (pctClean !== 0 ? `${pctClean > 0 ? "+" : ""}${pctClean}%` : escapeHtml(ipo.subscription?.total || "Awaited"));

    return `
      <div class="gmp-row" onclick="openAnalysis('${String(ipo.id).replace(/'/g, "\\'")}')">
        <div class="gmp-left">
          <h4>${escapeHtml(ipo.name)}</h4>
          <p>Issue: ${ipo.issuePrice > 0 ? `₹${ipo.issuePrice}` : "TBA"} ${ipo.currPrice ? `→ Live: <b>₹${ipo.currPrice}</b>` : `(${escapeHtml(lc.label)})`}</p>
        </div>
        <div class="gmp-right">
          <div class="gmp-big" style="color:${gmpColor}">${rightMain}</div>
          <span class="verdict-pill ${getVerdictClass(ipo.verdict)}" style="font-size:10px;padding:2px 6px;">${escapeHtml(ipo.verdict)}</span>
        </div>
      </div>
    `;
  };

  mainContent.innerHTML = `
    <div class="page-title">📈 Live GMP &amp; Listing Gains</div>
    <div class="gmp-sec-title">🔥 Live, Upcoming &amp; Active IPO GMP (${activeList.length})</div>
    ${activeList.length ? activeList.map((i) => renderGmpRow(i, false)).join("") : `<div class="empty-box" style="margin-bottom:12px;">Abhi koi active Live/Upcoming GMP update nahi hai.</div>`}
    ${listedTop.length ? `
      <div class="gmp-sec-title" style="margin-top:16px;">🏁 Top Recent Listing Gains (${listedTop.length})</div>
      ${listedTop.map((i) => renderGmpRow(i, true)).join("")}
    ` : ""}
  `;
}

function renderSavedPage() {
  const savedList = getAllIPOs().filter(ipo => savedIds.includes(String(ipo.id)));
  if (savedList.length === 0) {
    mainContent.innerHTML = `<div class="empty-box"><b>Abhi koi IPO Saved nahi hai!</b><br><br>Kisi bhi IPO ki Analysis screen khol kar upar <b>☆ Save</b> dabayein.</div>`;
    return;
  }
  mainContent.innerHTML = `<div class="page-title">★ Saved Watchlist (${savedList.length})</div>` + savedList.map(buildIPOCard).join("");
}

function matchRegistrarUrl(regName, category) {
  const r = String(regName || "").toLowerCase();
  if (r.includes("kfin") || r.includes("karvy")) return "https://ipostatus.kfintech.com/";
  if (r.includes("bigshare")) return "https://www.bigshareonline.com/ipo_Allotment.html";
  if (r.includes("intime") || r.includes("mufg")) return "https://in.mpms.mufg.com/Initial_Offer/public-issues.html";
  if (category === "sme") return "https://www.bseindia.com/investors/appli_check.aspx";
  return "https://in.mpms.mufg.com/Initial_Offer/public-issues.html";
}

function selectAllotmentIpoRegistrar(id) {
  const ipo = getAllIPOs().find((x) => String(x.id) === String(id));
  if (!ipo) return;
  const regUrl = matchRegistrarUrl(ipo.registrar, ipo.category);
  selectedRegistrar = regUrl;
  const sel = document.getElementById("regSelect");
  if (sel) sel.value = regUrl;
  const regDisplay = ipo.registrar && ipo.registrar !== "Check RHP" ? ipo.registrar : "Exchange / RTA";
  showNotice(`${ipo.name} ke liye Registrar (${regDisplay}) select ho gaya!`);
}

function renderAllotmentPage() {
  const todayIso = getTodayIstIso();
  const all = getAllIPOs();
  let allotCandidates = all
    .filter((i) => {
      const st = getIpoLifecycleInfo(i, todayIso).stage;
      return st === "closed_awaiting" || st === "allotted";
    })
    .sort((a, b) => String(b.closeIso || b.closeSort || "").localeCompare(String(a.closeIso || a.closeSort || "")));
  const hasActiveAllot = allotCandidates.length > 0;
  if (!hasActiveAllot) {
    allotCandidates = all
      .filter((i) => {
        const st = getIpoLifecycleInfo(i, todayIso).stage;
        return st === "live" || st === "listed";
      })
      .sort((a, b) => String(b.closeIso || b.closeSort || b.openIso || "").localeCompare(String(a.closeIso || a.closeSort || a.openIso || "")))
      .slice(0, 4);
  } else {
    allotCandidates = allotCandidates.slice(0, 8);
  }

  const allotListHtml = allotCandidates.length ? `
    <div class="allot-ipo-card">
      <div class="section-heading" style="margin-bottom:4px;">${hasActiveAllot ? "⏳ Active Allotment / Listing IPOs" : "📋 Recent IPOs (Quick Registrar Select)"}</div>
      ${allotCandidates.map((ipo) => {
        const lc = getIpoLifecycleInfo(ipo, todayIso);
        const allotDt = lc.dates.allotmentIso ? formatIsoDisplayShort(lc.dates.allotmentIso) : (ipo.allotmentDate || "Check Timeline");
        const regText = ipo.registrar && ipo.registrar !== "Check RHP" ? ipo.registrar : "RTA Check";
        const safeId = String(ipo.id).replace(/'/g, "\\'");
        return `
          <div class="allot-ipo-row">
            <div class="allot-ipo-left" onclick="openAnalysis('${safeId}')" style="cursor:pointer;">
              <b>${escapeHtml(ipo.name)}</b>
              <small>${escapeHtml(lc.label)} • Allotment: ${escapeHtml(allotDt)} • ${escapeHtml(regText)}</small>
            </div>
            <button type="button" class="allot-ipo-btn" onclick="selectAllotmentIpoRegistrar('${safeId}')">Select →</button>
          </div>
        `;
      }).join("")}
    </div>
  ` : "";

  const activeQueueMember = queueIndex >= 0 && familyPans[queueIndex] ? familyPans[queueIndex] : null;
  mainContent.innerHTML = `
    <div class="page-title">👨‍👩‍👧‍👦 Family PAN Vault & Fast Allotment</div>
    ${allotListHtml}
    <div class="pan-card">
      <div class="section-heading">1️⃣ Registrar Chunein</div>
      <div class="form-field">
        <select id="regSelect" onchange="selectedRegistrar = this.value">
          <option value="https://in.mpms.mufg.com/Initial_Offer/public-issues.html" ${selectedRegistrar.includes('mufg') ? 'selected' : ''}>MUFG Intime (Link Intime)</option>
          <option value="https://ipostatus.kfintech.com/" ${selectedRegistrar.includes('kfintech') ? 'selected' : ''}>KFintech Registrar</option>
          <option value="https://www.bigshareonline.com/ipo_Allotment.html" ${selectedRegistrar.includes('bigshare') ? 'selected' : ''}>Bigshare Services</option>
          <option value="https://www.bseindia.com/investors/appli_check.aspx" ${selectedRegistrar.includes('bseindia') ? 'selected' : ''}>BSE India IPO Status</option>
          <option value="https://www.nseindia.com/products/dynaContent/equities/ipos/ipo_login.jsp" ${selectedRegistrar.includes('nseindia') ? 'selected' : ''}>NSE India IPO Status</option>
        </select>
      </div>
      <div class="section-heading" style="margin-top:10px;">2️⃣ Family Member PAN Add Karein</div>
      <div class="form-grid">
        <div class="form-field"><input type="text" id="panName" placeholder="Name (e.g. Papa)"></div>
        <div class="form-field"><input type="text" id="panNumber" placeholder="PAN (ABCDE1234F)" maxlength="10" style="text-transform:uppercase;"></div>
      </div>
      <button class="btn-primary-full" style="background:#15803d;margin-top:0;" onclick="addFamilyPan()">+ Save Family PAN</button>

      ${familyPans.length > 0 ? `
        <div style="margin-top:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <b style="font-size:12.5px;">Saved PANs (${familyPans.length})</b>
            <button class="btn-copy-open" style="background:#1d4ed8;" onclick="startFamilyQueue()">⚡ Check All 1-by-1</button>
          </div>
          ${activeQueueMember ? `
            <div class="queue-box">
              <div><b>Checking (${queueIndex + 1}/${familyPans.length}):</b> ${escapeHtml(activeQueueMember.name)} — <b>${escapeHtml(activeQueueMember.pan)}</b> ✅ (Copied!)</div>
              <div class="queue-btns">
                <button class="btn-copy-open" onclick="openRegistrarWithPan('${activeQueueMember.pan}')">Open Site & Paste ↗</button>
                <button class="btn-copy-open" style="background:#1d4ed8;" onclick="nextFamilyQueue()">Next →</button>
                <button class="del-btn" onclick="stopFamilyQueue()">Close</button>
              </div>
            </div>
          ` : ""}
          ${familyPans.map((p, idx) => `
            <div class="pan-row">
              <div class="pan-info"><b>${escapeHtml(p.name)}</b><small>${escapeHtml(p.pan)}</small></div>
              <div class="pan-actions">
                <button class="btn-copy-open" onclick="openRegistrarWithPan('${p.pan}')">Copy & Check ↗</button>
                <button class="del-btn" onclick="deleteFamilyPan(${idx})">✕</button>
              </div>
            </div>
          `).join("")}
        </div>
      ` : `<p style="font-size:11.5px;color:#64748b;margin-top:8px;">Abhi koi Family PAN save nahi hai. Upar se add karein.</p>`}
    </div>
  `;
}

async function addFamilyPan() {
  const name = document.getElementById("panName").value.trim();
  const pan = document.getElementById("panNumber").value.trim().toUpperCase();
  if (!name) return showNotice("Naam likhein!");
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan)) return showNotice("Sahi 10-digit PAN daalein (e.g. ABCDE1234F)");
  const entry = { name, pan };
  if (window.hdAuth && window.hdAuth.hasAdvanceAccess()) {
    try {
      const docId = await window.hdAuth.syncFamilyPanAdd(name, pan);
      if (docId) entry.id = docId;
    } catch (_) {}
  }
  familyPans.push(entry);
  localStorage.setItem("hdFamilyPans", JSON.stringify(familyPans));
  renderAllotmentPage();
  showNotice(`${name} ka PAN save ho gaya!`);
}
function deleteFamilyPan(idx) {
  const removed = familyPans[idx];
  familyPans.splice(idx, 1);
  localStorage.setItem("hdFamilyPans", JSON.stringify(familyPans));
  if (removed && removed.id && window.hdAuth && window.hdAuth.hasAdvanceAccess()) {
    window.hdAuth.syncFamilyPanDelete(removed.id).catch(() => {});
  }
  queueIndex = -1;
  renderAllotmentPage();
}
function openRegistrarWithPan(pan) {
  copyTextSafe(pan);
  showNotice("PAN Copied: " + pan + " — Website par Paste karein!");
  if (window.HdAndroid && typeof window.HdAndroid.openExternalUrl === "function") {
    window.HdAndroid.openExternalUrl(selectedRegistrar);
    return;
  }
  const a = document.createElement("a");
  a.href = selectedRegistrar;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.click();
}
function startFamilyQueue() { if (!familyPans.length) return; queueIndex = 0; copyTextSafe(familyPans[0].pan); renderAllotmentPage(); }
function nextFamilyQueue() { if (queueIndex + 1 < familyPans.length) { queueIndex++; copyTextSafe(familyPans[queueIndex].pan); renderAllotmentPage(); } else { showNotice("Sab family PANs check ho gaye!"); queueIndex = -1; renderAllotmentPage(); } }
function stopFamilyQueue() { queueIndex = -1; renderAllotmentPage(); }

function toggleSave(id) {
  const sid = String(id);
  if (savedIds.includes(sid)) savedIds = savedIds.filter(item => item !== sid);
  else savedIds.push(sid);
  localStorage.setItem("hdIpoSaved", JSON.stringify(savedIds));
  if (window.hdAuth && window.hdAuth.hasAdvanceAccess()) {
    window.hdAuth.syncSavedIds(savedIds).catch(() => {});
  }
  const btn = document.getElementById("modalSaveBtn");
  if (btn) btn.textContent = savedIds.includes(sid) ? "★ Saved" : "☆ Save";
  if (currentPage === "watchlist") renderSavedPage();
}

let activeAnalysisIpoId = null;

function hasAdvanceUnlocked() {
  return true;
}

function applyFinancialsReportToIpo(ipo, finData) {
  if (!finData || !finData.found) return false;
  ipo.financialsLoaded = true;
  ipo.financialsUnavailable = false;
  ipo.rhpSourceUrl = finData.sourceUrl || "";

  if (Array.isArray(finData.financials) && finData.financials.length) {
    ipo.financials = finData.financials.map(f => ({
      year: f.period || "-",
      revenue: f.revenue || "-",
      profit: f.profit || "-",
      ebitda: f.ebitda || "-",
      netWorth: f.netWorth || "-",
      assets: f.assets || "-",
      borrowing: f.borrowing || "-",
      profitNum: f.profitNum
    }));
  }

  const k = finData.kpis || {};
  ipo.kpis = k;
  if (k.prePe != null && k.prePe > 0) ipo.pe = Number(k.prePe);
  else if (k.postPe != null && k.postPe > 0) ipo.pe = Number(k.postPe);
  if (k.roeNum != null) ipo.roeVal = Number(k.roeNum);
  if (k.debtToEquityNum != null) ipo.debtToEquityNum = Number(k.debtToEquityNum);

  const peLabel = (k.prePe && k.postPe)
    ? `Pre ${k.prePe}x / Post ${k.postPe}x`
    : (k.prePe ? `${k.prePe}x (Pre)` : (k.postPe ? `${k.postPe}x (Post)` : (ipo.pe ? `${ipo.pe}x` : "N/A")));

  ipo.fundamentals = {
    peRatio: peLabel,
    roe: k.roe || (ipo.roeVal ? `${ipo.roeVal}%` : "N/A"),
    roce: k.roce || "",
    debtToEquity: k.debtToEquity || ipo.fundamentals?.debtToEquity || "N/A",
    patMargin: k.patMargin || "",
    ebitdaMargin: k.ebitdaMargin || "",
    pb: k.pb || "",
    marketCap: k.marketCap || ""
  };

  const det = finData.issueDetails || {};
  if (det.lotSize && det.lotSize > 0) ipo.lotSize = det.lotSize;
  if (det.minInvest) ipo.minInvest = det.minInvest;
  if (det.ofsPct != null) {
    ipo.ofsPercent = Number(det.ofsPct);
    ipo.ofsPctKnown = true;
  }
  if (det.freshIssuePct != null && det.ofsPct != null) {
    ipo.freshIssue = `${det.freshIssuePct}% Fresh / ${det.ofsPct}% OFS`;
  } else if (det.freshIssue || det.ofs) {
    ipo.freshIssue = [det.freshIssue ? `Fresh: ${det.freshIssue}` : "", det.ofs ? `OFS: ${det.ofs}` : ""].filter(Boolean).join(" | ");
  }
  if (det.registrar) {
    const cleanReg = sanitizeRegistrarName(det.registrar);
    if (cleanReg && cleanReg !== "Check RHP") ipo.registrar = cleanReg;
  }
  if (det.issueSize && (!ipo.issueSize || ipo.issueSize === "NSE/BSE")) ipo.issueSize = det.issueSize;
  if (det.priceBand) {
    if (!ipo.priceBand || ipo.priceBand === "TBA" || ipo.priceBand === "₹100") ipo.priceBand = det.priceBand;
    if (!ipo.issuePrice || ipo.issuePrice <= 0) {
      const parsedUpper = parseUpperBandPrice(det.priceBand);
      if (parsedUpper > 0) ipo.issuePrice = parsedUpper;
    }
  }
  if (ipo.lotSize > 1 && ipo.issuePrice > 0 && (!ipo.minInvest || ipo.minInvest === "TBA" || ipo.minInvest === "Check Lot")) {
    ipo.minInvest = `₹${Math.round(ipo.issuePrice * ipo.lotSize).toLocaleString("en-IN")}`;
  }
  if (det.listingDate && (!ipo.listingDate || ipo.listingDate === "TBA")) ipo.listingDate = det.listingDate;
  if (det.listingDate && !ipo.listingIso) {
    const parsedList = parseLooseDateToIso(det.listingDate);
    if (parsedList) ipo.listingIso = parsedList;
  }
  if (det.allotmentDate) {
    ipo.allotmentDate = det.allotmentDate;
    const parsedAllot = parseLooseDateToIso(det.allotmentDate);
    if (parsedAllot) ipo.allotmentIso = parsedAllot;
  }
  if (det.openDate && !ipo.openIso) {
    const parsedOpen = parseLooseDateToIso(det.openDate);
    if (parsedOpen) ipo.openIso = parsedOpen;
  }
  if (det.closeDate && !ipo.closeIso) {
    const parsedClose = parseLooseDateToIso(det.closeDate);
    if (parsedClose) ipo.closeIso = parsedClose;
  }
  if (ipo.smartMoney && (ipo.allotmentIso || ipo.listingIso)) {
    const locks = computeAnchorLockInDates(ipo.allotmentIso, ipo.listingIso, ipo.smartMoney.anchorLockIn30, ipo.smartMoney.anchorLockIn90);
    ipo.smartMoney.anchorLockIn30 = locks.lock30;
    ipo.smartMoney.anchorLockIn90 = locks.lock90;
  }

  const fs = finData.subscription || {};
  if (fs.totalNum != null && fs.totalNum > 0) {
    const mergedTot = Math.max(Number(ipo.totalSubNum) || 0, Number(fs.totalNum));
    ipo.totalSubNum = mergedTot;
    ipo.subscription.total = `${mergedTot.toFixed(2)}x`;
  } else if (fs.total && (ipo.subscription.total === "View" || ipo.subscription.total === "0.0x")) {
    ipo.subscription.total = fs.total;
  }
  if (fs.qibNum != null && fs.qibNum > 0) {
    const mergedQib = Math.max(Number(ipo.qibSub) || 0, Number(fs.qibNum));
    ipo.qibSub = mergedQib;
    ipo.subscription.qib = `${mergedQib.toFixed(2)}x`;
  }
  const fsNiiNum = parseSubMultipleVal(fs.nii);
  if (fsNiiNum > 0) {
    const mergedNii = Math.max(Number(ipo.niiSub) || 0, fsNiiNum);
    ipo.niiSub = mergedNii;
    ipo.subscription.nii = `${mergedNii.toFixed(2)}x`;
  } else if (fs.nii && ipo.subscription.nii === "-") {
    ipo.subscription.nii = fs.nii;
  }
  if (fs.retail && ipo.subscription.retail === "-") ipo.subscription.retail = fs.retail;
  if (fs.applications) ipo.subscription.applications = fs.applications;
  if (fs.asOn) ipo.subscription.asOn = fs.asOn;

  if (finData.business) ipo.business = finData.business;
  if (finData.analysis) ipo.deepAnalysis = { ...finData.analysis };
  return true;
}

async function fetchIpoFinancialsUnified(ipo) {
  if (isNativeApkRuntime) {
    if (typeof window.fetchNativeIpoFinancialsReport === "function") {
      return window.fetchNativeIpoFinancialsReport(ipo.name, ipo.slug || "").catch(() => null);
    }
    return null;
  }
  const finUrl = `/api/hdipo/financials?name=${encodeURIComponent(ipo.name)}&slug=${encodeURIComponent(ipo.slug || "")}`;
  const res = await fetch(finUrl).catch(() => null);
  if (res && res.ok) {
    return res.json().catch(() => null);
  }
  return null;
}

async function fetchMarketQuoteUnified(ipo) {
  const sym = String(ipo.symbol || "").trim();
  const name = String(ipo.name || "").trim();
  const board = ipo.category || "mainboard";
  const listingIso = ipo.listingIso || "";
  if (isNativeApkRuntime) {
    if (typeof window.fetchNativeMarketQuote === "function") {
      return window.fetchNativeMarketQuote(sym, name, board, listingIso).catch(() => null);
    }
    return null;
  }
  const url = `/api/hdipo/market-quote?symbol=${encodeURIComponent(sym)}&name=${encodeURIComponent(name)}&board=${encodeURIComponent(board)}&listingIso=${encodeURIComponent(listingIso)}`;
  const res = await fetch(url).catch(() => null);
  if (res && res.ok) {
    return res.json().catch(() => null);
  }
  return null;
}

const prewarmInFlight = new Set();
async function prewarmLiveIpoFinancials() {
  const candidates = remoteIPOs
    .filter(ipo => (ipo.status === "live" || ipo.status === "open" || ipo.status === "upcoming") && !ipo.financialsLoaded && !prewarmInFlight.has(String(ipo.id)))
    .slice(0, 8);
  if (!candidates.length) return;

  let anyUpdated = false;
  await Promise.all(candidates.map(async (ipo) => {
    const key = String(ipo.id);
    prewarmInFlight.add(key);
    try {
      // Instant 0ms pre-bundled financials inside standalone APK if available
      if (isNativeApkRuntime && typeof window.getBundledIpoFinancialsInstant === "function") {
        const instantFin = window.getBundledIpoFinancialsInstant(ipo.name, ipo.slug || "");
        if (instantFin && applyFinancialsReportToIpo(ipo, instantFin)) {
          runAutoAnalyst(ipo);
          anyUpdated = true;
          return;
        }
      }
      const finData = await fetchIpoFinancialsUnified(ipo);
      if (finData && applyFinancialsReportToIpo(ipo, finData)) {
        runAutoAnalyst(ipo);
        anyUpdated = true;
      }
    } catch (_) {
      // ignore background prewarm failure
    } finally {
      prewarmInFlight.delete(key);
    }
  }));

  if (anyUpdated) {
    saveRemoteIposCache();
    renderCurrentPage();
  }
}

async function openAnalysis(id) {
  let ipo = getAllIPOs().find(item => String(item.id) === String(id));
  if (!ipo) return;
  activeAnalysisIpoId = String(ipo.id);

  const unlocked = hasAdvanceUnlocked();
  if (unlocked && window.hdAuth) {
    window.hdAuth.logIpoAdvanceView(ipo.name, ipo.category).catch(() => {});
  }

  // In standalone APK, immediately hydrate from pre-bundled 3-year financials if available (0ms load)
  if (unlocked && !ipo.financialsLoaded && isNativeApkRuntime && typeof window.getBundledIpoFinancialsInstant === "function") {
    const instantFin = window.getBundledIpoFinancialsInstant(ipo.name, ipo.slug || "");
    if (instantFin && applyFinancialsReportToIpo(ipo, instantFin)) {
      ipo = runAutoAnalyst(ipo);
    }
  }

  const lcNow = getIpoLifecycleInfo(ipo, getTodayIstIso());
  const shouldFetchQuote =
    !ipo.marketQuoteLoaded &&
    (lcNow.stage === "listed" || Number(ipo.listPrice) > 0 || Number(ipo.currPrice) > 0);
  const needsFetch = (unlocked && !ipo.financialsLoaded) || shouldFetchQuote;
  drawModal(ipo, unlocked && !ipo.financialsLoaded);

  if (!needsFetch) return;

  try {
    const [finData, detRes, subRes, quoteData] = await Promise.all([
      (unlocked && !ipo.financialsLoaded) ? fetchIpoFinancialsUnified(ipo) : Promise.resolve(null),
      (unlocked && !ipo.financialsLoaded && ipo.slug) ? hdFetchText(`https://ipos.markets/data/issue/${ipo.slug}.json?v=${Date.now()}`).catch(() => null) : Promise.resolve(null),
      (unlocked && !ipo.financialsLoaded && ipo.slug) ? hdFetchText(`https://ipos.markets/api/v1/subscription?symbol=${encodeURIComponent(ipo.slug)}`).catch(() => null) : Promise.resolve(null),
      shouldFetchQuote ? fetchMarketQuoteUnified(ipo) : Promise.resolve(null)
    ]);

    if (shouldFetchQuote) {
      ipo.marketQuoteLoaded = true;
      ipo.marketQuoteFetchedAt = Date.now();
      if (quoteData && quoteData.found) {
        ipo.marketQuote = quoteData;
        if (quoteData.close > 0 && (!ipo.currPrice || quoteData.source)) ipo.currPrice = Number(quoteData.close);
        const qListOpen = Number(quoteData.listingDayOhlc?.open || 0) || Number(quoteData.open || 0);
        if (qListOpen > 0 && !ipo.listPrice) ipo.listPrice = qListOpen;
        if (ipo.issuePrice > 0) {
          if (ipo.listPrice > 0) ipo.listingGainPct = +(((ipo.listPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(2);
          if (ipo.currPrice > 0) ipo.currGainPct = +(((ipo.currPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(2);
          if (ipo.listingGainPct != null || ipo.currGainPct != null) {
            ipo.actualListingGain = ipo.listingGainPct != null ? ipo.listingGainPct : ipo.currGainPct;
          }
        }
      }
    }

    if (detRes && detRes.ok) {
      const d = await detRes.json();
      if (d.pe || d.fundamentals?.pe) ipo.pe = Number(d.pe || d.fundamentals.pe);
      if (d.roe || d.fundamentals?.roe) ipo.roeVal = Number(d.roe || d.fundamentals.roe);
      if (d.ofs_pct != null) { ipo.ofsPercent = Number(d.ofs_pct); ipo.ofsPctKnown = true; ipo.freshIssue = `${100 - ipo.ofsPercent}% Fresh / ${ipo.ofsPercent}% OFS`; }
      if (Array.isArray(d.financials) && d.financials.length) {
        ipo.financials = d.financials.map(f => ({
          year: f.year || f.fy || "-",
          revenue: f.revenue ? `₹${f.revenue} Cr` : "-",
          profit: (f.pat ?? f.profit) != null ? `₹${f.pat ?? f.profit} Cr` : "-",
          netWorth: f.net_worth ? `₹${f.net_worth} Cr` : "-",
          borrowing: "-",
          profitNum: (f.pat ?? f.profit) != null ? Number(f.pat ?? f.profit) : null
        }));
      }
      if (d.registrar || d.registrar_slug) {
        const rawReg = d.registrar || String(d.registrar_slug).replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
        const cleanReg = sanitizeRegistrarName(rawReg);
        if (cleanReg && cleanReg !== "Check RHP") ipo.registrar = cleanReg;
      }
      if (d.current_price || d.cmp) ipo.currPrice = Number(d.current_price || d.cmp);
      if (d.issue_price_clean) {
        ipo.issuePrice = Number(d.issue_price_clean);
        if (!ipo.priceBand || ipo.priceBand === "TBA") ipo.priceBand = `₹${ipo.issuePrice}`;
        if (ipo.lotSize > 1 && (!ipo.minInvest || ipo.minInvest === "TBA" || ipo.minInvest === "Check Lot")) {
          ipo.minInvest = `₹${Math.round(ipo.issuePrice * ipo.lotSize).toLocaleString("en-IN")}`;
        }
      }
      if (ipo.issuePrice > 0) {
        if (ipo.listPrice > 0) ipo.listingGainPct = +(((ipo.listPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(2);
        if (ipo.currPrice > 0) ipo.currGainPct = +(((ipo.currPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(2);
        if (ipo.listingGainPct != null || ipo.currGainPct != null) {
          ipo.actualListingGain = ipo.listingGainPct != null ? ipo.listingGainPct : ipo.currGainPct;
        }
      }
      if (Array.isArray(d.lockins) && d.lockins.length) {
        if (d.lockins[0]?.date) ipo.smartMoney.anchorLockIn30 = d.lockins[0].date;
        if (d.lockins[1]?.date) ipo.smartMoney.anchorLockIn90 = d.lockins[1].date;
      }
      const latestSub = d.subscription?.latest;
      if (latestSub) {
        if (latestSub.total_times != null && Number(latestSub.total_times) > 0) {
          const mergedTot = Math.max(Number(ipo.totalSubNum) || 0, Number(latestSub.total_times));
          ipo.totalSubNum = mergedTot;
          ipo.subscription.total = mergedTot.toFixed(2) + "x";
        }
        const qibT = extractCategorySub(latestSub.categories, "qib");
        const niiT = extractCategorySub(latestSub.categories, "non institutional");
        const retT = extractCategorySub(latestSub.categories, "retail");
        if (qibT > 0) {
          const mergedQib = Math.max(Number(ipo.qibSub) || 0, qibT);
          ipo.qibSub = mergedQib;
          ipo.subscription.qib = mergedQib.toFixed(2) + "x";
        }
        if (niiT > 0) {
          const mergedNii = Math.max(Number(ipo.niiSub) || 0, niiT);
          ipo.niiSub = mergedNii;
          ipo.subscription.nii = mergedNii.toFixed(2) + "x";
        }
        if (retT > 0 && ipo.subscription.retail === "-") ipo.subscription.retail = retT.toFixed(2) + "x";
      }
    }

    if (subRes && subRes.ok) {
      const s = await subRes.json();
      const tot = s.total_times ?? s.lower_bound_times;
      if (tot != null && Number(tot) > 0) {
        const mergedTot = Math.max(Number(ipo.totalSubNum) || 0, Number(tot));
        ipo.totalSubNum = mergedTot;
        ipo.subscription.total = mergedTot.toFixed(2) + "x";
      }
      if (s.categories?.QIB?.times != null && Number(s.categories.QIB.times) > 0) {
        const mergedQib = Math.max(Number(ipo.qibSub) || 0, Number(s.categories.QIB.times));
        ipo.qibSub = mergedQib;
        ipo.subscription.qib = mergedQib.toFixed(2) + "x";
      }
      if (s.categories?.NII?.times != null && Number(s.categories.NII.times) > 0) {
        const mergedNii = Math.max(Number(ipo.niiSub) || 0, Number(s.categories.NII.times));
        ipo.niiSub = mergedNii;
        ipo.subscription.nii = mergedNii.toFixed(2) + "x";
      }
      if (s.categories?.RII?.times != null && ipo.subscription.retail === "-") ipo.subscription.retail = Number(s.categories.RII.times).toFixed(2) + "x";
    }

    // Merge 3-4 Year RHP Financials, Ratios, Business Strengths & Deep Strength vs Demand Analysis
    if (finData && finData.found) {
      applyFinancialsReportToIpo(ipo, finData);
    }

    if (!ipo.financialsLoaded) {
      ipo.fundamentals = {
        peRatio: ipo.pe ? `${ipo.pe}x` : "N/A",
        roe: ipo.roeVal ? `${ipo.roeVal}%` : "N/A",
        debtToEquity: ipo.fundamentals?.debtToEquity || "N/A"
      };
      if (!Array.isArray(ipo.financials) || !ipo.financials.length || ipo.financials[0]?.revenue === "Tap to Load RHP") {
        ipo.financialsUnavailable = true;
      }
    }

    ipo = runAutoAnalyst(ipo);
    evaluatePriceAlertsForIpo(ipo);
    saveRemoteIposCache();
    renderCurrentPage();
    if (activeAnalysisIpoId === String(ipo.id)) {
      drawModal(ipo, false);
    }
  } catch (_) {
    if (!ipo.financialsLoaded && (!Array.isArray(ipo.financials) || ipo.financials[0]?.revenue === "Tap to Load RHP")) {
      ipo.financialsUnavailable = true;
    }
    if (activeAnalysisIpoId === String(ipo.id)) {
      drawModal(ipo, false);
    }
  }
}

function drawModal(ipo, isLoading) {
  const isSaved = savedIds.includes(String(ipo.id));
  const safeId = String(ipo.id).replace(/'/g, "\\'");
  const da = ipo.deepAnalysis || null;
  const hasRealFinancials = Array.isArray(ipo.financials) && ipo.financials.length > 0 && ipo.financials[0].revenue !== "Tap to Load RHP";
  const hasDebtCol = hasRealFinancials && ipo.financials.some(f => f.borrowing && f.borrowing !== "-" && f.borrowing !== "");

  const businessVsDemandHtml = da ? `
    <div class="section-card">
      <div class="section-heading">🏢 Company Strong Hai ya 🔥 Sirf Market Demand?</div>
      <div class="biz-demand-grid">
        <div class="bd-box tone-${getScoreTone(da.businessScore)}">
          <div class="bd-label">🏢 Company Ka Kaam</div>
          <div class="bd-score">${da.businessScore}<span>/10</span></div>
          <div class="bd-bar"><div class="bd-fill" style="width:${Math.min(100, Math.round(da.businessScore * 10))}%"></div></div>
          <div class="bd-tag">${escapeHtml(da.businessLabel)}</div>
        </div>
        <div class="bd-box tone-${getScoreTone(da.demandScore)}">
          <div class="bd-label">🔥 Market Demand</div>
          <div class="bd-score">${da.demandScore}<span>/10</span></div>
          <div class="bd-bar"><div class="bd-fill" style="width:${Math.min(100, Math.round(da.demandScore * 10))}%"></div></div>
          <div class="bd-tag">${escapeHtml(da.demandLabel)}</div>
        </div>
      </div>

      <div class="diagnosis-box diag-${escapeHtml(da.verdictType || "weak")}">
        <div class="diag-title">${escapeHtml(da.verdictHeadline)}</div>
        <div class="diag-desc">${escapeHtml(da.verdictSummary)}</div>
      </div>

      ${Array.isArray(da.businessReasons) && da.businessReasons.length ? `
        <div class="mini-subhead">Company Fundamentals Check:</div>
        <ul class="pm-list compact-list">${da.businessReasons.map(r => `<li>• ${escapeHtml(r)}</li>`).join("")}</ul>
      ` : ""}
      ${Array.isArray(da.demandReasons) && da.demandReasons.length ? `
        <div class="mini-subhead" style="margin-top:8px;">Market Demand Check:</div>
        <ul class="pm-list compact-list">${da.demandReasons.map(r => `<li>• ${escapeHtml(r)}</li>`).join("")}</ul>
      ` : ""}
    </div>
  ` : "";

  const growthStripHtml = (da && (da.revGrowthPct != null || da.patGrowthPct != null)) ? `
    <div class="growth-strip">
      <div class="growth-pill">
        <small>Revenue YoY</small>
        <strong class="${da.revGrowthPct != null && da.revGrowthPct >= 0 ? 'gmp-green' : 'gmp-red'}">
          ${da.revGrowthPct != null ? (da.revGrowthPct > 0 ? '+' : '') + da.revGrowthPct + '%' : 'N/A'}
        </strong>
      </div>
      <div class="growth-pill">
        <small>Profit (PAT) YoY</small>
        <strong class="${da.patGrowthPct != null && da.patGrowthPct >= 0 ? 'gmp-green' : 'gmp-red'}">
          ${da.patGrowthPct != null ? (da.patGrowthPct > 0 ? '+' : '') + da.patGrowthPct + '%' : 'N/A'}
        </strong>
      </div>
      <div class="growth-pill">
        <small>Profit Track</small>
        <strong class="${da.allProfitable ? 'gmp-green' : 'gmp-red'}">
          ${da.allProfitable ? 'Consistent ✅' : 'Loss Year ⚠️'}
        </strong>
      </div>
    </div>
  ` : "";

  const financialsBodyHtml = hasRealFinancials ? `
    ${growthStripHtml}
    <div class="fin-table-wrap">
      <table class="fin-table">
        <thead>
          <tr>
            <th>Period</th>
            <th>Revenue</th>
            <th>Profit (PAT)</th>
            <th>Net Worth</th>
            ${hasDebtCol ? "<th>Debt</th>" : ""}
          </tr>
        </thead>
        <tbody>
          ${ipo.financials.map(f => {
            const isLoss = (f.profitNum != null && f.profitNum < 0) || String(f.profit || "").trim().startsWith("-");
            const patColor = isLoss ? "#dc2626" : "#15803d";
            return `<tr>
              <td><b>${escapeHtml(f.year)}</b></td>
              <td>${escapeHtml(f.revenue)}</td>
              <td style="color:${patColor};font-weight:700;">${escapeHtml(f.profit)}</td>
              <td>${escapeHtml(f.netWorth)}</td>
              ${hasDebtCol ? `<td>${escapeHtml(f.borrowing || "-")}</td>` : ""}
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>
    <div class="fin-footnote">RHP Restated Financials (₹ Crore mein) • Latest period upar dikhaya gaya hai.</div>
  ` : (isLoading ? `
    <p class="fin-loading">⏳ Pichhle 3–4 saal ka RHP Revenue, Profit, Net Worth aur Debt data fetch ho raha hai...</p>
  ` : `
    <p class="fin-empty">Is purane ya unlisted IPO ka 3-saal ka RHP financial table abhi exchange directory mein available nahi hai.</p>
  `);

  const businessOverviewHtml = (ipo.business && (ipo.business.about || (ipo.business.strengths && ipo.business.strengths.length))) ? `
    <div class="section-card">
      <div class="section-heading">🏭 Company Kya Kaam Karti Hai & Strengths</div>
      ${ipo.business.about ? `<p class="about-text">${escapeHtml(ipo.business.about)}</p>` : ""}
      ${Array.isArray(ipo.business.strengths) && ipo.business.strengths.length ? `
        <div class="mini-subhead" style="margin-top:8px;">Key Competitive Strengths:</div>
        <ul class="pm-list compact-list">
          ${ipo.business.strengths.slice(0, 5).map(s => `<li>✅ ${escapeHtml(s)}</li>`).join("")}
        </ul>
      ` : ""}
    </div>
  ` : "";

  const roeRoceVal = [ipo.fundamentals.roe, ipo.fundamentals.roce ? `ROCE ${ipo.fundamentals.roce}` : ""].filter(Boolean).join(" | ");
  const debtMarginVal = [
    ipo.fundamentals.debtToEquity ? `D/E ${ipo.fundamentals.debtToEquity}` : "",
    ipo.fundamentals.patMargin ? `PAT ${ipo.fundamentals.patMargin}` : ""
  ].filter(Boolean).join(" | ") || "N/A";

  const unlocked = hasAdvanceUnlocked();
  const modalLc = getIpoLifecycleInfo(ipo, getTodayIstIso());
  const modalMktOpen = isIndianMarketOpenNow();
  const modalListPrice = Number(ipo.listPrice) || 0;
  const modalListPct = ipo.listingGainPct != null && Number.isFinite(Number(ipo.listingGainPct))
    ? Number(ipo.listingGainPct)
    : (modalListPrice > 0 && ipo.issuePrice > 0 ? +(((modalListPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(1) : null);
  const modalCurrPrice = Number(ipo.currPrice) || modalListPrice;
  const modalCurrPct = ipo.currGainPct != null && Number.isFinite(Number(ipo.currGainPct))
    ? Number(ipo.currGainPct)
    : (modalCurrPrice > 0 && ipo.issuePrice > 0 ? +(((modalCurrPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(1) : modalListPct);
  const modalListTone = modalListPct != null ? (modalListPct >= 0 ? "gmp-green" : "gmp-red") : "";
  const modalCurrTone = modalCurrPct != null ? (modalCurrPct >= 0 ? "gmp-green" : "gmp-red") : "";
  const modalOfferClean = formatOfferPriceClean(ipo.priceBand, ipo.issuePrice);
  const modalOfferLabel = modalOfferClean === "TBA" ? "TBA" : `₹${modalOfferClean}`;
  const modalPendingTxt = !ipo.marketQuoteLoaded ? "Syncing..." : "N/A";
  const showModalPriceStrip = modalLc.stage === "listed" || modalListPrice > 0 || modalCurrPrice > 0;
  const modalHeroPriceStripHtml = showModalPriceStrip ? `
    <div class="modal-price-strip">
      <div class="mps-box">
        <small>Offer Price</small>
        <strong>${escapeHtml(modalOfferLabel)}</strong>
      </div>
      <div class="mps-box">
        <small>Listing Price</small>
        <strong class="${modalListPrice > 0 ? modalListTone : ""}">${modalListPrice > 0 ? escapeHtml(formatPriceRupee(modalListPrice)) : modalPendingTxt}</strong>
        ${modalListPrice > 0 && modalListPct != null ? `<span class="mps-pct ${modalListTone}">${escapeHtml(formatSignedPct(modalListPct))}</span>` : ""}
      </div>
      <div class="mps-box">
        <small class="mps-live-lbl">${modalMktOpen ? `<span class="live-mkt-dot"></span>Current Price` : "Closing Price"}</small>
        <strong class="${modalCurrPrice > 0 ? modalCurrTone : ""}">${modalCurrPrice > 0 ? escapeHtml(formatPriceRupee(modalCurrPrice)) : modalPendingTxt}</strong>
        ${modalCurrPrice > 0 && modalCurrPct != null ? `<span class="mps-pct ${modalCurrTone}">${escapeHtml(formatSignedPct(modalCurrPct))}</span>` : ""}
      </div>
    </div>
  ` : "";
  const modalPriceRowsHtml = (modalListPrice > 0 || modalCurrPrice > 0) ? `
      ${modalListPrice > 0 ? `<div class="kv-row"><span class="kv-label">Listing Price</span><span class="kv-val ${modalListTone}">${escapeHtml(formatPriceRupee(modalListPrice))}${modalListPct != null ? ` (${escapeHtml(formatSignedPct(modalListPct))})` : ""}</span></div>` : ""}
      ${modalCurrPrice > 0 ? `<div class="kv-row"><span class="kv-label">${modalMktOpen ? "Current Price (Live)" : "Closing Price"}</span><span class="kv-val ${modalCurrTone}">${escapeHtml(formatPriceRupee(modalCurrPrice))}${modalCurrPct != null ? ` (${escapeHtml(formatSignedPct(modalCurrPct))})` : ""}</span></div>` : ""}
  ` : "";

  const advanceLockedHtml = `
    <div class="section-card">
      <div class="section-heading">📋 Basic Issue Details (Sabke Liye Free)</div>
      <div class="kv-row"><span class="kv-label">Issue Price / Size</span><span class="kv-val">${escapeHtml(ipo.priceBand)} | ${escapeHtml(ipo.issueSize)}</span></div>
      ${modalPriceRowsHtml}
      <div class="kv-row"><span class="kv-label">Dates / Status</span><span class="kv-val">${escapeHtml(ipo.dates)} (${escapeHtml(modalLc.label)})</span></div>
      <div class="kv-row"><span class="kv-label">Subscription (Tot / QIB / NII / Ret)</span><span class="kv-val">${escapeHtml(ipo.subscription.total)} | ${escapeHtml(ipo.subscription.qib)} / ${escapeHtml(ipo.subscription.nii)} / ${escapeHtml(ipo.subscription.retail)}</span></div>
      <div class="kv-row" style="border:none;"><span class="kv-label">Registrar</span><span class="kv-val">${escapeHtml(ipo.registrar)}</span></div>
    </div>

    <div class="advance-lock-card">
      <span class="lock-badge">🔒 ADVANCE DATA ANALYSIS</span>
      <h3>3–4 Saal ka Pichhla Data & Deep Analysis Unlock Karein</h3>
      <p>Basic details sabko free dikhti hain. Advance research aur targets dekhne ke liye sirf 1 baar Free Mobile Login karein:</p>
      <ul class="lock-features">
        <li>🏢 <b>Company Strong Hai ya Sirf Market Demand?</b> (Business vs Demand Score)</li>
        <li>📊 <b>3–4 Saal ka RHP Pichhla Data</b> (Revenue, Profit, Net Worth, Debt & YoY Growth)</li>
        <li>🏦 <b>Full Ratios & Strengths</b> (Pre/Post P/E, ROE, ROCE, Debt/Equity, Fresh vs OFS)</li>
        <li>📈 <b>Post-Listing Target 1, Target 2, Stop Loss</b> & Live Price Analyzer</li>
      </ul>
      <button class="google-btn" onclick="openAuthModal('${safeId}')">📱 Mobile OTP Login & Free Unlock →</button>
    </div>
  `;

  const advanceUnlockedHtml = `
      ${businessVsDemandHtml}

      <div class="section-card">
        <div class="section-heading">📊 Pichhla Data (${hasRealFinancials ? ipo.financials.length + " Periods" : "3-Year"} Financials)</div>
        ${financialsBodyHtml}
      </div>

      <div class="section-card">
        <div class="section-heading">✅ Plus Points & ⚠️ Risks</div>
        <ul class="pm-list">${ipo.plusPoints.map(p => `<li>🟢 ${escapeHtml(p)}</li>`).join("")}</ul>
        <ul class="pm-list" style="margin-top:8px;">${ipo.minusPoints.map(m => `<li>🔴 ${escapeHtml(m)}</li>`).join("")}</ul>
        ${(() => { const st = classifyIpoSectorTrend(ipo); return `<ul class="pm-list" style="margin-top:8px;"><li>${st.icon} ${escapeHtml(st.text)}</li></ul>`; })()}
      </div>

      ${businessOverviewHtml}

      <div class="section-card">
        <div class="section-heading">🏦 Fundamental Ratios + Subscription + Registrar</div>
        <div class="kv-row"><span class="kv-label">Issue Price / Size</span><span class="kv-val">${escapeHtml(ipo.priceBand)} | ${escapeHtml(ipo.issueSize)}</span></div>
        ${modalPriceRowsHtml}
        <div class="kv-row"><span class="kv-label">Lot Size / Min Invest</span><span class="kv-val">${ipo.lotSize > 1 ? `${ipo.lotSize} Shares` : "Check Lot"} | ${escapeHtml(ipo.minInvest)}</span></div>
        <div class="kv-row"><span class="kv-label">P/E Ratio</span><span class="kv-val">${escapeHtml(ipo.fundamentals.peRatio)}</span></div>
        <div class="kv-row"><span class="kv-label">ROE / ROCE</span><span class="kv-val">${escapeHtml(roeRoceVal || "N/A")}</span></div>
        <div class="kv-row"><span class="kv-label">Debt/Equity & Margin</span><span class="kv-val">${escapeHtml(debtMarginVal)}</span></div>
        ${ipo.fundamentals.marketCap || ipo.fundamentals.pb ? `<div class="kv-row"><span class="kv-label">Market Cap / P/B</span><span class="kv-val">${escapeHtml([ipo.fundamentals.marketCap, ipo.fundamentals.pb ? `P/B ${ipo.fundamentals.pb}` : ""].filter(Boolean).join(" | "))}</span></div>` : ""}
        <div class="kv-row"><span class="kv-label">Fresh vs OFS</span><span class="kv-val">${escapeHtml(ipo.freshIssue)}</span></div>
        <div class="kv-row"><span class="kv-label">Subscription (Tot / QIB / NII / Ret)</span><span class="kv-val">${escapeHtml(ipo.subscription.total)} | ${escapeHtml(ipo.subscription.qib)} / ${escapeHtml(ipo.subscription.nii)} / ${escapeHtml(ipo.subscription.retail)}</span></div>
        ${ipo.subscription.applications ? `<div class="kv-row"><span class="kv-label">Total Applications</span><span class="kv-val">${escapeHtml(ipo.subscription.applications)}${ipo.subscription.asOn ? ` (${escapeHtml(ipo.subscription.asOn)})` : ""}</span></div>` : ""}
        <div class="kv-row"><span class="kv-label">Anchor Lock-in (30 / 90 Day)</span><span class="kv-val">${escapeHtml(ipo.smartMoney.anchorLockIn30)} | ${escapeHtml(ipo.smartMoney.anchorLockIn90)}</span></div>
        <div class="kv-row" style="border:none;"><span class="kv-label">Registrar</span><span class="kv-val">${escapeHtml(ipo.registrar)}</span></div>
        ${ipo.rhpSourceUrl ? `<div style="margin-top:8px;text-align:right;"><a href="${escapeHtml(ipo.rhpSourceUrl)}" target="_blank" rel="noopener noreferrer" class="rhp-link">Official RHP / Detail Page ↗</a></div>` : ""}
      </div>

      ${buildLotCalculatorHtml(ipo, safeId)}

      ${buildPostListing2StageHtml(ipo, safeId)}
  `;

  analysisModal.innerHTML = `
    <div class="modal-header">
      <button class="back-btn" onclick="closeAnalysis()">← Back</button>
      <div class="modal-title">${escapeHtml(ipo.name)}</div>
      <button id="modalSaveBtn" class="save-btn" onclick="toggleSave('${safeId}')">${isSaved ? "★ Saved" : "☆ Save"}</button>
    </div>
    <div class="modal-body">
      ${isLoading && unlocked ? `<p class="loading-banner">⏳ 3–4 Saal ka RHP Pichhla Data (Financials), Ratios & Market Demand load ho raha hai...</p>` : ""}

      ${buildIpoTimelineStrip(ipo, getTodayIstIso())}

      <div class="section-card hero-decision">
        <div class="hero-top">
          <span class="verdict-pill ${getVerdictClass(ipo.verdict)}" style="font-size:13px;padding:6px 12px;">Faisla: ${escapeHtml(ipo.verdict)}</span>
          <div class="score-big">HD Score: ${ipo.score != null ? `${ipo.score}/10` : "RHP Pending"}</div>
        </div>
        ${modalHeroPriceStripHtml}
        <div class="summary-text">${escapeHtml(unlocked ? ipo.simpleSummary : `Issue Price ${ipo.priceBand} | Subscription ${ipo.subscription.total}. Full 3-Year Financials aur Company vs Market Demand analysis ke liye niche Login karein.`)}</div>
        <div class="horizon-grid">
          <div class="horizon-box"><small>Listing Gain</small><strong>${escapeHtml(ipo.listingGain)}</strong></div>
          <div class="horizon-box"><small>Short Term</small><strong>${escapeHtml(ipo.shortTerm)}</strong></div>
          <div class="horizon-box"><small>Long Term</small><strong>${escapeHtml(ipo.longTerm)}</strong></div>
        </div>
      </div>

      ${buildShareholderQuotaStrip(ipo, getTodayIstIso())}

      ${buildPriceAlertCardHtml(ipo, safeId)}

      ${unlocked ? advanceUnlockedHtml : advanceLockedHtml}

      <p class="disclaimer">Data powered by NSE/BSE/SEBI RHP & live exchange feeds. Educational purpose only — consult your advisor before investing.</p>
    </div>
  `;
  analysisModal.classList.remove("hidden");
  analysisModal.scrollTop = 0;
}

function closeAnalysis() {
  activeAnalysisIpoId = null;
  analysisModal.classList.add("hidden");
}

const customPostListingOhlc = {};

function parseSubMultipleVal(val) {
  if (val == null || val === "") return 0;
  const n = parseFloat(String(val).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function formatCompactVolume(vol) {
  const n = Number(vol);
  if (!Number.isFinite(n) || n <= 0) return "N/A";
  if (n >= 10000000) return `${(n / 10000000).toFixed(2)} Cr`;
  if (n >= 100000) return `${(n / 100000).toFixed(2)} L`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatRupeeNum(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return "N/A";
  return n % 1 === 0 ? `₹${n.toLocaleString("en-IN")}` : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function computePostListing2Stage(ipo, customInput) {
  const issuePrice = Number(ipo.issuePrice) > 0 ? Number(ipo.issuePrice) : 0;
  const qib = parseFloat(ipo.qibSub) || parseSubMultipleVal(ipo.subscription?.qib);
  const nii = parseFloat(ipo.niiSub) || parseSubMultipleVal(ipo.subscription?.nii);
  const ofsKnown = Boolean(ipo.ofsPctKnown || (ipo.freshIssue && ipo.freshIssue !== "Check RHP"));
  const ofsPct = parseFloat(ipo.ofsPercent) || 0;
  const freshPct = ofsKnown ? Math.max(0, Math.min(100, Math.round(100 - ofsPct))) : null;
  const pe = parseFloat(ipo.pe) || 0;
  const indPe = parseFloat(ipo.industryPe) || getSectorBenchmarkPe(ipo);
  const qibDisplay = qib > 0 ? `${Number(qib.toFixed(2))}x` : "0x";
  const niiDisplay = nii > 0 ? `${Number(nii.toFixed(2))}x` : "N/A";
  const mq = ipo.marketQuote && ipo.marketQuote.found ? ipo.marketQuote : null;
  const ov = customInput || customPostListingOhlc[String(ipo.id)] || null;

  // Real OHLCV resolution (Priority: User 3:30 PM verified entry > Live NSE/BSE Quote > Listing Open/Close feed)
  const open = ov && ov.open > 0
    ? Number(ov.open)
    : (mq && mq.open > 0 ? Number(mq.open) : (Number(ipo.listPrice) > 0 ? Number(ipo.listPrice) : 0));
  const high = ov && ov.high > 0
    ? Number(ov.high)
    : (mq && mq.high > 0 ? Number(mq.high) : 0);
  const low = ov && ov.low > 0
    ? Number(ov.low)
    : (mq && mq.low > 0 ? Number(mq.low) : 0);
  const close = ov && ov.close > 0
    ? Number(ov.close)
    : (mq && mq.close > 0 ? Number(mq.close) : (Number(ipo.listingClosePrice) > 0 ? Number(ipo.listingClosePrice) : (Number(ipo.currPrice) > 0 ? Number(ipo.currPrice) : 0)));
  const vwap = ov && ov.vwap > 0
    ? Number(ov.vwap)
    : (mq && mq.vwap > 0 ? Number(mq.vwap) : (high > 0 && low > 0 && close > 0 ? Number(((high + low + close) / 3).toFixed(2)) : 0));
  const volume = mq && mq.volume > 0 ? Number(mq.volume) : null;
  const volumeRatio = mq && mq.volumeRatio > 0 ? Number(mq.volumeRatio) : null;
  const deliveryPct = ov && ov.deliveryPct > 0 ? Number(ov.deliveryPct) : null;
  const hasRealOpen = open > 0;
  const hasRealOhlc = open > 0 && high > 0 && low > 0 && close > 0 && high >= low;

  const lcStage = getIpoLifecycleInfo(ipo, getTodayIstIso()).stage;
  const isListedStock = lcStage === "listed";

  // Pre-Open reference for Stage 1: Real Listing Open (or manual Pre-Open entry) only — never guess Stage-1 Target/SL from GMP before listing
  const stage1Open = hasRealOpen
    ? open
    : (isListedStock && close > 0 ? close : 0);
  const stage1OpenSource = hasRealOpen
    ? (ov && ov.open > 0 ? "Entered Pre-Open" : (mq ? `${mq.source} Open` : "Listing Open"))
    : (isListedStock
      ? (close > 0 ? "Latest Market Price" : "Live OHLC Unavailable")
      : "Pre-Open Pending");

  // --- STAGE 1: LISTING DAY MORNING CHECK ---
  let stage1 = { ready: false };
  if (stage1Open > 0 && issuePrice > 0) {
    const gapPct = Number((((stage1Open - issuePrice) / issuePrice) * 100).toFixed(1));
    const peAtOpen = pe > 0 ? Number((pe * (stage1Open / issuePrice)).toFixed(1)) : 0;

    let signalKey = "moderate";
    let signalLabel = "🟡 Moderate / Wait for Dip";
    let signalClass = "sig-mod";
    let signalReason = "";

    const isLowQibHugeGap = (gapPct >= 25 && qib < 5) || (gapPct >= 45 && qib < 15);
    const isExpensiveWeakQib = peAtOpen > 0 && peAtOpen > indPe * 1.55 && qib < 10;
    const isHighOfsStretched = freshPct !== null && freshPct < 35 && gapPct >= 20 && qib < 8;

    if (isLowQibHugeGap || isExpensiveWeakQib || isHighOfsStretched) {
      signalKey = "overheated";
      signalLabel = "🔴 Overheated / Avoid Chase";
      signalClass = "sig-over";
      if (isLowQibHugeGap) {
        signalReason = `QIB demand kam (${qibDisplay}) hai par Listing Gap +${gapPct}% bahut zyada hai — opening spike chase karne mein trap risk high hai.`;
      } else if (isExpensiveWeakQib) {
        signalReason = `Open Price par P/E (${peAtOpen}x vs Ind ~${indPe}x) stretch ho gaya hai aur QIB (${qibDisplay}) strong backing nahi de raha.`;
      } else {
        signalReason = `Fresh Issue sirf ${freshPct}% (zyada OFS) aur +${gapPct}% listing gap ke saath profit booking aa sakti hai.`;
      }
    } else if (
      (qib >= 12 || (qib >= 6 && nii >= 15)) &&
      (peAtOpen === 0 || peAtOpen <= indPe * 1.35) &&
      gapPct >= -3 &&
      gapPct <= 45 &&
      (freshPct === null || freshPct >= 40 || qib >= 20)
    ) {
      signalKey = "bullish";
      signalLabel = "🟢 Strong Bullish Momentum";
      signalClass = "sig-bull";
      signalReason = `Strong QIB (${qibDisplay})${nii > 0 ? ` + NII (${niiDisplay})` : ""}${freshPct !== null ? ` + ${freshPct}% Fresh Issue` : ""} aur balanced listing valuation (${peAtOpen > 0 ? `Open P/E ${peAtOpen}x` : `Gap ${gapPct >= 0 ? "+" : ""}${gapPct}%`}) — institutional follow-through possible hai.`;
    } else {
      signalKey = "moderate";
      signalLabel = "🟡 Moderate / Wait for Dip";
      signalClass = "sig-mod";
      signalReason = `QIB (${qibDisplay}), NII (${niiDisplay}) aur Listing Gap (${gapPct >= 0 ? "+" : ""}${gapPct}%) mixed hain — open par chase na karein, VWAP ke paas stability ka wait karein.`;
    }

    // Intraday Target & SL from Listing Open + Day's VWAP + Volatility
    const anchor = vwap > 0 ? vwap : stage1Open;
    const realRange = hasRealOhlc ? Math.max(high - low, stage1Open * 0.02) : 0;
    const volPct = realRange > 0
      ? Number(Math.min(10, Math.max(2.5, (realRange / stage1Open) * 100)).toFixed(1))
      : (ipo.category === "sme" ? 5.0 : 4.0);
    const volPts = realRange > 0
      ? Math.max(stage1Open * 0.025, Math.min(stage1Open * 0.08, realRange * 0.65))
      : stage1Open * (volPct / 100);

    const mult = signalKey === "bullish" ? 1.25 : (signalKey === "moderate" ? 0.9 : 0.6);
    let intradaySl = low > 0
      ? Math.round(Math.min(low * 0.99, anchor - volPts * 0.65))
      : Math.round(Math.min(stage1Open, anchor) - volPts * (signalKey === "overheated" ? 0.6 : 0.8));
    intradaySl = Math.max(1, Math.min(intradaySl, Math.floor(Math.min(stage1Open, anchor) - 1)));
    let intradayTarget = Math.round(Math.max(stage1Open, anchor) + volPts * mult);
    intradayTarget = Math.max(intradayTarget, Math.ceil(stage1Open * 1.03), intradaySl + 2);

    stage1 = {
      ready: true,
      signalKey,
      signalLabel,
      signalClass,
      signalReason,
      openPrice: stage1Open,
      openSource: stage1OpenSource,
      gapPct,
      peAtOpen,
      vwap: vwap > 0 ? vwap : null,
      volPct,
      volIsReal: realRange > 0,
      intradayTarget,
      intradaySl
    };
  }

  // --- STAGE 2: 3:30 PM CLOSE TECHNICAL + FUNDAMENTAL SWING ENGINE ---
  let stage2 = { ready: false };
  if (hasRealOhlc) {
    const dayRange = Math.max(high - low, 0.01);
    const isGreenClose = close > open;
    const isFlatClose = Math.abs(close - open) / open < 0.002;
    const openToClosePct = Number((((close - open) / open) * 100).toFixed(1));
    const closePosPct = Math.round(Math.max(0, Math.min(100, ((close - low) / dayRange) * 100)));
    const distFromHighPct = Number((((high - close) / high) * 100).toFixed(1));
    const aboveVwap = vwap > 0 ? close >= vwap : null;

    // 1. Candle Direction
    const candleText = isFlatClose
      ? `⚪ Flat / Doji Close (Close ${formatRupeeNum(close)} ≈ Open ${formatRupeeNum(open)})`
      : (isGreenClose
        ? `🟢 Bullish Green Close — Close (${formatRupeeNum(close)}) > Open (${formatRupeeNum(open)}), +${openToClosePct}%`
        : `🔴 Bearish Red Close — Close (${formatRupeeNum(close)}) < Open (${formatRupeeNum(open)}), ${openToClosePct}%`);

    // 2. High Proximity & VWAP check
    const highPosLabel = closePosPct >= 75
      ? "Day's High ke bahut paas band"
      : (closePosPct >= 45 ? "Mid-to-Upper range mein band" : "Day's Low ke paas weak close");
    const vwapLabel = aboveVwap === null
      ? "VWAP data pending"
      : (aboveVwap ? `VWAP (${formatRupeeNum(vwap)}) ke UPAR band ✅` : `VWAP (${formatRupeeNum(vwap)}) ke NEECHE band ⚠️`);
    const highVwapText = `${highPosLabel} (High se ${distFromHighPct}% neeche • Range ${closePosPct}%) aur ${vwapLabel}`;

    // 3. Volume & Delivery Strength
    let volText = "";
    if (deliveryPct !== null) {
      const delTag = deliveryPct >= 50 ? "Strong Delivery Buying" : (deliveryPct >= 30 ? "Moderate Delivery" : "Low Delivery / Intraday Speculation");
      volText = `Delivery ${deliveryPct}% (${delTag})${volume ? ` | Volume ${formatCompactVolume(volume)}` : ""}`;
    } else if (volume !== null) {
      const vrTag = volumeRatio !== null
        ? (volumeRatio >= 1.4 ? `High Volume (${volumeRatio}x Avg)` : (volumeRatio >= 0.8 ? `Normal Volume (${volumeRatio}x Avg)` : `Low Volume (${volumeRatio}x Avg)`))
        : (closePosPct >= 65 && isGreenClose ? "Strong Closing Accumulation" : "Active Listing Session Volume");
      volText = `Volume ${formatCompactVolume(volume)} — ${vrTag} (Exact NSE Delivery % niche enter kar sakte hain)`;
    } else {
      volText = `Closing Buying Strength: ${closePosPct}% of Day Range (Exact Delivery % niche enter karke check karein)`;
    }

    // 4. Strict Data SL (slightly below Day's Low) & Strict Data Targets (Day's High + Day's Range & Fundamental Fair Value)
    const strictSl = Math.max(1, Math.min(Math.round(low * 0.985), Math.floor(low - 0.5) || Math.max(1, Math.round(low) - 1)));
    const rawFairVal = issuePrice > 0
      ? (pe > 0 ? Math.round(issuePrice * Math.min(1.6, Math.max(1.12, indPe / pe))) : Math.round(issuePrice * 1.15))
      : Math.round(high * 1.12);

    const strongClose = isGreenClose && closePosPct >= 65 && aboveVwap !== false;
    const weakClose = !isGreenClose && aboveVwap === false && closePosPct < 45;

    const rangeTarget1 = Math.round(high + dayRange * (strongClose ? 0.75 : 0.5));
    const rangeTarget2 = Math.round(high + dayRange * (strongClose ? 1.5 : 1.0));

    let swingTarget1 = rawFairVal > high
      ? Math.max(rangeTarget1, Math.round((rangeTarget1 + rawFairVal) / 2))
      : rangeTarget1;
    swingTarget1 = Math.max(swingTarget1, Math.ceil(high * 1.02), Math.ceil(close * 1.03), strictSl + 2);

    let swingTarget2 = Math.max(
      rangeTarget2,
      rawFairVal > swingTarget1 ? rawFairVal : Math.ceil(swingTarget1 * 1.08),
      swingTarget1 + Math.max(2, Math.round(dayRange * 0.75))
    );

    let swingSignalLabel = "🟡 Cautious Hold — VWAP & Day Low SL Track Karein";
    let swingSignalClass = "sig-mod";
    let holdGuide = "3–10 Days (Trail SL below Day Low)";
    if (strongClose && (deliveryPct === null || deliveryPct >= 35)) {
      swingSignalLabel = "🟢 Bullish Swing Hold (Strong 3:30 PM Close)";
      swingSignalClass = "sig-bull";
      holdGuide = qib >= 15 ? "15–45 Days (Anchor Lock-in se pehle review)" : "5–15 Days (Swing Momentum Hold)";
    } else if (weakClose) {
      swingSignalLabel = "🔴 Weak Close — Strict Day Low SL / Exit on Bounce";
      swingSignalClass = "sig-over";
      holdGuide = "0–3 Days (Day Low toote toh turant Exit)";
    }

    stage2 = {
      ready: true,
      swingSignalLabel,
      swingSignalClass,
      holdGuide,
      candleText,
      highVwapText,
      volText,
      strictSl,
      swingTarget1,
      swingTarget2,
      dayRange: Number(dayRange.toFixed(2)),
      fairVal: rawFairVal,
      sessionDate: ov ? "User Entered 3:30 PM Data" : (mq && mq.sessionDate ? mq.sessionDate : "Latest Session")
    };
  }

  return {
    issuePrice,
    qibDisplay,
    niiDisplay,
    freshPct,
    pe,
    indPe,
    open, high, low, close, vwap, volume, volumeRatio, deliveryPct,
    hasRealOpen,
    hasRealOhlc,
    isListedStock,
    sourceLabel: ov ? "Verified Manual Entry" : (mq ? `${mq.exchangeSymbol} • ${mq.source}` : (isListedStock ? "Listed Stock • RHP + Final Sub" : "RHP + Live Subscription")),
    stage1,
    stage2
  };
}

function buildPostListing2StageHtml(ipo, safeId) {
  const data = computePostListing2Stage(ipo);
  const s1 = data.stage1;
  const s2 = data.stage2;
  const ov = customPostListingOhlc[String(ipo.id)] || {};

  const stage1Html = s1.ready ? `
    <div class="pl-stage-box">
      <div class="pl-stage-head">
        <span class="pl-stage-title">1️⃣ Stage 1: Listing Day Morning Check</span>
        <span class="pl-signal-pill ${s1.signalClass}">${escapeHtml(s1.signalLabel)}</span>
      </div>
      <div class="pl-sub-note">${escapeHtml(s1.signalReason)}</div>
      <div class="target-sl-grid" style="margin-top:0;">
        <div class="ts-box target">
          <small>Intraday Target (${s1.volIsReal ? "VWAP + Volatility" : `Vol ~${s1.volPct}%`})</small>
          <strong>₹${s1.intradayTarget.toLocaleString("en-IN")}</strong>
        </div>
        <div class="ts-box sl">
          <small>Listing Day Intraday SL</small>
          <strong>₹${s1.intradaySl.toLocaleString("en-IN")}</strong>
        </div>
      </div>
    </div>
  ` : `
    <div class="pl-stage-box">
      <div class="pl-stage-head">
        <span class="pl-stage-title">1️⃣ Stage 1: Listing Day Morning Check</span>
        <span class="pl-signal-pill sig-wait">${data.isListedStock ? "⏳ Live Open Feed N/A" : "⏳ Listing Day Pre-Open Pending"}</span>
      </div>
      <div class="pl-sub-note">${data.isListedStock
        ? "Is listed stock ka live Open price abhi feed se nahi mila — niche Open price daalkar turant Morning Signal aur Intraday Target/SL check kar sakte hain."
        : "Andaze (GMP) se koi Intraday Target/SL nahi dikhaya ja raha hai. Listing Day Pre-Open price aane par (ya niche Open price enter karne par) QIB, NII, Fresh Issue % aur P/E ke hisab se exact Morning Signal aur Intraday Target/SL dikhega."}</div>
    </div>
  `;

  const stage2Html = s2.ready ? `
    <div class="pl-stage-box">
      <div class="pl-stage-head">
        <span class="pl-stage-title">2️⃣ Stage 2: 3:30 PM Close Swing Engine</span>
        <span class="pl-signal-pill ${s2.swingSignalClass}">${escapeHtml(s2.swingSignalLabel)}</span>
      </div>
      <ul class="pl-check-list">
        <li>${escapeHtml(s2.candleText)}</li>
        <li>📍 ${escapeHtml(s2.highVwapText)}</li>
        <li>📊 ${escapeHtml(s2.volText)}</li>
      </ul>
      <div class="kv-row" style="padding:4px 0;"><span class="kv-label">Swing Hold Plan</span><span class="kv-val">${escapeHtml(s2.holdGuide)}</span></div>
      <div class="target-sl-grid" style="margin-top:8px;">
        <div class="ts-box target">
          <small>Swing Target 1 & Target 2 (High+Range & Fair Val)</small>
          <strong>T1: ₹${s2.swingTarget1.toLocaleString("en-IN")}<br>T2: ₹${s2.swingTarget2.toLocaleString("en-IN")}</strong>
        </div>
        <div class="ts-box sl">
          <small>Strict Data SL (Day Low ke Neeche)</small>
          <strong>₹${s2.strictSl.toLocaleString("en-IN")}<br><span style="font-size:10.5px;font-weight:600;">Low: ${escapeHtml(formatRupeeNum(data.low))}</span></strong>
        </div>
      </div>
    </div>
  ` : `
    <div class="pl-stage-box">
      <div class="pl-stage-head">
        <span class="pl-stage-title">2️⃣ Stage 2: 3:30 PM Close Swing Engine</span>
        <span class="pl-signal-pill sig-wait">${data.isListedStock ? "⏳ Live OHLC Feed N/A" : "⏳ 3:30 PM Close Data Pending"}</span>
      </div>
      <div class="pl-sub-note">${data.isListedStock
        ? "Andaze se koi Target/SL nahi dikhaya ja raha hai. Is listed stock ka live NSE/BSE OHLC abhi feed se nahi mila — niche Open, High, Low, Close daalkar turant Swing Target & SL nikal sakte hain."
        : "Andaze se koi Target/SL nahi dikhaya ja raha hai. Listing Day 3:30 PM close hote hi live NSE/BSE Open, High, Low, Close & VWAP automatically fetch ho jayenge — ya niche asli OHLC daalkar turant Swing Target & SL nikal sakte hain."}</div>
    </div>
  `;

  const proofLine1 = data.hasRealOhlc
    ? `Open: ${formatRupeeNum(data.open)} | High: ${formatRupeeNum(data.high)} | Low: ${formatRupeeNum(data.low)} | Close: ${formatRupeeNum(data.close)}`
    : (data.hasRealOpen
      ? `Open: ${formatRupeeNum(data.open)} | High: ${data.isListedStock ? "Feed N/A" : "Pending"} | Low: ${data.isListedStock ? "Feed N/A" : "Pending"} | Close: ${data.close > 0 ? formatRupeeNum(data.close) : (data.isListedStock ? "Feed N/A" : "Pending")}`
      : (data.isListedStock
        ? `Open: Feed N/A | High: Feed N/A | Low: Feed N/A | Close: ${data.close > 0 ? formatRupeeNum(data.close) : "Feed N/A"}`
        : `Open: Listing Pending | High: Pending | Low: Pending | Close: Pending`));
  const proofLine2 = `VWAP: ${data.vwap > 0 ? formatRupeeNum(data.vwap) : "Pending"} | Day Range: ${data.hasRealOhlc ? formatRupeeNum(data.high - data.low) : "Pending"} | Vol: ${data.volume ? `${formatCompactVolume(data.volume)}${data.volumeRatio ? ` (${data.volumeRatio}x Avg)` : ""}` : (data.deliveryPct ? `Del ${data.deliveryPct}%` : "Pending")}`;
  const proofLine3 = `Issue: ${data.issuePrice > 0 ? formatRupeeNum(data.issuePrice) : "TBA"} | QIB: ${data.qibDisplay} | NII: ${data.niiDisplay} | P/E: ${data.pe > 0 ? `${data.pe}x` : "N/A"} | Fresh: ${data.freshPct !== null ? `${data.freshPct}%` : "N/A"}`;

  return `
    <div class="section-card post-card" id="postListingCardBox">
      <div class="section-heading">📈 Post-Listing Strategy (2-Stage Data Engine)</div>
      ${stage1Html}
      ${stage2Html}

      <div class="pl-proof-box">
        <div class="pl-proof-title">📋 Data Proof (${escapeHtml(data.sourceLabel)})</div>
        <div class="pl-proof-line">1. ${escapeHtml(proofLine1)}</div>
        <div class="pl-proof-line">2. ${escapeHtml(proofLine2)}</div>
        <div class="pl-proof-line">3. ${escapeHtml(proofLine3)}</div>
      </div>

      <div class="calc-box">
        <b style="font-size:12px;">🧮 Live Pre-Open / 3:30 PM OHLC Data Check</b>
        <div class="pl-ohlc-grid">
          <input type="number" step="0.05" id="plInOpen" value="${ov.open || (data.open || "")}" placeholder="Open (₹)">
          <input type="number" step="0.05" id="plInHigh" value="${ov.high || (data.high || "")}" placeholder="High (₹)">
          <input type="number" step="0.05" id="plInLow" value="${ov.low || (data.low || "")}" placeholder="Low (₹)">
          <input type="number" step="0.05" id="plInClose" value="${ov.close || (data.close || "")}" placeholder="Close (₹)">
          <input type="number" step="0.05" id="plInVwap" value="${ov.vwap || (data.vwap || "")}" placeholder="VWAP (₹)">
          <input type="number" step="0.1" id="plInDel" value="${ov.deliveryPct || ""}" placeholder="Del % (Opt)">
        </div>
        <div class="pl-ohlc-actions">
          <button class="pl-btn-apply" onclick="applyCustomPostListingOhlc('${safeId}')">Recalculate Stage 1 & 2</button>
          ${ov.open || ov.close ? `<button class="pl-btn-reset" onclick="resetCustomPostListingOhlc('${safeId}')">Reset</button>` : ""}
        </div>
      </div>
    </div>
  `;
}

function applyCustomPostListingOhlc(id) {
  const ipo = getAllIPOs().find(item => String(item.id) === String(id));
  if (!ipo) return;
  const open = parseFloat(document.getElementById("plInOpen")?.value) || 0;
  const high = parseFloat(document.getElementById("plInHigh")?.value) || 0;
  const low = parseFloat(document.getElementById("plInLow")?.value) || 0;
  const close = parseFloat(document.getElementById("plInClose")?.value) || 0;
  const vwap = parseFloat(document.getElementById("plInVwap")?.value) || 0;
  const deliveryPct = parseFloat(document.getElementById("plInDel")?.value) || 0;
  if (open <= 0 && close <= 0) {
    showNotice("Kam se kam Open ya Close price (₹) daalein.");
    return;
  }
  if (high > 0 && low > 0 && high < low) {
    showNotice("Day's High, Day's Low se bada hona chahiye.");
    return;
  }
  if (high > 0 && ((open > 0 && high < open) || (close > 0 && high < close))) {
    showNotice("Day's High, Open aur Close dono se bada ya barabar hona chahiye.");
    return;
  }
  if (low > 0 && ((open > 0 && low > open) || (close > 0 && low > close))) {
    showNotice("Day's Low, Open aur Close dono se chhota ya barabar hona chahiye.");
    return;
  }
  const cleanDel = deliveryPct > 0 ? Math.min(100, deliveryPct) : 0;
  customPostListingOhlc[String(ipo.id)] = { open, high, low, close, vwap, deliveryPct: cleanDel };
  const safeId = String(ipo.id).replace(/'/g, "\\'");
  const box = document.getElementById("postListingCardBox");
  if (box) box.outerHTML = buildPostListing2StageHtml(ipo, safeId);
}

function resetCustomPostListingOhlc(id) {
  const ipo = getAllIPOs().find(item => String(item.id) === String(id));
  if (!ipo) return;
  delete customPostListingOhlc[String(ipo.id)];
  const safeId = String(ipo.id).replace(/'/g, "\\'");
  const box = document.getElementById("postListingCardBox");
  if (box) box.outerHTML = buildPostListing2StageHtml(ipo, safeId);
}

function buildLotCalculatorHtml(ipo, safeId) {
  if (getIpoLifecycleInfo(ipo, getTodayIstIso()).stage === "listed") return "";
  const issuePrice = Number(ipo.issuePrice) || 0;
  const lotSize = Number(ipo.lotSize) || 0;
  if (issuePrice <= 0 || lotSize <= 1) return "";

  const perLotAmt = Math.round(issuePrice * lotSize);
  const gmpRs = Number(ipo.gmp ?? ipo.gmpRs ?? 0) || 0;
  const gmpPct = Number(ipo.gmpPercent ?? ipo.gmpPct ?? 0) || (issuePrice > 0 && gmpRs ? +((gmpRs / issuePrice) * 100).toFixed(1) : 0);
  const isSme = ipo.category === "sme";
  // SEBI SME Rule: Minimum application is 2 Lots (~₹2 Lakh+) when 1 lot is below ₹2 Lakh
  const minLots = isSme && perLotAmt < 200000 ? 2 : 1;
  const maxRetailLots = isSme ? minLots : Math.max(1, Math.floor(200000 / perLotAmt));
  const sHniLots = isSme
    ? Math.max(minLots + 1, Math.ceil(200001 / perLotAmt))
    : Math.max(maxRetailLots + 1, Math.ceil(200001 / perLotAmt));
  const bHniLots = Math.max(sHniLots + 1, Math.ceil(1000001 / perLotAmt));

  const initLots = minLots;
  const initShares = initLots * lotSize;
  const initInvest = Math.round(initShares * issuePrice);
  const initProfit = Math.round(initShares * gmpRs);
  const profitColor = initProfit > 0 ? "#15803d" : (initProfit < 0 ? "#dc2626" : "#475569");
  const profitText = gmpRs !== 0
    ? `${initProfit > 0 ? "+" : ""}₹${initProfit.toLocaleString("en-IN")} (${gmpPct > 0 ? "+" : ""}${gmpPct}%)`
    : "GMP Awaited";

  return `
    <div class="section-card lot-calc-card" id="lotCalcCard" data-price="${issuePrice}" data-lot="${lotSize}" data-gmp="${gmpRs}" data-lots="${initLots}" data-min-lots="${minLots}">
      <div class="section-heading" style="color:#1e3a8a;">🧮 Lot Size &amp; GMP Profit Calculator</div>
      <div class="lot-preset-row">
        <button type="button" class="lot-preset-btn active" onclick="setCalcLots(${minLots}, this)">${minLots} ${minLots > 1 ? "Lots" : "Lot"}<br><small>${isSme ? "SME Min" : "Retail"}</small></button>
        ${!isSme && maxRetailLots > 1 ? `<button type="button" class="lot-preset-btn" onclick="setCalcLots(${maxRetailLots}, this)">${maxRetailLots} Lots<br><small>Max Retail</small></button>` : ""}
        <button type="button" class="lot-preset-btn" onclick="setCalcLots(${sHniLots}, this)">${sHniLots} Lots<br><small>${isSme ? "HNI Min" : "sHNI 2L+"}</small></button>
        <button type="button" class="lot-preset-btn" onclick="setCalcLots(${bHniLots}, this)">${bHniLots} Lots<br><small>bHNI 10L+</small></button>
      </div>
      <div class="lot-stepper-row">
        <span style="font-size:12px;font-weight:700;color:#334155;">Select Lots (${lotSize} Shares / Lot${isSme && minLots > 1 ? " • Min 2 Lots" : ""})</span>
        <div class="lot-stepper-btns">
          <button type="button" class="lot-step-btn" onclick="stepCalcLots(-1)">−</button>
          <span id="lotCalcCount" class="lot-step-val">${initLots}</span>
          <button type="button" class="lot-step-btn" onclick="stepCalcLots(1)">+</button>
        </div>
      </div>
      <div class="lot-summary-grid">
        <div class="lot-summary-box">
          <small>Total Investment (<span id="lotCalcShares">${initShares.toLocaleString("en-IN")}</span> Shares)</small>
          <strong id="lotCalcInvest">₹${initInvest.toLocaleString("en-IN")}</strong>
        </div>
        <div class="lot-summary-box">
          <small>Est. Listing Profit ${gmpRs !== 0 ? `(GMP ₹${gmpRs})` : "(GMP Awaited)"}</small>
          <strong id="lotCalcProfit" style="color:${profitColor};">${profitText}</strong>
        </div>
      </div>
    </div>
  `;
}

function updateLotCalcDisplay(lots, activeBtn) {
  const card = document.getElementById("lotCalcCard");
  if (!card) return;
  const minLots = Math.max(1, Number(card.dataset.minLots) || 1);
  const cleanLots = Math.max(minLots, Math.min(500, Math.round(Number(lots) || minLots)));
  card.dataset.lots = String(cleanLots);
  const issuePrice = Number(card.dataset.price) || 0;
  const lotSize = Number(card.dataset.lot) || 1;
  const gmpRs = Number(card.dataset.gmp) || 0;
  const shares = cleanLots * lotSize;
  const invest = Math.round(shares * issuePrice);
  const profit = Math.round(shares * gmpRs);
  const pct = issuePrice > 0 && gmpRs ? +((gmpRs / issuePrice) * 100).toFixed(1) : 0;

  const cntEl = document.getElementById("lotCalcCount");
  const shEl = document.getElementById("lotCalcShares");
  const invEl = document.getElementById("lotCalcInvest");
  const profEl = document.getElementById("lotCalcProfit");
  if (cntEl) cntEl.textContent = String(cleanLots);
  if (shEl) shEl.textContent = shares.toLocaleString("en-IN");
  if (invEl) invEl.textContent = "₹" + invest.toLocaleString("en-IN");
  if (profEl) {
    profEl.style.color = profit > 0 ? "#15803d" : (profit < 0 ? "#dc2626" : "#475569");
    profEl.textContent = gmpRs !== 0
      ? `${profit > 0 ? "+" : ""}₹${profit.toLocaleString("en-IN")} (${pct > 0 ? "+" : ""}${pct}%)`
      : "GMP Awaited";
  }
  card.querySelectorAll(".lot-preset-btn").forEach((b) => b.classList.remove("active"));
  if (activeBtn) activeBtn.classList.add("active");
}

function setCalcLots(lots, btnEl) {
  updateLotCalcDisplay(lots, btnEl || null);
}

function stepCalcLots(delta) {
  const card = document.getElementById("lotCalcCard");
  if (!card) return;
  const minLots = Math.max(1, Number(card.dataset.minLots) || 1);
  const cur = Number(card.dataset.lots) || minLots;
  updateLotCalcDisplay(cur + delta, null);
}

// ==========================================
// PRICE ALERT ENGINE & BROWSER NOTIFICATIONS
// ==========================================
let priceAlertDirManual = false;
let isPollingPriceAlerts = false;

function savePriceAlertsStorage() {
  try {
    localStorage.setItem("hdIpoPriceAlerts", JSON.stringify(priceAlerts));
  } catch (_) {}
}

function getNotificationPermissionState() {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission || "default";
}

async function requestBrowserNotificationPermission() {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted" || Notification.permission === "denied") {
    return Notification.permission;
  }
  try {
    const res = await new Promise((resolve) => {
      const maybePromise = Notification.requestPermission((perm) => resolve(perm));
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(resolve).catch(() => resolve(Notification.permission || "default"));
      }
    });
    return res || Notification.permission || "default";
  } catch (_) {
    return Notification.permission || "default";
  }
}

function formatAlertPriceVal(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return "0";
  return n % 1 === 0 ? n.toLocaleString("en-IN") : n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getIpoLiveStockPrice(ipo) {
  if (!ipo) return 0;
  const cp = Number(ipo.currPrice) || 0;
  if (cp > 0) return cp;
  const mqc = Number(ipo.marketQuote && ipo.marketQuote.close) || 0;
  if (mqc > 0) return mqc;
  const lp = Number(ipo.listPrice) || 0;
  if (lp > 0) return lp;
  return 0;
}

function getIpoAlertReferenceInfo(ipo) {
  const livePrice = getIpoLiveStockPrice(ipo);
  if (livePrice > 0) {
    return {
      price: livePrice,
      isLiveStock: true,
      label: isIndianMarketOpenNow() ? "Live Price" : "Last Price"
    };
  }
  const issuePrice = Number(ipo && ipo.issuePrice) || 0;
  return {
    price: issuePrice,
    isLiveStock: false,
    label: issuePrice > 0 ? "Issue Price" : "Price TBA"
  };
}

function getAlertsForIpo(ipo) {
  if (!ipo) return [];
  const sid = String(ipo.id);
  const normName = String(ipo.name || "").trim().toLowerCase();
  return priceAlerts
    .filter((a) => a && (String(a.ipoId) === sid || (normName && String(a.ipoName || "").trim().toLowerCase() === normName)))
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function doesPriceTouchAlert(alert, livePrice) {
  if (!alert || alert.triggered) return false;
  const lp = Number(livePrice);
  const tp = Number(alert.targetPrice);
  if (!(lp > 0) || !(tp > 0)) return false;
  if (alert.direction === "below") return lp <= tp + 1e-6;
  return lp >= tp - 1e-6;
}

function sendBrowserPriceNotification(alert, livePrice) {
  const dirSymbol = alert.direction === "below" ? "≤" : "≥";
  const priceStr = formatAlertPriceVal(livePrice);
  const targetStr = formatAlertPriceVal(alert.targetPrice);
  const title = `🔔 Price Alert: ${alert.ipoName}`;
  const body = `${alert.ipoName} touched ₹${priceStr} (Target ${dirSymbol} ₹${targetStr})`;

  showNotice(`🔔 ${body}`);

  if (getNotificationPermissionState() !== "granted") return false;

  const opts = {
    body,
    icon: "/pwa-192x192.png",
    badge: "/pwa-192x192.png",
    tag: `hd-price-alert-${alert.id}`,
    renotify: true,
    data: { ipoId: alert.ipoId }
  };

  try {
    const n = new Notification(title, opts);
    n.onclick = () => {
      try {
        window.focus();
        openAnalysis(alert.ipoId);
        n.close();
      } catch (_) {}
    };
    return true;
  } catch (_) {
    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready
        .then((reg) => {
          if (reg && typeof reg.showNotification === "function") {
            return reg.showNotification(title, opts);
          }
        })
        .catch(() => {});
      return true;
    }
    return false;
  }
}

function evaluatePriceAlertsForIpo(ipo) {
  if (!ipo || !priceAlerts.length) return false;
  const livePrice = getIpoLiveStockPrice(ipo);
  if (!(livePrice > 0)) return false;

  const sid = String(ipo.id);
  const normName = String(ipo.name || "").trim().toLowerCase();
  let anyTriggered = false;

  priceAlerts.forEach((alert) => {
    if (!alert || alert.triggered) return;
    const isMatch = String(alert.ipoId) === sid || (normName && String(alert.ipoName || "").trim().toLowerCase() === normName);
    if (!isMatch) return;
    if (doesPriceTouchAlert(alert, livePrice)) {
      alert.triggered = true;
      alert.triggeredAt = Date.now();
      alert.triggeredPrice = livePrice;
      anyTriggered = true;
      sendBrowserPriceNotification(alert, livePrice);
    }
  });

  if (anyTriggered) {
    savePriceAlertsStorage();
    if (activeAnalysisIpoId === sid) {
      refreshPriceAlertSection(sid);
    }
  }
  return anyTriggered;
}

function evaluateAllPriceAlerts(ipoList) {
  if (!priceAlerts.some((a) => a && !a.triggered)) return false;
  const list = Array.isArray(ipoList) && ipoList.length ? ipoList : getAllIPOs();
  let any = false;
  list.forEach((ipo) => {
    if (evaluatePriceAlertsForIpo(ipo)) any = true;
  });
  return any;
}

async function pollActivePriceAlerts() {
  if (isPollingPriceAlerts) return;
  const activeAlerts = priceAlerts.filter((a) => a && !a.triggered);
  if (!activeAlerts.length) return;

  isPollingPriceAlerts = true;
  try {
    const all = getAllIPOs();
    const seen = new Set();
    const targets = [];
    for (const a of activeAlerts) {
      const ipo = all.find(
        (x) =>
          String(x.id) === String(a.ipoId) ||
          (a.ipoName && String(x.name || "").trim().toLowerCase() === String(a.ipoName).trim().toLowerCase())
      );
      if (!ipo || seen.has(String(ipo.id))) continue;
      seen.add(String(ipo.id));
      targets.push(ipo);
      if (targets.length >= 6) break;
    }

    for (const ipo of targets) {
      try {
        const quote = await fetchMarketQuoteUnified(ipo);
        if (quote && quote.found && Number(quote.close) > 0) {
          ipo.marketQuote = quote;
          ipo.marketQuoteLoaded = true;
          ipo.currPrice = Number(quote.close);
          if (ipo.issuePrice > 0) {
            ipo.currGainPct = +(((ipo.currPrice - ipo.issuePrice) / ipo.issuePrice) * 100).toFixed(2);
          }
          evaluatePriceAlertsForIpo(ipo);
          if (activeAnalysisIpoId === String(ipo.id)) {
            refreshPriceAlertSection(String(ipo.id));
          }
        }
      } catch (_) {}
    }
  } finally {
    isPollingPriceAlerts = false;
  }
}

function buildPriceAlertCardInnerHtml(ipo, safeId) {
  const ref = getIpoAlertReferenceInfo(ipo);
  const alerts = getAlertsForIpo(ipo);
  const perm = getNotificationPermissionState();
  const activeCount = alerts.filter((a) => !a.triggered).length;

  let permBannerHtml = "";
  if (perm === "default") {
    permBannerHtml = `
      <div class="pa-perm-bar">
        <span>Allow browser notifications to get instant price touch alerts.</span>
        <button type="button" class="pa-perm-btn" onclick="requestPriceAlertPermissionUI('${safeId}')">Enable</button>
      </div>
    `;
  } else if (perm === "denied") {
    permBannerHtml = `
      <div class="pa-perm-bar pa-perm-warn">
        <span>Browser notifications are blocked in site settings. Enable them to receive system alerts (in-app alert still works).</span>
      </div>
    `;
  } else if (perm === "unsupported") {
    permBannerHtml = `
      <div class="pa-perm-bar pa-perm-warn">
        <span>Native browser notifications are unsupported on this device; in-app toast alert will still fire.</span>
      </div>
    `;
  }

  const preListNoteHtml = !ref.isLiveStock ? `
    <div class="pa-prelist-note">ℹ️ Yeh IPO abhi stock market mein list nahi hua hai — aap alert save kar sakte hain, <b>listing ke baad live market price</b> touch hone par hi notification aayega.</div>
  ` : "";

  const quickChipsHtml = ref.price > 0 ? `
    <div class="pa-quick-row">
      <button type="button" class="pa-quick-chip" onclick="applyPriceAlertOffset('${safeId}', -0.05)">-5% (₹${formatAlertPriceVal(+(ref.price * 0.95).toFixed(2))})</button>
      <button type="button" class="pa-quick-chip" onclick="applyPriceAlertOffset('${safeId}', 0.05)">+5% (₹${formatAlertPriceVal(+(ref.price * 1.05).toFixed(2))})</button>
      <button type="button" class="pa-quick-chip" onclick="applyPriceAlertOffset('${safeId}', 0.10)">+10% (₹${formatAlertPriceVal(+(ref.price * 1.1).toFixed(2))})</button>
    </div>
  ` : "";

  const listHtml = alerts.length ? `
    <div class="pa-list">
      ${alerts.map((a) => {
        const dirSym = a.direction === "below" ? "≤" : "≥";
        const dirWord = a.direction === "below" ? "At / Below" : "At / Above";
        const safeAlertId = String(a.id).replace(/'/g, "\\'");
        const trigTime = a.triggeredAt
          ? new Date(a.triggeredAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
          : "";
        return `
          <div class="pa-item ${a.triggered ? "pa-item-triggered" : ""}">
            <div class="pa-item-info">
              <div class="pa-item-price">
                <span class="pa-dir-tag ${a.direction === "below" ? "pa-dir-below" : "pa-dir-above"}">${dirSym} ₹${formatAlertPriceVal(a.targetPrice)}</span>
                <span class="pa-dir-sub">${dirWord}</span>
              </div>
              <small class="pa-item-status">${
                a.triggered
                  ? `✅ Triggered @ ₹${formatAlertPriceVal(a.triggeredPrice || a.targetPrice)}${trigTime ? ` • ${trigTime}` : ""}`
                  : (ref.isLiveStock ? `● Active • Watching live price` : `● Saved • Triggers after listing`)
              }</small>
            </div>
            <div class="pa-item-actions">
              ${a.triggered ? `<button type="button" class="pa-reset-btn" onclick="resetPriceAlert('${safeAlertId}', '${safeId}')">Reset</button>` : ""}
              <button type="button" class="pa-del-btn" onclick="deletePriceAlert('${safeAlertId}', '${safeId}')" aria-label="Remove alert">✕</button>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  ` : "";

  return `
    <div class="pa-header">
      <div class="section-heading" style="margin-bottom:0;">🔔 Stock Price Alert${activeCount ? ` <span class="pa-count-badge">${activeCount}</span>` : ""}</div>
      <span class="pa-ref-pill">${escapeHtml(ref.label)}${ref.price > 0 ? `: <b>₹${formatAlertPriceVal(ref.price)}</b>` : ""}</span>
    </div>
    ${preListNoteHtml}
    ${permBannerHtml}
    <div class="pa-form">
      <div class="pa-input-wrap">
        <span class="pa-rupee">₹</span>
        <input type="number" id="priceAlertInput" class="pa-input" step="0.05" min="0.05" inputmode="decimal" placeholder="Enter trigger price" oninput="onPriceAlertInputChange('${safeId}')" />
      </div>
      <div class="pa-dir-toggle" id="priceAlertDirToggle" data-dir="above">
        <button type="button" class="pa-dir-btn active" data-dir="above" onclick="setPriceAlertDirection('above', true)">≥ Above</button>
        <button type="button" class="pa-dir-btn" data-dir="below" onclick="setPriceAlertDirection('below', true)">≤ Below</button>
      </div>
    </div>
    ${quickChipsHtml}
    <button type="button" class="pa-submit-btn" onclick="savePriceAlertForIpo('${safeId}')">🔔 Set Price Alert</button>
    ${listHtml}
  `;
}

function buildPriceAlertCardHtml(ipo, safeId) {
  priceAlertDirManual = false;
  const ref = getIpoAlertReferenceInfo(ipo);
  return `
    <div class="section-card price-alert-card" id="priceAlertCard" data-ipo-id="${safeId}" data-ref-price="${ref.price}">
      ${buildPriceAlertCardInnerHtml(ipo, safeId)}
    </div>
  `;
}

function refreshPriceAlertSection(ipoId) {
  const card = document.getElementById("priceAlertCard");
  if (!card) return;
  const ipo = getAllIPOs().find((x) => String(x.id) === String(ipoId));
  if (!ipo) return;
  const safeId = String(ipo.id).replace(/'/g, "\\'");
  const ref = getIpoAlertReferenceInfo(ipo);
  card.dataset.refPrice = String(ref.price);
  priceAlertDirManual = false;
  card.innerHTML = buildPriceAlertCardInnerHtml(ipo, safeId);
}

function setPriceAlertDirection(dir, isManual) {
  if (isManual) priceAlertDirManual = true;
  const cleanDir = dir === "below" ? "below" : "above";
  const wrap = document.getElementById("priceAlertDirToggle");
  if (!wrap) return;
  wrap.dataset.dir = cleanDir;
  wrap.querySelectorAll(".pa-dir-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.dir === cleanDir);
  });
}

function onPriceAlertInputChange() {
  if (priceAlertDirManual) return;
  const card = document.getElementById("priceAlertCard");
  const inp = document.getElementById("priceAlertInput");
  if (!card || !inp) return;
  const refPrice = Number(card.dataset.refPrice) || 0;
  const val = Number(inp.value);
  if (refPrice > 0 && val > 0) {
    setPriceAlertDirection(val < refPrice ? "below" : "above", false);
  }
}

function applyPriceAlertOffset(ipoId, pctOffset) {
  const card = document.getElementById("priceAlertCard");
  const inp = document.getElementById("priceAlertInput");
  if (!card || !inp) return;
  const refPrice = Number(card.dataset.refPrice) || 0;
  if (!(refPrice > 0)) return;
  const target = +(refPrice * (1 + pctOffset)).toFixed(2);
  inp.value = String(target);
  priceAlertDirManual = false;
  setPriceAlertDirection(pctOffset < 0 ? "below" : "above", false);
}

async function requestPriceAlertPermissionUI(ipoId) {
  const perm = await requestBrowserNotificationPermission();
  if (perm === "granted") {
    showNotice("Browser notifications enabled for price alerts!");
  } else if (perm === "denied") {
    showNotice("Notifications blocked. You can enable them anytime in browser site settings.");
  }
  refreshPriceAlertSection(ipoId);
}

async function savePriceAlertForIpo(ipoId) {
  const ipo = getAllIPOs().find((x) => String(x.id) === String(ipoId));
  if (!ipo) return;
  const inp = document.getElementById("priceAlertInput");
  const wrap = document.getElementById("priceAlertDirToggle");
  const targetVal = Number(inp ? inp.value : 0);
  if (!Number.isFinite(targetVal) || targetVal <= 0) {
    showNotice("Please enter a valid trigger price greater than ₹0.");
    if (inp) inp.focus();
    return;
  }

  const targetPrice = +targetVal.toFixed(2);
  const direction = wrap && wrap.dataset.dir === "below" ? "below" : "above";
  const ref = getIpoAlertReferenceInfo(ipo);

  const duplicate = priceAlerts.find(
    (a) =>
      a &&
      !a.triggered &&
      String(a.ipoId) === String(ipo.id) &&
      a.direction === direction &&
      Math.abs(Number(a.targetPrice) - targetPrice) < 0.01
  );
  if (duplicate) {
    showNotice(`Alert already active for ₹${formatAlertPriceVal(targetPrice)}.`);
    return;
  }

  // Request browser notification permission inside the user click gesture
  const perm = await requestBrowserNotificationPermission();

  const newAlert = {
    id: `pa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ipoId: String(ipo.id),
    ipoName: String(ipo.name || ""),
    symbol: String(ipo.symbol || ""),
    category: String(ipo.category || "mainboard"),
    listingIso: String(ipo.listingIso || ""),
    targetPrice,
    direction,
    referencePrice: ref.price || 0,
    createdAt: Date.now(),
    triggered: false,
    triggeredAt: null,
    triggeredPrice: null
  };

  priceAlerts.unshift(newAlert);
  savePriceAlertsStorage();

  const livePrice = getIpoLiveStockPrice(ipo);
  if (livePrice > 0 && doesPriceTouchAlert(newAlert, livePrice)) {
    evaluatePriceAlertsForIpo(ipo);
  } else {
    const dirSym = direction === "below" ? "≤" : "≥";
    const permNote = perm === "granted" ? "Browser alert active" : "In-app alert active";
    showNotice(`🔔 Price alert set: ${ipo.name} ${dirSym} ₹${formatAlertPriceVal(targetPrice)} (${permNote})`);
  }

  refreshPriceAlertSection(String(ipo.id));
}

function deletePriceAlert(alertId, ipoId) {
  priceAlerts = priceAlerts.filter((a) => a && String(a.id) !== String(alertId));
  savePriceAlertsStorage();
  showNotice("Price alert removed.");
  refreshPriceAlertSection(ipoId);
}

function resetPriceAlert(alertId, ipoId) {
  const alert = priceAlerts.find((a) => a && String(a.id) === String(alertId));
  if (!alert) return;
  alert.triggered = false;
  alert.triggeredAt = null;
  alert.triggeredPrice = null;
  savePriceAlertsStorage();
  showNotice(`Price alert re-armed for ₹${formatAlertPriceVal(alert.targetPrice)}.`);
  refreshPriceAlertSection(ipoId);
}

// Background Price Alert Watcher (every 30s while tab is visible)
setInterval(() => {
  if (document.visibilityState === "visible" && priceAlerts.some((a) => a && !a.triggered)) {
    pollActivePriceAlerts();
  }
}, 30000);

setTimeout(() => {
  if (priceAlerts.some((a) => a && !a.triggered)) {
    evaluateAllPriceAlerts(getAllIPOs());
    pollActivePriceAlerts();
  }
}, 4000);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && priceAlerts.some((a) => a && !a.triggered)) {
    pollActivePriceAlerts();
  }
});

const searchClearBtn = document.getElementById("searchClearBtn");
function updateSearchClearBtn() {
  if (searchClearBtn) {
    searchClearBtn.classList.toggle("hidden", !currentSearch.trim());
  }
}
function clearIpoSearch() {
  currentSearch = "";
  if (searchInput) {
    searchInput.value = "";
    searchInput.focus();
  }
  updateSearchClearBtn();
  renderCurrentPage();
}

// EVENT LISTENERS (Search, Category Chips, Status Tabs, Bottom Navigation)
if (searchInput) {
  searchInput.addEventListener("input", (e) => {
    currentSearch = e.target.value;
    updateSearchClearBtn();
    renderCurrentPage();
  });
}

chips.forEach((chip) => {
  chip.addEventListener("click", () => {
    chips.forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    currentCategory = chip.dataset.category || "all";
    renderCurrentPage();
  });
});

tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    tabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    currentTab = tab.dataset.tab || "live";
    renderCurrentPage();
  });
});

navItems.forEach((item) => {
  item.addEventListener("click", () => {
    navItems.forEach((n) => n.classList.remove("active"));
    item.classList.add("active");
    currentPage = item.dataset.page || "home";
    renderCurrentPage();
  });
});

// ===== PWA INSTALL POPUP, DIRECT APK DOWNLOAD, RICH SHARE & VERSION UPDATE POPUP =====
let deferredInstallPrompt = null;
const installBtn = document.getElementById("installBtn");
const popupOverlay = document.getElementById("hdPopupOverlay");
const isStandaloneApp =
  window.matchMedia("(display-mode: standalone)").matches ||
  window.navigator.standalone === true ||
  isNativeApkRuntime;
const isIosDevice = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isAndroidDevice = /android/i.test(navigator.userAgent);
const isInIframe = (() => { try { return window.self !== window.top; } catch (_) { return true; } })();

const HD_VERSION_STORAGE_KEY = "hdUserAppVersion";
let lastPromptedUpdateVersion = "";
let autoInstallPopupTriggered = false;

if (installBtn && isStandaloneApp) {
  installBtn.classList.add("hidden");
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (installBtn && !isStandaloneApp) {
    installBtn.classList.remove("hidden");
    installBtn.textContent = "📲 Install Now";
  }
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  if (installBtn) installBtn.classList.add("hidden");
  closePopupOverlay();
  showNotice("HD IPO App aapke mobile par install ho gaya!");
});

function closePopupOverlay() {
  if (popupOverlay) {
    popupOverlay.classList.add("hidden");
    popupOverlay.innerHTML = "";
  }
}

const BUNDLED_APK_VERSION = "v1.5";

function normalizeVersionParts(ver) {
  const clean = String(ver || "1.0").trim().replace(/^v/i, "");
  const nums = clean.split(/[^0-9]+/).filter(Boolean).map(n => parseInt(n, 10));
  return nums.length ? nums : [1, 0];
}

function compareAppVersions(vA, vB) {
  const a = normalizeVersionParts(vA);
  const b = normalizeVersionParts(vB);
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    const na = a[i] || 0;
    const nb = b[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function isMandatoryMajorFlag(notes) {
  return /^\s*\[MAJOR\]/i.test(String(notes || ""));
}

function cleanUpdateNotesDisplay(notes) {
  return String(notes || "").replace(/^\s*\[MAJOR\]\s*/i, "").trim();
}

function isMajorAppUpdate(remoteVer, localVer, notes, serverIsMajor) {
  if (isMandatoryMajorFlag(notes) || serverIsMajor === true) return true;
  const r = normalizeVersionParts(remoteVer);
  const l = normalizeVersionParts(localVer);
  // Major (v1 -> v2) or feature-minor (v1.4 -> v1.5) jump counts as major update
  if (r[0] > l[0]) return true;
  if (r[0] === l[0] && (r[1] || 0) > (l[1] || 0)) return true;
  return false;
}

let serverLocalApkInfo = {
  hasLocalApk: false,
  sizeBytes: 0,
  version: BUNDLED_APK_VERSION,
  updateNotes: "",
  isMajor: false,
  fetched: false,
};
let swWaitingUpdateReady = false;
let lastServerUpdatePollMs = 0;

function getAppConfigSafe() {
  const raw = (window.hdAuth && window.hdAuth.appConfig)
    ? window.hdAuth.appConfig
    : { apkUrl: "", appVersion: BUNDLED_APK_VERSION, updateNotes: "", loaded: false };
  let effectiveVer = raw.appVersion || BUNDLED_APK_VERSION;
  let effectiveNotes = raw.updateNotes || "";
  let effectiveIsMajor = isMandatoryMajorFlag(effectiveNotes);
  let effectiveLoaded = Boolean(raw.loaded);

  if (isNativeApkRuntime) {
    const installedVer = getLocalAppVersion(effectiveVer);
    if (compareAppVersions(installedVer, effectiveVer) > 0) effectiveVer = installedVer;
  } else {
    if (serverLocalApkInfo.fetched) {
      effectiveLoaded = true;
      if (serverLocalApkInfo.version && compareAppVersions(serverLocalApkInfo.version, effectiveVer) >= 0) {
        if (compareAppVersions(serverLocalApkInfo.version, effectiveVer) > 0) {
          effectiveVer = serverLocalApkInfo.version;
          if (serverLocalApkInfo.updateNotes) effectiveNotes = serverLocalApkInfo.updateNotes;
          if (serverLocalApkInfo.isMajor) effectiveIsMajor = true;
        } else if (!effectiveNotes && serverLocalApkInfo.updateNotes) {
          effectiveNotes = serverLocalApkInfo.updateNotes;
        }
      }
    }
    if (compareAppVersions(BUNDLED_APK_VERSION, effectiveVer) > 0) {
      effectiveVer = BUNDLED_APK_VERSION;
    }
  }
  return {
    ...raw,
    appVersion: effectiveVer,
    updateNotes: effectiveNotes,
    isMajor: effectiveIsMajor,
    loaded: effectiveLoaded,
  };
}

function getLocalAppVersion(remoteVersion) {
  if (isNativeApkRuntime) {
    let manifestVer = BUNDLED_APK_VERSION;
    if (window.HdAndroid && typeof window.HdAndroid.getAppVersionName === "function") {
      try {
        const nativeVer = String(window.HdAndroid.getAppVersionName() || "").trim();
        if (nativeVer) manifestVer = /^v/i.test(nativeVer) ? nativeVer : "v" + nativeVer;
      } catch (_) {}
    }
    return compareAppVersions(BUNDLED_APK_VERSION, manifestVer) >= 0 ? BUNDLED_APK_VERSION : manifestVer;
  }
  let savedVer = localStorage.getItem(HD_VERSION_STORAGE_KEY);
  if (savedVer) return savedVer;
  const hasPreviousData = Boolean(
    localStorage.getItem("hdRemoteIPOs") ||
    localStorage.getItem("hdIpoSaved") ||
    localStorage.getItem("hdFamilyPans") ||
    localStorage.getItem("hdCustomIPOs")
  );
  // Returning users who used earlier versions start from v1.0 so they receive new update prompts
  savedVer = hasPreviousData ? "v1.0" : (remoteVersion || BUNDLED_APK_VERSION);
  try { localStorage.setItem(HD_VERSION_STORAGE_KEY, savedVer); } catch (_) {}
  return savedVer;
}

async function pollServerAppVersionUpdate(forceNow = false) {
  if (isNativeApkRuntime) return;
  if (!forceNow && Date.now() - lastServerUpdatePollMs < 120000) return;
  lastServerUpdatePollMs = Date.now();
  try {
    const res = await fetch("/api/hdipo/apk-status?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    const d = await res.json();
    if (!d) return;
    serverLocalApkInfo = {
      hasLocalApk: Boolean(d.hasLocalApk),
      sizeBytes: Number(d.sizeBytes || 0),
      version: String(d.version || BUNDLED_APK_VERSION),
      updateNotes: String(d.updateNotes || ""),
      isMajor: Boolean(d.isMajor),
      fetched: true,
    };
    if (currentPage === "home") renderIPOs();
    refreshOpenDrawer();
    checkStartupPopups();
  } catch (_) {}
}

if (!isNativeApkRuntime) {
  pollServerAppVersionUpdate(true);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      pollServerAppVersionUpdate(false);
    }
  });
  setInterval(() => {
    if (document.visibilityState === "visible") {
      pollServerAppVersionUpdate(false);
    }
  }, 10 * 60 * 1000);

  // Instant Service Worker update detection for Web / PWA installs
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => {
        if (!reg) return;
        const onNewWorkerReady = () => {
          swWaitingUpdateReady = true;
          pollServerAppVersionUpdate(true);
          if (currentPage === "home") renderIPOs();
          if (popupOverlay && popupOverlay.classList.contains("hidden")) {
            openUpdatePopup(false);
          }
        };
        if (reg.waiting) onNewWorkerReady();
        reg.addEventListener("updatefound", () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener("statechange", () => {
            if (nw.state === "installed" && navigator.serviceWorker.controller) {
              onNewWorkerReady();
            }
          });
        });
      })
      .catch(() => {});
  }
}

const isInAppWebView = /whatsapp|fban|fbav|instagram|line\/|; wv\)/i.test(navigator.userAgent || "");

function hasAnyApkAvailable(cfg) {
  const c = cfg || getAppConfigSafe();
  return Boolean(serverLocalApkInfo.hasLocalApk || (c.apkUrl && /^https:\/\//i.test(c.apkUrl)));
}

const isAiStudioPreviewHost = /^ais-(dev|pre)-/i.test(window.location.hostname || "");

function toPublicDirectApkUrl(rawUrl) {
  const u = String(rawUrl || "").trim();
  if (!/^https:\/\//i.test(u)) return "";
  const driveFile = u.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (driveFile && driveFile[1]) {
    return `https://drive.usercontent.google.com/download?id=${driveFile[1]}&export=download&confirm=t`;
  }
  const driveOpen = u.match(/drive\.google\.com\/(?:open|uc)\?.*id=([a-zA-Z0-9_-]+)/i);
  if (driveOpen && driveOpen[1]) {
    return `https://drive.usercontent.google.com/download?id=${driveOpen[1]}&export=download&confirm=t`;
  }
  if (/dropbox\.com/i.test(u)) {
    return u.replace(/[?&]dl=0/i, (m) => m.replace("0", "1"));
  }
  return u;
}

function getBaseApkDownloadUrl(cfg) {
  const c = cfg || getAppConfigSafe();
  const ver = encodeURIComponent(c.appVersion || "v1.0");
  const publicExternalUrl = toPublicDirectApkUrl(c.apkUrl);
  // On AI Studio preview domains (ais-dev/ais-pre), external Google Drive/GitHub link avoids cookie redirects on other phones
  if (isAiStudioPreviewHost && publicExternalUrl) {
    return publicExternalUrl;
  }
  if (serverLocalApkInfo.hasLocalApk) {
    return `/api/download/base.apk?v=${ver}`;
  }
  if (publicExternalUrl) {
    return isAiStudioPreviewHost
      ? publicExternalUrl
      : `/api/download/base.apk?url=${encodeURIComponent(c.apkUrl)}&v=${ver}`;
  }
  return "";
}

function getChromeIntentUrl() {
  let origin = window.location.origin;
  if (/^https:\/\/ais-dev-/i.test(origin)) {
    origin = origin.replace(/^https:\/\/ais-dev-/i, "https://ais-pre-");
  }
  const hostPath = origin.replace(/^https?:\/\//i, "") + "/";
  return `intent://${hostPath}#Intent;scheme=https;package=com.android.chrome;end`;
}

function startApkFileDownload(apkUrl, versionLabel) {
  const cfg = getAppConfigSafe();
  const ver = String(versionLabel || cfg.appVersion || "v1.0").replace(/[^a-zA-Z0-9._-]/g, "") || "v1.0";
  const dlUrl = getBaseApkDownloadUrl({ ...cfg, apkUrl: apkUrl || cfg.apkUrl, appVersion: ver });
  if (!dlUrl) return false;

  const isExternal = /^https?:\/\//i.test(dlUrl) && !dlUrl.startsWith(window.location.origin);
  const a = document.createElement("a");
  a.href = dlUrl;
  if (isExternal) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  } else {
    a.setAttribute("download", `HD-IPO-${ver}-base.apk`);
  }
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}

function triggerOneClickBaseApk() {
  const cfg = getAppConfigSafe();
  const ver = cfg.appVersion || "v1.0";
  // If real base.apk is available and not blocked by WhatsApp in-app WebView -> 1-click immediate download!
  if (hasAnyApkAvailable(cfg) && !(isAndroidDevice && isInAppWebView)) {
    startApkFileDownload(cfg.apkUrl, ver);
    try { localStorage.setItem(HD_VERSION_STORAGE_KEY, ver); } catch (_) {}
    showNotice(`⬇️ HD-IPO-${ver}-base.apk download shuru ho gaya! Tap karke Install karein.`);
    return;
  }
  // If native 1-tap Chrome WebAPK install is ready and no APK file yet -> 1-tap instant install!
  if (deferredInstallPrompt && !hasAnyApkAvailable(cfg) && !(isAndroidDevice && isInAppWebView)) {
    runNativeInstallPrompt();
    return;
  }
  openInstallPopup();
}

function openInstallPopup() {
  const cfg = getAppConfigSafe();
  const hasApk = hasAnyApkAvailable(cfg);
  const versionLabel = cfg.appVersion || "v1.0";
  const directBaseApkUrl = getBaseApkDownloadUrl(cfg);

  if (!popupOverlay) {
    return;
  }

  const whatsappChromeHintHtml = (isAndroidDevice && isInAppWebView) ? `
    <div class="hd-popup-status" style="margin-bottom:10px;background:#eff6ff;border-color:#bfdbfe;color:#1e3a8a;">
      <b>Open in Chrome</b><br>
      Smooth installation ke liye is page ko Chrome browser mein open karein:
      <div style="margin-top:7px;">
        <a href="${escapeHtml(getChromeIntentUrl())}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:7px 12px;border-radius:8px;text-decoration:none;font-weight:700;font-size:12px;">
          Open in Chrome →
        </a>
      </div>
    </div>
  ` : "";

  popupOverlay.innerHTML = `
    <div class="hd-popup-card">
      <button class="hd-popup-x" onclick="dismissInstallPopup()" aria-label="Close">✕</button>
      <div class="hd-popup-brand">
        <img src="pwa-192x192.png" alt="HD IPO" class="hd-popup-icon">
        <div>
          <div class="hd-popup-badge">OFFICIAL APP • ${escapeHtml(versionLabel)}</div>
          <h3 class="hd-popup-title">Install HD IPO Live</h3>
        </div>
      </div>

      <p class="hd-popup-desc">
        Fast access aur live IPO updates ke liye apne phone par <b>HD IPO Live</b> install karein.
      </p>

      <ul class="hd-popup-features">
        <li>📈 <b>Live Mainboard & SME GMP</b> + Listing & Closing Price</li>
        <li>📊 <b>3–4 Year Financial Data</b> & Shareholder Quota Details</li>
        <li>👨‍👩‍👧‍👦 <b>Family PAN Allotment</b> Checker & Analysis</li>
      </ul>

      ${whatsappChromeHintHtml}

      <div id="installPopupStatus" class="hd-popup-status hidden"></div>

      ${hasApk ? `
        <a id="popupInstallNowBtn" href="${escapeHtml(directBaseApkUrl)}" download="HD-IPO-${escapeHtml(versionLabel)}-base.apk" class="hd-popup-btn-primary" style="display:block;text-align:center;text-decoration:none;" onclick="onBaseApkClicked()">
          Install App (${escapeHtml(versionLabel)})
        </a>
      ` : `
        <button id="popupInstallNowBtn" class="hd-popup-btn-primary" onclick="handleDirectInstallNow()">
          Install App (${escapeHtml(versionLabel)})
        </button>
      `}

      <div class="hd-popup-row">
        <button class="hd-popup-btn-outline" onclick="openShareModal()">Share App</button>
        <button class="hd-popup-btn-cancel" onclick="dismissInstallPopup()">Cancel</button>
      </div>
    </div>
  `;
  popupOverlay.classList.remove("hidden");
}

function onBaseApkClicked() {
  const cfg = getAppConfigSafe();
  const ver = cfg.appVersion || "v1.0";
  try { localStorage.setItem(HD_VERSION_STORAGE_KEY, ver); } catch (_) {}
  showNotice(`HD IPO ${ver} download shuru ho gaya hai.`);
  const statusEl = document.getElementById("installPopupStatus");
  if (statusEl) {
    statusEl.innerHTML = `
      <b>Download Started</b><br>
      File download complete hone par notification par tap karein aur <b>Install</b> select karein.
    `;
    statusEl.classList.remove("hidden");
  }
}

function dismissInstallPopup() {
  sessionStorage.setItem("hdInstallPopupClosed", "1");
  closePopupOverlay();
}

async function handleDirectInstallNow() {
  const cfg = getAppConfigSafe();
  const hasApk = hasAnyApkAvailable(cfg);
  const statusEl = document.getElementById("installPopupStatus");

  // 1) If base.apk is available -> start 1-click versioned base.apk download immediately!
  if (hasApk) {
    startApkFileDownload(cfg.apkUrl, cfg.appVersion);
    onBaseApkClicked();
    return;
  }

  // 2) If native 1-tap Chrome/Android WebAPK install prompt is ready -> trigger immediately!
  if (deferredInstallPrompt) {
    await runNativeInstallPrompt();
    return;
  }

  // 3) Otherwise show instant Chrome/iOS 1-tap install helper right inside the popup
  const shareUrl = getShareAppLink();
  if (statusEl) {
    if (isInIframe) {
      statusEl.innerHTML = `
        <b>1-Tap Install ke liye Full Browser mein kholein:</b><br>
        <a href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:6px;background:#1d4ed8;color:#fff;padding:6px 10px;border-radius:7px;text-decoration:none;font-weight:700;">🌐 Chrome / Safari mein Kholein ↗</a>
      `;
    } else if (isAndroidDevice && isInAppWebView) {
      statusEl.innerHTML = `
        <b>WhatsApp Browser se Chrome mein kholein:</b><br>
        <a href="${escapeHtml(getChromeIntentUrl())}" style="display:inline-block;margin-top:6px;background:#1d4ed8;color:#fff;padding:6px 10px;border-radius:7px;text-decoration:none;font-weight:700;">🌐 Open in Chrome ↗</a>
      `;
    } else if (isIosDevice) {
      statusEl.innerHTML = `<b>iPhone Install:</b> Safari mein niche <b>Share (↑)</b> dabayein → <b>"Add to Home Screen"</b> → <b>Add</b>.`;
    } else {
      statusEl.innerHTML = `<b>Android Chrome Install:</b> Upar-right <b>3 Dots (⋮)</b> par tap karein → <b>"Install app"</b> ya <b>"Add to Home screen" → Install</b>.`;
    }
    statusEl.classList.remove("hidden");
  } else {
    openInstallGuide();
  }
}

function openInstallGuide() {
  openInstallPopup();
}

async function runNativeInstallPrompt() {
  if (!deferredInstallPrompt) {
    openInstallPopup();
    return;
  }
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  if (choice && choice.outcome === "accepted") {
    const cfg = getAppConfigSafe();
    try { localStorage.setItem(HD_VERSION_STORAGE_KEY, cfg.appVersion || "v1.0"); } catch (_) {}
    if (installBtn) installBtn.classList.add("hidden");
    closePopupOverlay();
    closeAnalysis();
  }
}

async function triggerInstallApp() {
  openInstallPopup();
}

function sendAppUpdateSystemNotification(remoteVer, notes, isMajor) {
  const notifKey = `hdUpdateNotifSent_${remoteVer}`;
  try {
    if (sessionStorage.getItem(notifKey)) return;
    sessionStorage.setItem(notifKey, "1");
  } catch (_) {}

  const cleanNotes = cleanUpdateNotesDisplay(notes);
  const title = isMajor
    ? `🚀 HD IPO Major Update (${remoteVer})`
    : `🔔 HD IPO Update Available (${remoteVer})`;
  const body = cleanNotes || "Naye live IPO features aur fixes ready hain — tap karke update karein.";

  if (typeof getNotificationPermissionState === "function" && getNotificationPermissionState() === "granted") {
    const opts = {
      body,
      icon: "/pwa-192x192.png",
      badge: "/pwa-192x192.png",
      tag: `hd-app-update-${remoteVer}`,
      renotify: true,
    };
    try {
      const n = new Notification(title, opts);
      n.onclick = () => {
        try {
          window.focus();
          openUpdatePopup(false);
          n.close();
        } catch (_) {}
      };
    } catch (_) {
      if (navigator.serviceWorker && navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready
          .then((reg) => {
            if (reg && typeof reg.showNotification === "function") {
              return reg.showNotification(title, opts);
            }
          })
          .catch(() => {});
      }
    }
  }
}

// ===== APP UPDATE POPUP (Har Baar Open Par Aayega Jab Tak Update Now Na Ho) =====
function openUpdatePopup(isPreview = false) {
  if (!popupOverlay) return;
  const cfg = getAppConfigSafe();
  const remoteVer = cfg.appVersion || BUNDLED_APK_VERSION;
  const localVer = isPreview ? "v1.4" : getLocalAppVersion(remoteVer);
  const rawNotes = (cfg.updateNotes || "").trim();
  const notes = cleanUpdateNotesDisplay(rawNotes);
  const isMajor = isPreview ? true : isMajorAppUpdate(remoteVer, localVer, rawNotes, cfg.isMajor);
  const isMandatory = !isPreview && isMandatoryMajorFlag(rawNotes);
  const hasApk = hasAnyApkAvailable(cfg);

  const primaryBtnText = isNativeApkRuntime
    ? `🚀 Update APK Now (${remoteVer})`
    : `🚀 Update App Now (${remoteVer})`;

  popupOverlay.innerHTML = `
    <div class="hd-popup-card update-card">
      ${isMandatory ? "" : `<button class="hd-popup-x" onclick="cancelUpdatePopup()" aria-label="Close">✕</button>`}
      <div class="hd-popup-brand">
        <img src="pwa-192x192.png" alt="HD IPO" class="hd-popup-icon">
        <div>
          <div class="hd-popup-badge update-badge">${isPreview ? "PREVIEW • " : ""}${isMajor ? "MAJOR UPDATE AVAILABLE" : "UPDATE AVAILABLE"}</div>
          <h3 class="hd-popup-title">Update HD IPO Live</h3>
        </div>
      </div>

      <div class="version-compare-bar">
        <span>Current <b>${escapeHtml(localVer)}</b></span>
        <span style="color:#64748b;font-weight:700;">→</span>
        <span style="color:#15803d;">Latest <b>${escapeHtml(remoteVer)}</b></span>
      </div>

      <p class="hd-popup-desc">
        ${isMajor
          ? `<b>Major Update (${escapeHtml(remoteVer)})</b> ready hai! Naye live features aur zaroori fixes bina update kiye nahi milenge — abhi 1-tap mein update karein.`
          : `<b>HD IPO Live (${escapeHtml(remoteVer)})</b> ka naya version aa gaya hai — fast live IPO tracking aur stability improvements ke liye update karein.`}
      </p>

      ${notes ? `
        <div class="update-notes-box">
          <div style="font-size:10.5px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#1e3a8a;margin-bottom:4px;">What's New</div>
          <div>${escapeHtml(notes)}</div>
        </div>
      ` : ""}

      <div id="updatePopupStatus" class="hd-popup-status hidden"></div>

      <button id="popupUpdateNowBtn" class="hd-popup-btn-primary" onclick="runAppUpdateNow(${isPreview ? "true" : "false"})">
        ${escapeHtml(primaryBtnText)}
      </button>

      ${(!isNativeApkRuntime && hasApk && isAndroidDevice) ? `
        <button class="hd-popup-btn-outline" style="width:100%;margin-top:8px;" onclick="downloadUpdatedApkFromPopup()">
          ⬇️ Download Android APK (${escapeHtml(remoteVer)})
        </button>
      ` : ""}

      ${isMandatory ? "" : `
        <button class="hd-popup-btn-cancel" style="width:100%;margin-top:8px;" onclick="cancelUpdatePopup()">
          Later
        </button>
      `}
    </div>
  `;
  popupOverlay.classList.remove("hidden");
}

function downloadUpdatedApkFromPopup() {
  const cfg = getAppConfigSafe();
  const remoteVer = cfg.appVersion || BUNDLED_APK_VERSION;
  startApkFileDownload(cfg.apkUrl, remoteVer);
  showNotice(`⬇️ HD-IPO-${remoteVer}-base.apk download shuru ho gaya! Tap karke Update karein.`);
  const statusEl = document.getElementById("updatePopupStatus");
  if (statusEl) {
    statusEl.innerHTML = `<b>APK Download Started (${escapeHtml(remoteVer)})</b><br>Download complete hone par tap karke <b>Update</b> select karein (purana data safe rahega).`;
    statusEl.classList.remove("hidden");
  }
}

function cancelUpdatePopup() {
  // Deliberately DO NOT update HD_VERSION_STORAGE_KEY in localStorage,
  // so every time the user re-opens the app, the Update Now popup appears again!
  closePopupOverlay();
}

window.__hdApkUpdateProgress = function (pct, message, state) {
  const statusEl = document.getElementById("updatePopupStatus");
  const btn = document.getElementById("popupUpdateNowBtn");
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));

  if (statusEl) {
    statusEl.classList.remove("hidden");
    if (state === "downloading") {
      statusEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;font-weight:700;margin-bottom:6px;">
          <span>${escapeHtml(message || "Downloading update...")}</span>
          <span>${clamped}%</span>
        </div>
        <div style="width:100%;height:7px;background:#dbeafe;border-radius:999px;overflow:hidden;">
          <div style="width:${clamped}%;height:100%;background:#1d4ed8;border-radius:999px;transition:width 0.2s;"></div>
        </div>
      `;
    } else if (state === "installing") {
      statusEl.innerHTML = `
        <b>Update Ready (100%)</b><br>
        ${escapeHtml(message || "Installer khul gaya hai — Update / Install par tap karein.")}
      `;
    } else if (state === "fallback") {
      statusEl.innerHTML = `
        <b>Download Browser mein shuru hua</b><br>
        ${escapeHtml(message || "File download complete hone par tap karke Update karein.")}
      `;
    } else {
      statusEl.innerHTML = `
        <b>Update Info</b><br>
        ${escapeHtml(message || "Internet check karke dobara Update Now dabayein.")}
      `;
    }
  }

  if (btn) {
    if (state === "downloading") {
      btn.disabled = true;
      btn.textContent = `Downloading ${clamped}%...`;
    } else if (state === "installing") {
      btn.disabled = false;
      btn.textContent = "Install / Retry Update";
    } else {
      btn.disabled = false;
      btn.textContent = "Update Now";
    }
  }
};

async function runAppUpdateNow(isPreview = false) {
  const cfg = getAppConfigSafe();
  const remoteVer = cfg.appVersion || BUNDLED_APK_VERSION;
  const statusEl = document.getElementById("updatePopupStatus");

  if (isPreview) {
    showNotice("Preview Mode: Users ko yahan se latest app update milega.");
    closePopupOverlay();
    return;
  }

  // 1) Pure Standalone Mobile APK: Direct In-App Download (0% -> 100%) + Native Android Installer!
  if (isNativeApkRuntime && window.HdAndroid && typeof window.HdAndroid.downloadAndInstallApk === "function") {
    const directUrl = toPublicDirectApkUrl(cfg.apkUrl);
    if (directUrl) {
      window.__hdApkUpdateProgress(5, `Downloading HD IPO ${remoteVer}...`, "downloading");
      window.HdAndroid.downloadAndInstallApk(directUrl, remoteVer);
      return;
    }
    if (statusEl) {
      statusEl.innerHTML = `<b>Update Link Missing</b><br>Owner Settings se naya public APK link publish karein ya latest APK install karein.`;
      statusEl.classList.remove("hidden");
    }
    return;
  }

  // 2) Web / PWA: Save latest version, clear old SW caches, activate waiting SW & reload fresh!
  try { localStorage.setItem(HD_VERSION_STORAGE_KEY, remoteVer); } catch (_) {}
  swWaitingUpdateReady = false;
  showNotice(`🚀 HD IPO ${remoteVer} update ho raha hai...`);
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map((r) => {
          if (r.waiting) {
            try { r.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (_) {}
          }
          return r.update().catch(() => {});
        })
      );
    }
  } catch (_) {}
  window.location.reload();
}

function checkStartupPopups() {
  const cfg = getAppConfigSafe();
  const remoteVer = cfg.appVersion || BUNDLED_APK_VERSION;
  const localVer = getLocalAppVersion(remoteVer);

  // Inside native APK, only prompt when a newer version AND direct download link are live
  if (isNativeApkRuntime && !hasAnyApkAvailable(cfg)) return;

  const hasNewerVersion = cfg.loaded && compareAppVersions(remoteVer, localVer) > 0;
  if ((hasNewerVersion || swWaitingUpdateReady) && lastPromptedUpdateVersion !== remoteVer) {
    lastPromptedUpdateVersion = remoteVer;
    const isMajor = isMajorAppUpdate(remoteVer, localVer, cfg.updateNotes, cfg.isMajor);
    sendAppUpdateSystemNotification(remoteVer, cfg.updateNotes, isMajor);
    openUpdatePopup(false);
  }
}

window.addEventListener("hd-config-loaded", () => {
  if (currentPage === "home") renderIPOs();
  refreshOpenDrawer();
  checkStartupPopups();
});

// ===== MOBILE LOGIN, CLOUD SYNC & OWNER ADMIN DASHBOARD =====
let pendingReturnIpoId = null;
let adminSearchText = "";
let cachedAdminData = null;

function formatShortTime(ts) {
  if (!ts) return "Just now";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

const PUBLIC_WEB_FALLBACK_URL = "https://ais-pre-kagvgilpqnpwpkaqi7qqki-273113077839.asia-northeast1.run.app";

function getShareAppLink() {
  let origin = window.location.origin || "";
  if (!/^https?:\/\//i.test(origin)) {
    const cfg = getAppConfigSafe();
    if (cfg.apkUrl && /^https:\/\//i.test(cfg.apkUrl)) return cfg.apkUrl;
    return PUBLIC_WEB_FALLBACK_URL;
  }
  if (/^https:\/\/ais-dev-/i.test(origin)) {
    origin = origin.replace(/^https:\/\/ais-dev-/i, "https://ais-pre-");
  }
  return origin;
}

function buildSharePromoMessage() {
  const url = getShareAppLink();
  const lines = [
    `📈 *HD IPO Live — Mainboard & SME IPO Tracker*`,
    ``,
    `Har IPO mein apply karne se pehle poora verified data ek jagah dekhein:`,
    `• Live Mainboard & SME IPO GMP (Estimated Listing Gain)`,
    `• 3–4 Year Financial Performance (Revenue, Profit, Net Worth & Debt)`,
    `• Company Strength vs Market Demand Analysis`,
    `• Shareholder Quota Details & Family PAN Allotment Checker`,
    `• Live Subscription, Listing Price & Closing Price Updates`
  ];
  if (url) {
    lines.push(``, `Open HD IPO Live:`, url);
  }
  return lines.join("\n");
}

function openShareModal() {
  if (!popupOverlay) {
    shareNativeDirect();
    return;
  }
  const msg = buildSharePromoMessage();
  const waUrl = "https://wa.me/?text=" + encodeURIComponent(msg);

  popupOverlay.innerHTML = `
    <div class="hd-popup-card">
      <button class="hd-popup-x" onclick="closePopupOverlay()" aria-label="Close">✕</button>
      <div class="hd-popup-brand">
        <img src="pwa-192x192.png" alt="HD IPO" class="hd-popup-icon">
        <div>
          <div class="hd-popup-badge">SHARE HD IPO LIVE</div>
          <h3 class="hd-popup-title">Share with Family & Friends</h3>
        </div>
      </div>

      <p class="hd-popup-desc">
        Neeche diya gaya summary message <b>HD IPO Live</b> link ke saath share hoga:
      </p>

      <div class="share-preview-box">${escapeHtml(msg).replace(/\n/g, "<br>")}</div>

      <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="hd-popup-btn-primary" style="text-decoration:none;display:block;text-align:center;">
        💬 WhatsApp par Bhejein
      </a>

      <div class="hd-popup-row" style="margin-top:8px;">
        <button class="hd-popup-btn-blue" style="margin-top:0;flex:1;" onclick="shareNativeDirect()">📲 Share (All Apps)</button>
        <button class="hd-popup-btn-outline" style="flex:1;" onclick="copyFullShareMessage()">📋 Copy Text</button>
      </div>
    </div>
  `;
  popupOverlay.classList.remove("hidden");
}

function copyFullShareMessage() {
  copyTextSafe(buildSharePromoMessage());
  showNotice("HD IPO Live ka message + Install Link Copy ho gaya! Kahin bhi Paste karke bhej dein.");
}

function shareNativeDirect() {
  const url = getShareAppLink();
  const text = buildSharePromoMessage();
  if (window.HdAndroid && typeof window.HdAndroid.shareText === "function") {
    window.HdAndroid.shareText(text);
    return;
  }
  if (navigator.share) {
    navigator.share({
      title: "HD IPO Live — GMP, Financials & Allotment App",
      text,
      url: /^https?:\/\//i.test(url) ? url : undefined
    }).catch(() => {
      copyFullShareMessage();
    });
  } else {
    copyFullShareMessage();
  }
}

window.handleAndroidBackPress = function () {
  if (popupOverlay && !popupOverlay.classList.contains("hidden")) {
    closePopupOverlay();
    return true;
  }
  if (sideDrawerOverlay && !sideDrawerOverlay.classList.contains("hidden")) {
    closeSideDrawer();
    return true;
  }
  if (analysisModal && !analysisModal.classList.contains("hidden")) {
    closeAnalysis();
    return true;
  }
  if (currentPage !== "home") {
    currentPage = "home";
    navItems.forEach((n) => n.classList.toggle("active", (n.dataset.page || "home") === "home"));
    renderCurrentPage();
    return true;
  }
  return false;
};

function shareAppWithFriends() {
  openShareModal();
}

let otpLoginState = { step: "phone", mobile: "", resendSec: 0, error: "" };
let otpResendInterval = null;

function stopOtpResendTimer() {
  if (otpResendInterval) {
    clearInterval(otpResendInterval);
    otpResendInterval = null;
  }
}

function startOtpResendTimer() {
  stopOtpResendTimer();
  otpLoginState.resendSec = 30;
  otpResendInterval = setInterval(() => {
    otpLoginState.resendSec = Math.max(0, otpLoginState.resendSec - 1);
    const el = document.getElementById("otpResendBtn");
    if (el) {
      if (otpLoginState.resendSec > 0) {
        el.disabled = true;
        el.textContent = `Resend OTP (${otpLoginState.resendSec}s)`;
      } else {
        el.disabled = false;
        el.textContent = "🔄 Resend OTP";
      }
    }
    if (otpLoginState.resendSec <= 0) stopOtpResendTimer();
  }, 1000);
}

function resetOtpFlowToPhone() {
  stopOtpResendTimer();
  otpLoginState = { step: "phone", mobile: otpLoginState.mobile || "", resendSec: 0, error: "" };
  if (window.hdAuth && typeof window.hdAuth.resetOtpState === "function") {
    window.hdAuth.resetOtpState();
  }
  openAuthModal(pendingReturnIpoId);
}

function openAuthModal() {
  openShareModal();
}

function openAdminFromModal() {
  closeAnalysis();
  navItems.forEach((n) => n.classList.remove("active"));
  const adm = document.getElementById("adminNavItem");
  if (adm) adm.classList.add("active");
  currentPage = "admin";
  renderCurrentPage();
}

async function handleSendMobileOtp(isResend = false) {
  if (!window.hdAuth || typeof window.hdAuth.sendMobileOtp !== "function") {
    return showNotice("Auth load ho raha hai, 2 second baad try karein.");
  }
  const mobInput = document.getElementById("otpMobileInput");
  const rawMobile = isResend ? otpLoginState.mobile : (mobInput ? mobInput.value.trim() : otpLoginState.mobile);
  const cleanMobile = String(rawMobile || "").replace(/\D/g, "").slice(-10);

  if (!/^[6-9][0-9]{9}$/.test(cleanMobile)) {
    otpLoginState.error = "Sahi 10-digit Indian mobile number daalein (6, 7, 8 ya 9 se shuru).";
    openAuthModal(pendingReturnIpoId);
    return;
  }

  otpLoginState.mobile = cleanMobile;
  otpLoginState.error = "";

  const btn = document.getElementById(isResend ? "otpResendBtn" : "sendOtpBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Sending OTP...";
  }

  const res = await window.hdAuth.sendMobileOtp(cleanMobile);
  if (res.ok) {
    otpLoginState.step = "otp";
    otpLoginState.error = "";
    startOtpResendTimer();
    showNotice(`OTP bheja gaya hai +91 ${cleanMobile} par 📲`);
    openAuthModal(pendingReturnIpoId);
  } else {
    otpLoginState.error = res.error || "OTP bhejne mein dikkat aayi, dobara try karein.";
    openAuthModal(pendingReturnIpoId);
    showNotice("OTP send nahi ho saka — upar message padhein.");
  }
}

async function handleVerifyMobileOtp() {
  if (!window.hdAuth || typeof window.hdAuth.verifyMobileOtp !== "function") {
    return showNotice("Auth load ho raha hai, 2 second baad try karein.");
  }
  const otpInput = document.getElementById("otpCodeInput");
  const code = otpInput ? otpInput.value.replace(/\D/g, "").trim() : "";
  if (!/^[0-9]{6}$/.test(code)) {
    otpLoginState.error = "6-digit SMS OTP code sahi se daalein.";
    openAuthModal(pendingReturnIpoId);
    return;
  }

  const btn = document.getElementById("verifyOtpBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Verifying OTP...";
  }

  const res = await window.hdAuth.verifyMobileOtp(code, "", savedIds);
  if (res.status === "complete") {
    stopOtpResendTimer();
    otpLoginState = { step: "phone", mobile: "", resendSec: 0, error: "" };
    showNotice("Mobile OTP Verified! Advance Analysis Unlock ho gaya ✅");
    if (pendingReturnIpoId) {
      const targetId = pendingReturnIpoId;
      pendingReturnIpoId = null;
      openAnalysis(targetId);
    } else {
      closeAnalysis();
    }
  } else if (res.status === "needs_name") {
    stopOtpResendTimer();
    otpLoginState = { step: "phone", mobile: "", resendSec: 0, error: "" };
    openAuthModal(pendingReturnIpoId);
  } else {
    otpLoginState.error = res.error || "Galat OTP! Dobara check karke daalein.";
    openAuthModal(pendingReturnIpoId);
  }
}

async function handleAdminGoogleSignIn() {
  if (!window.hdAuth) return showNotice("Auth load ho raha hai, 2 second baad try karein.");
  const res = await window.hdAuth.signInWithGoogle();
  if (res.status === "complete") {
    showNotice("Owner / Admin Login Successful ✅");
    if (pendingReturnIpoId) {
      const targetId = pendingReturnIpoId;
      pendingReturnIpoId = null;
      openAnalysis(targetId);
    } else {
      openAuthModal();
    }
  } else if (res.status === "needs_mobile") {
    openAuthModal(pendingReturnIpoId);
  } else if (res.error) {
    showNotice("Admin login cancel ya block hua — full browser mein try karein.");
  }
}

async function handleCompleteMobileProfile() {
  const nameEl = document.getElementById("regUserName");
  const mobEl = document.getElementById("regUserMobile");
  const btn = document.getElementById("saveProfileBtn");
  const nameVal = nameEl ? nameEl.value.trim() : "";
  const mobVal = mobEl ? mobEl.value.trim() : "";

  if (btn) { btn.disabled = true; btn.textContent = "⏳ Saving..."; }
  try {
    await window.hdAuth.completeMobileProfile(nameVal, mobVal, savedIds);
    showNotice("Swagat hai " + nameVal + "! Advance IPO Analysis Unlock ho gaya ✅");
    if (pendingReturnIpoId) {
      const targetId = pendingReturnIpoId;
      pendingReturnIpoId = null;
      openAnalysis(targetId);
    } else {
      closeAnalysis();
    }
  } catch (err) {
    if (btn) { btn.disabled = false; btn.textContent = "✅ Save & Unlock Advance Analysis"; }
    showNotice(err && err.message ? err.message : "Sahi Naam daalein.");
  }
}

async function handleLogout() {
  if (!window.hdAuth) return;
  stopOtpResendTimer();
  otpLoginState = { step: "phone", mobile: "", resendSec: 0, error: "" };
  await window.hdAuth.signOutUser();
  cachedAdminData = null;
  if (currentPage === "admin") {
    currentPage = "home";
    navItems.forEach((n) => n.classList.toggle("active", n.dataset.page === "home"));
  }
  closeAnalysis();
  renderCurrentPage();
  showNotice("Logout ho gaya!");
}

function updateAuthHeaderUI() {
  const ha = window.hdAuth;
  const accBtn = document.getElementById("accountBtn");
  const admNav = document.getElementById("adminNavItem");
  if (!ha) return;

  const isAdmin = ha.isAdmin();
  if (admNav) admNav.classList.toggle("hidden", !isAdmin);

  if (accBtn) {
    if (ha.hasAdvanceAccess()) {
      const label = isAdmin ? "👑 Admin" : ("👤 " + String(ha.profile?.name || "Member").split(" ")[0].slice(0, 8));
      accBtn.textContent = label;
      accBtn.classList.add("logged-in");
    } else if (ha.isLoggedIn()) {
      accBtn.textContent = "📱 Add No.";
      accBtn.classList.remove("logged-in");
    } else {
      accBtn.textContent = "👤 Login";
      accBtn.classList.remove("logged-in");
    }
  }

  // Merge cloud savedIds & private Family PANs on login
  if (ha.profile && Array.isArray(ha.profile.savedIds) && ha.profile.savedIds.length) {
    const merged = Array.from(new Set([...savedIds, ...ha.profile.savedIds]));
    if (merged.length !== savedIds.length) {
      savedIds = merged;
      localStorage.setItem("hdIpoSaved", JSON.stringify(savedIds));
    }
  }
  if (ha.hasAdvanceAccess() && ha.profile && !window.__hdPansSynced) {
    window.__hdPansSynced = true;
    ha.loadFamilyPans().then((cloudPans) => {
      if (Array.isArray(cloudPans) && cloudPans.length) {
        const existingPans = new Set(familyPans.map(p => p.pan));
        let changed = false;
        cloudPans.forEach(cp => {
          if (!existingPans.has(cp.pan)) {
            familyPans.push(cp);
            changed = true;
          }
        });
        if (changed) {
          localStorage.setItem("hdFamilyPans", JSON.stringify(familyPans));
          if (currentPage === "allotment") renderAllotmentPage();
        }
      }
    }).catch(() => {});
  }
}

async function renderAdminPage(forceReload = false) {
  if (!window.hdAuth || !window.hdAuth.isAdmin()) {
    mainContent.innerHTML = `<div class="empty-box">Sirf App Owner (Admin) is page ko dekh sakte hain.</div>`;
    return;
  }

  if (!cachedAdminData || forceReload) {
    mainContent.innerHTML = `<div class="empty-box">⏳ Live Users & Activity Data load ho raha hai...</div>`;
    try {
      cachedAdminData = await window.hdAuth.fetchAdminDashboard();
    } catch (err) {
      mainContent.innerHTML = `<div class="empty-box">Admin data load nahi ho saka. Dubara try karein.<br><br><button class="btn-analyze" onclick="renderAdminPage(true)">Retry</button></div>`;
      return;
    }
  }

  const { users, activities, stats } = cachedAdminData;
  const q = adminSearchText.trim().toLowerCase();
  const filteredUsers = users.filter(u =>
    !q ||
    String(u.name || "").toLowerCase().includes(q) ||
    String(u.mobile || "").includes(q) ||
    String(u.email || "").toLowerCase().includes(q)
  );

  mainContent.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <div class="page-title" style="margin:0;">👑 Owner User Tracker</div>
      <div style="display:flex;gap:6px;">
        <button class="btn-copy-open" style="background:#15803d;" onclick="shareAppWithFriends()">📤 Share</button>
        <button class="btn-copy-open" style="background:#1d4ed8;" onclick="renderAdminPage(true)">↻ Refresh</button>
      </div>
    </div>

    <div class="admin-stats-grid">
      <div class="admin-stat-box"><small>Total Registered Users</small><strong>${stats.totalUsers}</strong></div>
      <div class="admin-stat-box"><small>Active Today</small><strong style="color:#15803d;">${stats.activeToday}</strong></div>
      <div class="admin-stat-box"><small>Total Advance Views</small><strong>${stats.totalViews}</strong></div>
      <div class="admin-stat-box"><small>Mobile App Installs</small><strong style="color:#b45309;">${stats.appInstalls}</strong></div>
    </div>

    <div class="section-card" style="background:#f0fdf4;border:1.5px solid #86efac;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
        <div class="section-heading" style="margin:0;">📦 APK Version & Auto-Update Control</div>
        <span class="badge badge-mainboard">Live: ${escapeHtml(window.hdAuth.appConfig?.appVersion || "v1.0")}</span>
      </div>
      <p class="about-text" style="margin-bottom:8px;">
        Jab bhi aap naya APK / Update laayein, yahan <b>Version badha kar</b> (jaise <b>v1.0 → v1.1</b>) aur naya APK link daal kar Save karein — sabhi purane users ko <b>har baar app open karne par Update Now / Cancel</b> popup dikhega!
      </p>
      <div class="form-field">
        <label>Direct APK Download URL (https://...)</label>
        <input type="url" id="adminApkUrl" value="${escapeHtml(window.hdAuth.appConfig?.apkUrl || "")}" placeholder="https://github.com/hdipo/.../releases/download/v1.1/HD-IPO.apk">
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label>APK / App Version (e.g. v1.1)</label>
          <input type="text" id="adminApkVersion" value="${escapeHtml(window.hdAuth.appConfig?.appVersion || "v1.0")}" placeholder="v1.1" maxlength="30">
        </div>
        <div class="form-field">
          <label>Update Notes (Kya Naya Hai)</label>
          <input type="text" id="adminUpdateNotes" value="${escapeHtml(window.hdAuth.appConfig?.updateNotes || "")}" placeholder="Fast Live GMP & Bug Fixes" maxlength="240">
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button id="saveApkCfgBtn" class="btn-primary-full" style="background:#15803d;margin:0;flex:1;" onclick="handleSaveApkConfig()">🚀 Save & Push Update</button>
        <button class="btn-copy-open" style="background:#1d4ed8;padding:10px 12px;" onclick="openUpdatePopup(true)">👁️ Preview Popup</button>
      </div>
    </div>

    <div class="section-card">
      <div class="section-heading">👥 Registered Users (${filteredUsers.length})</div>
      <div class="form-field">
        <input type="text" value="${escapeHtml(adminSearchText)}" oninput="adminSearchText=this.value;renderAdminPage(false)" placeholder="Naam, Mobile Number ya Email search karein...">
      </div>
      ${filteredUsers.length === 0 ? `<p class="fin-empty">Abhi koi user register nahi hua hai. Apna App link family & doston ko share karein!</p>` : filteredUsers.map(u => `
        <div class="admin-user-card">
          <div class="admin-user-top">
            <div>
              <div class="admin-user-name">${escapeHtml(u.name)}</div>
              <div class="admin-user-meta">📞 <b>+91 ${escapeHtml(u.mobile)}</b> • ${escapeHtml(u.platform || "Web")}</div>
              <div class="admin-user-meta">✉️ ${escapeHtml(u.email || "-")}</div>
            </div>
            <span class="badge badge-mainboard">${u.viewsCount || 0} Views</span>
          </div>
          <div class="admin-user-meta">
            <b>Last Active:</b> ${escapeHtml(formatShortTime(u.lastActiveAt))} • <b>Logins:</b> ${u.loginCount || 1} • <b>Saved:</b> ${(u.savedIds || []).length}
            ${u.lastIpoViewed ? `<br><b>Last IPO:</b> ${escapeHtml(u.lastIpoViewed)}` : ""}
          </div>
          <div class="admin-user-actions">
            <button class="btn-copy-open" onclick="copyTextSafe('${escapeHtml(u.mobile)}');showNotice('Mobile Copied: ${escapeHtml(u.mobile)}')">📋 Copy No.</button>
            <a class="btn-copy-open" style="background:#16a34a;text-decoration:none;" href="https://wa.me/91${escapeHtml(u.mobile)}" target="_blank" rel="noopener noreferrer">💬 WhatsApp</a>
          </div>
        </div>
      `).join("")}
    </div>

    <div class="section-card">
      <div class="section-heading">⚡ Recent Live Activity (${activities.length})</div>
      ${activities.length === 0 ? `<p class="fin-empty">Abhi koi activity record nahi hai.</p>` : activities.slice(0, 20).map(a => `
        <div class="activity-row">
          <b>${escapeHtml(a.userName)}</b> (${escapeHtml(a.userMobile)}) —
          <span style="color:#1d4ed8;font-weight:700;">${a.action === "view_advance" ? "Viewed " + escapeHtml(a.ipoName) : escapeHtml(a.ipoName)}</span>
          <div style="font-size:10.5px;color:#64748b;">${escapeHtml(formatShortTime(a.createdAt))}</div>
        </div>
      `).join("")}
    </div>
  `;
}

async function handleSaveApkConfig() {
  const urlEl = document.getElementById("adminApkUrl");
  const verEl = document.getElementById("adminApkVersion");
  const notesEl = document.getElementById("adminUpdateNotes");
  const btn = document.getElementById("saveApkCfgBtn");
  const urlVal = urlEl ? urlEl.value.trim() : "";
  const verVal = verEl ? verEl.value.trim() : "v1.0";
  const notesVal = notesEl ? notesEl.value.trim() : "";
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Saving..."; }
  try {
    await window.hdAuth.saveAppConfig(urlVal, verVal, notesVal);
    showNotice(`✅ ${verVal} Save & Live ho gaya! Purane users ko ab app open karte hi Update Now popup dikhega.`);
    renderAdminPage(false);
  } catch (err) {
    if (btn) { btn.disabled = false; btn.textContent = "🚀 Save & Push Update"; }
    showNotice(err && err.message ? err.message : "Sahi https:// APK link aur version daalein.");
  }
}

// ===== 3-LINE SIDE DRAWER MENU & PROFESSIONAL SETTINGS =====
const sideDrawerOverlay = document.getElementById("sideDrawerOverlay");
const sideDrawer = document.getElementById("sideDrawer");

function renderSideDrawer() {
  if (!sideDrawer) return;
  const cfg = getAppConfigSafe();
  const remoteVer = cfg.appVersion || "v1.0";
  const localVer = getLocalAppVersion(remoteVer);
  const hasUpdate = cfg.loaded && compareAppVersions(remoteVer, localVer) > 0;

  sideDrawer.innerHTML = `
    <div class="drawer-header">
      <button class="drawer-close-btn" onclick="closeSideDrawer()" aria-label="Close Menu">✕</button>
      <div class="drawer-profile-row">
        <div class="drawer-avatar">HD</div>
        <div class="drawer-user-info">
          <div class="drawer-user-name">HD IPO Live</div>
          <div class="drawer-user-sub">Mainboard • SME • Live GMP</div>
        </div>
      </div>
      <button class="drawer-login-cta" style="margin-top:12px;background:#ffffff;color:#1d4ed8;" onclick="closeSideDrawer();openShareModal()">
        💬 Share HD IPO Live
      </button>
    </div>

    <div class="drawer-body">
      <div class="drawer-section-label">APP</div>

      <button class="drawer-item" onclick="closeSideDrawer();openShareModal()">
        <span class="drawer-item-icon icon-emerald">📤</span>
        <span class="drawer-item-text">
          <b>Share HD IPO Live</b>
          <small>Family & friends ke saath share karein</small>
        </span>
        <span class="drawer-chevron">›</span>
      </button>

      <button class="drawer-item" onclick="closeSideDrawer();checkForUpdatesManual()">
        <span class="drawer-item-icon icon-indigo">🔄</span>
        <span class="drawer-item-text">
          <b>Check App Update</b>
          <small>Version ${escapeHtml(localVer)}</small>
        </span>
        ${hasUpdate ? `<span class="drawer-item-badge badge-red">NEW</span>` : `<span class="drawer-chevron">›</span>`}
      </button>

      <div class="drawer-section-label">PREFERENCES & DATA</div>

      <button class="drawer-item" onclick="closeSideDrawer();openSettingsModal()">
        <span class="drawer-item-icon icon-slate">⚙️</span>
        <span class="drawer-item-text">
          <b>Settings</b>
          <small>Default IPO tab, Registrar & cache</small>
        </span>
        <span class="drawer-chevron">›</span>
      </button>

      <button class="drawer-item" onclick="closeSideDrawer();syncLiveData(true)">
        <span class="drawer-item-icon icon-sky">↻</span>
        <span class="drawer-item-text">
          <b>Sync Live IPO Data</b>
          <small>Latest GMP, subscription & prices</small>
        </span>
        <span class="drawer-chevron">›</span>
      </button>
    </div>

    <div class="drawer-footer">
      <div><b>HD IPO Live</b> • ${escapeHtml(remoteVer)}</div>
      <small>Mainboard • SME • Live GMP & Allotment</small>
    </div>
  `;
}

function openSideDrawer() {
  if (!sideDrawerOverlay || !sideDrawer) return;
  renderSideDrawer();
  sideDrawerOverlay.classList.remove("hidden");
  requestAnimationFrame(() => {
    sideDrawerOverlay.classList.add("open");
  });
}

function closeSideDrawer() {
  if (!sideDrawerOverlay) return;
  sideDrawerOverlay.classList.remove("open");
  setTimeout(() => {
    if (!sideDrawerOverlay.classList.contains("open")) {
      sideDrawerOverlay.classList.add("hidden");
    }
  }, 220);
}

function refreshOpenDrawer() {
  if (sideDrawerOverlay && !sideDrawerOverlay.classList.contains("hidden")) {
    renderSideDrawer();
  }
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeSideDrawer();
    closePopupOverlay();
  }
});

async function checkForUpdatesManual() {
  showNotice("Checking for updates...");
  try {
    if (!isNativeApkRuntime) {
      await pollServerAppVersionUpdate(true);
    }
    if (window.hdAuth && typeof window.hdAuth.loadAppConfig === "function") {
      await window.hdAuth.loadAppConfig();
    }
  } catch (_) {}
  const cfg = getAppConfigSafe();
  const remoteVer = cfg.appVersion || BUNDLED_APK_VERSION;
  const localVer = getLocalAppVersion(remoteVer);
  if (compareAppVersions(remoteVer, localVer) > 0 || swWaitingUpdateReady) {
    openUpdatePopup(false);
  } else {
    showNotice(`HD IPO Live is up to date (${remoteVer}).`);
  }
}

function saveAppSetting(key, value) {
  appSettings[key] = value;
  try { localStorage.setItem("hdAppSettings", JSON.stringify(appSettings)); } catch (_) {}

  if (key === "defaultCategory") {
    currentCategory = value;
    chips.forEach((c) => c.classList.toggle("active", (c.dataset.category || "all") === value));
    if (currentPage === "home") renderIPOs();
  } else if (key === "defaultTab") {
    currentTab = value;
    tabs.forEach((t) => t.classList.toggle("active", (t.dataset.tab || "live") === value));
    if (currentPage === "home") renderIPOs();
  } else if (key === "defaultRegistrar") {
    selectedRegistrar = value;
    if (currentPage === "allotment") renderAllotmentPage();
  }
  showNotice("✅ Setting save ho gayi!");
}

async function clearAppCacheAndReload() {
  try { localStorage.removeItem("hdRemoteIPOs"); } catch (_) {}
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
  } catch (_) {}
  showNotice("🧹 Cache clear ho gaya! Fresh live data load ho raha hai...");
  closeAnalysis();
  await syncLiveData(true);
}

let ownerTapCounter = 0;
let ownerTapTimer = null;

async function handlePrivateOwnerUnlockTap() {
  ownerTapCounter += 1;
  clearTimeout(ownerTapTimer);
  ownerTapTimer = setTimeout(() => { ownerTapCounter = 0; }, 2200);
  if (ownerTapCounter < 5) return;
  ownerTapCounter = 0;
  if (isNativeApkRuntime) {
    showNotice("Owner Controls Web App (Chrome) mein Settings se open karein.");
    return;
  }
  if (!window.hdAuth) return;
  if (window.hdAuth.isAdmin()) {
    openSettingsModal();
    return;
  }
  try {
    const res = await window.hdAuth.signInWithGoogle();
    if (res.status !== "cancelled" && window.hdAuth.isAdmin()) {
      showNotice("✅ Private Owner Controls unlocked.");
      openSettingsModal();
    }
  } catch (_) {}
}

function openSettingsModal() {
  const cfg = getAppConfigSafe();
  const publishedVer = (window.hdAuth && window.hdAuth.appConfig && window.hdAuth.appConfig.appVersion) || "v1.0";
  const remoteVer = cfg.appVersion || BUNDLED_APK_VERSION;
  const localVer = getLocalAppVersion(remoteVer);
  const isOwner = Boolean(window.hdAuth && window.hdAuth.isAdmin());

  const hasPublicAutoUpdateUrl = Boolean(cfg.apkUrl && /^https:\/\//i.test(cfg.apkUrl) && !/ais-(dev|pre)-/i.test(cfg.apkUrl));
  const isLatestPublished = hasPublicAutoUpdateUrl && compareAppVersions(publishedVer, BUNDLED_APK_VERSION) >= 0;
  const autoUpdateStatusHtml = isLatestPublished
    ? `<div style="background:#dcfce7;border:1px solid #86efac;color:#166534;padding:8px 10px;border-radius:8px;font-size:11.5px;font-weight:700;margin-bottom:10px;">✅ Sabhi Phones Par Live: <b>${escapeHtml(publishedVer)}</b> — Automatic Update Popup ACTIVE hai!</div>`
    : `<div style="background:#fef3c7;border:1px solid #fcd34d;color:#92400e;padding:8px 10px;border-radius:8px;font-size:11.5px;line-height:1.45;margin-bottom:10px;">⚠️ <b>Mobile Phones Par Live: ${escapeHtml(publishedVer)}</b> (Naya <b>${escapeHtml(BUNDLED_APK_VERSION)}</b> abhi push nahi hua)<br>1) Niche se <b>Download base.apk</b> karein<br>2) <b>Google Drive</b> ("Anyone with the link") ya <b>GitHub Release</b> par upload karein<br>3) Link paste karke <b>Save &amp; Push Update</b> dabayein — turant sabhi phones mein <b>${escapeHtml(BUNDLED_APK_VERSION)}</b> aa jayega!</div>`;

  const ownerPrivateSectionHtml = isOwner ? `
      <div class="section-card" style="background:#f8fafc;">
        <div class="section-heading">🔐 Owner Private Controls</div>
        ${autoUpdateStatusHtml}
        <div style="display:flex;gap:8px;margin-bottom:10px;">
          <button type="button" class="btn-primary-full" style="margin:0;flex:1;background:#15803d;" onclick="triggerOneClickBaseApk()">⬇️ Download base.apk (${escapeHtml(BUNDLED_APK_VERSION)})</button>
          <button type="button" class="btn-primary-full" style="margin:0;flex:1;background:#0f172a;" onclick="openApkBuilderModal()">🛠️ APK Builder</button>
        </div>

        <div class="form-field">
          <label>Public Direct APK Link (Google Drive / GitHub Release)</label>
          <input type="url" id="settingsApkUrl" value="${escapeHtml(cfg.apkUrl || "")}" placeholder="https://drive.google.com/file/d/... ya GitHub .apk URL">
        </div>
        <div class="form-grid">
          <div class="form-field">
            <label>Version to Push (e.g. ${escapeHtml(BUNDLED_APK_VERSION)})</label>
            <input type="text" id="settingsApkVer" value="${escapeHtml(remoteVer)}" placeholder="${escapeHtml(BUNDLED_APK_VERSION)}" maxlength="30">
          </div>
          <div class="form-field">
            <label>Update Note (Kya Naya Hai)</label>
            <input type="text" id="settingsApkNotes" value="${escapeHtml(cleanUpdateNotesDisplay(cfg.updateNotes || ""))}" placeholder="Live Listing Price, Price Alerts & Major Fixes" maxlength="225">
          </div>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;color:#1e3a8a;margin-bottom:10px;cursor:pointer;">
          <input type="checkbox" id="settingsMajorUpdate" ${isMandatoryMajorFlag(cfg.updateNotes) ? "checked" : ""} style="width:16px;height:16px;accent-color:#1d4ed8;">
          <span>🚀 Major Update (Sabhi phones par Mandatory Update Notification dikhao)</span>
        </label>
        <button id="saveOwnerApkBtn" class="btn-primary-full" style="margin-top:0;background:#1d4ed8;" onclick="handleOwnerSettingsApkSave()">🚀 Save &amp; Push Update to All Phones</button>
      </div>
  ` : "";

  analysisModal.innerHTML = `
    <div class="modal-header">
      <button class="back-btn" onclick="closeAnalysis()">← Back</button>
      <div class="modal-title">⚙️ App Settings</div>
      <span style="width:48px;"></span>
    </div>
    <div class="modal-body">
      <div class="section-card">
        <div class="section-heading">🏠 Home Screen Preferences</div>

        <div class="form-field">
          <label>Default IPO Category</label>
          <select onchange="saveAppSetting('defaultCategory', this.value)">
            <option value="all" ${appSettings.defaultCategory === "all" ? "selected" : ""}>All IPOs (Mainboard + SME)</option>
            <option value="mainboard" ${appSettings.defaultCategory === "mainboard" ? "selected" : ""}>Mainboard Only</option>
            <option value="sme" ${appSettings.defaultCategory === "sme" ? "selected" : ""}>SME IPO Only</option>
          </select>
        </div>

        <div class="form-field" style="margin-bottom:0;">
          <label>Default Home Tab</label>
          <select onchange="saveAppSetting('defaultTab', this.value)">
            <option value="live" ${appSettings.defaultTab === "live" ? "selected" : ""}>Live IPOs</option>
            <option value="upcoming" ${appSettings.defaultTab === "upcoming" ? "selected" : ""}>Upcoming IPOs</option>
            <option value="closed" ${appSettings.defaultTab === "closed" ? "selected" : ""}>Closed (Allotment / Listing)</option>
            <option value="listed" ${appSettings.defaultTab === "listed" ? "selected" : ""}>Listed IPOs</option>
          </select>
        </div>
      </div>

      <div class="section-card">
        <div class="section-heading">👨‍👩‍👧‍👦 Allotment Preferences</div>

        <div class="form-field" style="margin-bottom:0;">
          <label>Default Allotment Registrar</label>
          <select onchange="saveAppSetting('defaultRegistrar', this.value)">
            <option value="https://in.mpms.mufg.com/Initial_Offer/public-issues.html" ${appSettings.defaultRegistrar.includes("mufg") ? "selected" : ""}>MUFG Intime (Link Intime)</option>
            <option value="https://ipostatus.kfintech.com/" ${appSettings.defaultRegistrar.includes("kfintech") ? "selected" : ""}>KFintech Registrar</option>
            <option value="https://www.bigshareonline.com/ipo_Allotment.html" ${appSettings.defaultRegistrar.includes("bigshare") ? "selected" : ""}>Bigshare Services</option>
            <option value="https://www.bseindia.com/investors/appli_check.aspx" ${appSettings.defaultRegistrar.includes("bseindia") ? "selected" : ""}>BSE India IPO Status</option>
            <option value="https://www.nseindia.com/products/dynaContent/equities/ipos/ipo_login.jsp" ${appSettings.defaultRegistrar.includes("nseindia") ? "selected" : ""}>NSE India IPO Status</option>
          </select>
        </div>
      </div>

      <div class="section-card">
        <div class="section-heading">📦 App Version & Data</div>
        <div class="kv-row" onclick="handlePrivateOwnerUnlockTap()"><span class="kv-label">App Version</span><span class="kv-val">${escapeHtml(localVer)}</span></div>
        <div class="kv-row"><span class="kv-label">Latest Version</span><span class="kv-val" style="color:#15803d;">${escapeHtml(remoteVer)}</span></div>
        <div class="kv-row" style="border:none;"><span class="kv-label">Saved Watchlist / PANs</span><span class="kv-val">${savedIds.length} IPOs • ${familyPans.length} PANs</span></div>

        <div style="display:flex;gap:8px;margin-top:10px;">
          <button class="btn-primary-full" style="margin:0;flex:1;background:#1d4ed8;" onclick="checkForUpdatesManual()">🔄 Check Update</button>
          <button class="btn-primary-full" style="margin:0;flex:1;background:#475569;" onclick="clearAppCacheAndReload()">🧹 Refresh Cache</button>
        </div>
      </div>

      <div class="section-card">
        <div class="section-heading">ℹ️ About HD IPO Live</div>
        <p class="about-text" style="margin-bottom:10px;">
          HD IPO Live aapko Mainboard & SME IPO ka live GMP, 3–4 year RHP financial data, Business Strength vs Market Demand analysis aur Family PAN Allotment tracking deta hai.
        </p>
        <button class="btn-primary-full" style="margin:0;background:#15803d;" onclick="openShareModal()">📤 Share HD IPO Live</button>
      </div>

      ${ownerPrivateSectionHtml}

      <p class="disclaimer">Educational & informational purpose only. Always verify RHP and consult a SEBI-registered advisor before investing.</p>
    </div>
  `;
  analysisModal.classList.remove("hidden");
  analysisModal.scrollTop = 0;
}

async function handleOwnerSettingsApkSave() {
  if (!window.hdAuth) return showNotice("App config load ho raha hai, 2 second baad try karein.");
  const urlVal = (document.getElementById("settingsApkUrl")?.value || "").trim();
  const verVal = (document.getElementById("settingsApkVer")?.value || BUNDLED_APK_VERSION).trim();
  const rawNotesVal = cleanUpdateNotesDisplay(document.getElementById("settingsApkNotes")?.value || "");
  const isMajorChecked = Boolean(document.getElementById("settingsMajorUpdate")?.checked);
  const notesVal = isMajorChecked ? `[MAJOR] ${rawNotesVal || "Important major update with new live features"}`.slice(0, 240) : rawNotesVal;
  const btn = document.getElementById("saveOwnerApkBtn");

  if (!urlVal || !/^https:\/\/.+/i.test(urlVal)) {
    return showNotice("⚠️ Pehle Google Drive ('Anyone with link') ya GitHub Release ka https:// APK link paste karein!");
  }

  if (btn) { btn.disabled = true; btn.textContent = "⏳ Pushing Update..."; }
  try {
    if (!window.hdAuth.isAdmin()) {
      const res = await window.hdAuth.signInWithGoogle();
      if (res.status === "cancelled" || !window.hdAuth.isAdmin()) {
        if (btn) { btn.disabled = false; btn.textContent = "🚀 Save & Push Update to All Phones"; }
        return showNotice("Sirf App Owner account se APK update push kar sakte hain.");
      }
    }
    await window.hdAuth.saveAppConfig(urlVal, verVal, notesVal);
    showNotice(`✅ ${verVal} Push Ho Gaya! Ab sabhi installed Mobile Apps mein turant ${isMajorChecked ? "Mandatory Major Update" : "Update Available"} (${verVal}) notification dikhega!`);
    openSettingsModal();
  } catch (err) {
    if (btn) { btn.disabled = false; btn.textContent = "🚀 Save & Push Update to All Phones"; }
    showNotice(err && err.message ? err.message : "APK link save karne mein error aayi.");
  }
}

function copyBuilderField(val, label) {
  const text = String(val || "").trim();
  if (!text) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => showNotice(`✅ ${label} copy ho gaya!`))
      .catch(() => showNotice(`${label}: ${text}`));
  } else {
    showNotice(`${label}: ${text}`);
  }
}

function openApkBuilderModal() {
  const cfg = getAppConfigSafe();
  const remoteVer = cfg.appVersion || "v1.0";
  const shareUrl = getShareAppLink();
  const zipDownloadUrl = `/api/download/android-project.zip?v=${encodeURIComponent(remoteVer)}&appUrl=${encodeURIComponent(shareUrl)}`;
  const hasApk = hasAnyApkAvailable(cfg);
  const localSizeText = serverLocalApkInfo.hasLocalApk
    ? `✅ Hosted on App (${(serverLocalApkInfo.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`
    : (cfg.apkUrl ? "✅ Direct Link Connected" : "⏳ Abhi base.apk attach nahi hai");

  analysisModal.innerHTML = `
    <div class="modal-header">
      <button class="back-btn" onclick="closeAnalysis()">← Back</button>
      <div class="modal-title">🛠️ Easy HD IPO APK Builder</div>
      <span style="width:48px;"></span>
    </div>
    <div class="modal-body">
      <div class="section-card" style="background:#eff6ff;border-color:#bfdbfe;">
        <div class="section-heading" style="color:#1e3a8a;">📱 APK Status: ${escapeHtml(remoteVer)}</div>
        <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:6px;">${localSizeText}</div>
        <p class="about-text" style="margin:0;">
          Niche diye gaye <b>3 sabse aasan tarikon</b> mein se koi bhi use karke 2 minute mein real signed <b>HD-IPO-${escapeHtml(remoteVer)}-base.apk</b> banayein aur sabhi family/friends ko 1-Click download dein!
        </p>
      </div>

      <div class="section-card">
        <div class="section-heading">⚡ Tarika 1: Sabse Aasan (1 Minute, Phone se hi, Free)</div>
        <p class="about-text" style="margin-bottom:10px;">
          Kisi coding ya laptop ki zaroorat nahi! Niche se details 1-click copy karein aur <b>WebIntoApp</b> par paste karke turant signed <b>base.apk</b> download kar lein:
        </p>

        <div class="kv-row">
          <span class="kv-label">App URL</span>
          <button type="button" class="btn-analyze" style="padding:5px 10px;font-size:11px;" onclick="copyBuilderField('${escapeHtml(shareUrl)}', 'App URL')">📋 Copy URL</button>
        </div>
        <div style="font-size:11px;color:#475569;word-break:break-all;background:#f8fafc;padding:6px 8px;border-radius:8px;margin-bottom:8px;">${escapeHtml(shareUrl)}</div>

        <div class="kv-row">
          <span class="kv-label">App Name: <b>HD IPO</b></span>
          <button type="button" class="btn-analyze" style="padding:5px 10px;font-size:11px;" onclick="copyBuilderField('HD IPO', 'App Name')">📋 Copy</button>
        </div>
        <div class="kv-row">
          <span class="kv-label">Package ID: <b>com.hdipo.live</b></span>
          <button type="button" class="btn-analyze" style="padding:5px 10px;font-size:11px;" onclick="copyBuilderField('com.hdipo.live', 'Package ID')">📋 Copy</button>
        </div>
        <div class="kv-row" style="border:none;">
          <span class="kv-label">HD IPO App Icon (512×512 PNG)</span>
          <a href="/pwa-512x512.png" download="HD-IPO-Icon-512.png" class="btn-analyze" style="padding:5px 10px;font-size:11px;background:#15803d;text-decoration:none;">⬇️ Save Icon</a>
        </div>

        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
          <a href="https://www.webintoapp.com/app-maker" target="_blank" rel="noopener noreferrer" class="btn-primary-full" style="margin:0;flex:1;min-width:140px;text-align:center;text-decoration:none;background:#1d4ed8;">
            🚀 Open WebIntoApp (Free APK) ↗
          </a>
          <a href="https://www.pwabuilder.com/" target="_blank" rel="noopener noreferrer" class="btn-primary-full" style="margin:0;flex:1;min-width:140px;text-align:center;text-decoration:none;background:#0f172a;">
            🧱 Open PWABuilder ↗
          </a>
        </div>
      </div>

      <div class="section-card">
        <div class="section-heading">📦 Tarika 2: Ready-to-Build Android APK Project (.zip)</div>
        <p class="about-text" style="margin-bottom:10px;">
          Humne aapke liye poora native Android Studio project + HD IPO Icon + <b>GitHub Free Auto-APK Builder</b> ready kar diya hai. Is ZIP ko GitHub repo mein daalte hi 90 second mein signed <b>base.apk</b> automatically ban jayegi (bina Android Studio ke!):
        </p>
        <a href="${escapeHtml(zipDownloadUrl)}" download="HD-IPO-${escapeHtml(remoteVer)}-Android-APK-Project.zip" class="btn-primary-full" style="display:block;margin:0;text-align:center;text-decoration:none;background:#0f766e;">
          📦 Download Ready Android APK Project (${escapeHtml(remoteVer)}.zip)
        </a>
      </div>

      <div class="section-card" style="background:#f0fdf4;border-color:#bbf7d0;">
        <div class="section-heading" style="color:#166534;">⬆️ Tarika 3: Bani Hui base.apk Seedha Upload Karein</div>
        <p class="about-text" style="margin-bottom:10px;">
          Jaise hi aapke phone/PC mein <b>base.apk</b> ban jaye, yahan se select karke upload kar dein — turant pure app mein har jagah <b>1-Click HD-IPO-${escapeHtml(remoteVer)}-base.apk</b> download chalu ho jayega!
        </p>
        <div class="form-field">
          <label>Select Signed .apk File (base.apk / app-release.apk)</label>
          <input type="file" id="directApkFileInput" accept=".apk,application/vnd.android.package-archive">
        </div>
        <div class="form-field">
          <label>APK Version Name</label>
          <input type="text" id="directApkVerInput" value="${escapeHtml(remoteVer)}" placeholder="v1.1" maxlength="30">
        </div>
        <button type="button" id="directApkUploadBtn" class="btn-primary-full" style="margin-top:0;background:#15803d;" onclick="handleDirectBaseApkUpload()">
          ⬆️ Upload base.apk & Activate 1-Click Download
        </button>

        <div style="margin-top:12px;padding-top:12px;border-top:1px dashed #86efac;">
          <div style="font-size:12px;font-weight:800;color:#166534;margin-bottom:6px;">Ya Google Drive / GitHub Release Link Save Karein (Permanent):</div>
          <div class="form-field" style="margin-bottom:8px;">
            <input type="url" id="builderApkUrl" value="${escapeHtml(cfg.apkUrl || "")}" placeholder="https://drive.google.com/file/d/... ya GitHub .apk link">
          </div>
          <button type="button" id="builderSaveLinkBtn" class="btn-primary-full" style="margin-top:0;background:#1d4ed8;" onclick="handleBuilderApkLinkSave()">
            💾 Save Permanent APK Link
          </button>
        </div>
      </div>

      ${hasApk ? `
        <button type="button" class="btn-primary-full" style="background:#0f172a;" onclick="triggerOneClickBaseApk()">
          ⬇️ Test 1-Click HD-IPO-${escapeHtml(remoteVer)}-base.apk Download
        </button>
      ` : ""}
    </div>
  `;
  analysisModal.classList.remove("hidden");
  analysisModal.scrollTop = 0;
}

async function ensureOwnerSignedIn() {
  if (!window.hdAuth) throw new Error("App config load ho raha hai, 2 second baad try karein.");
  if (!window.hdAuth.isAdmin()) {
    const res = await window.hdAuth.signInWithGoogle();
    if (res.status === "cancelled" || !window.hdAuth.isAdmin()) {
      throw new Error("Sirf App Owner account se hi APK upload/save kar sakte hain.");
    }
  }
  const token = await window.hdAuth.getIdToken();
  if (!token) throw new Error("Owner verification token nahi mila, dobara try karein.");
  return token;
}

async function handleDirectBaseApkUpload() {
  const fileInput = document.getElementById("directApkFileInput");
  const verVal = (document.getElementById("directApkVerInput")?.value || "v1.0").trim() || "v1.0";
  const btn = document.getElementById("directApkUploadBtn");
  const file = fileInput && fileInput.files ? fileInput.files[0] : null;
  if (!file) {
    return showNotice("Pehle apne phone/PC se .apk file select karein.");
  }
  if (file.size > 44 * 1024 * 1024) {
    return showNotice("APK file 44 MB se chhoti honi chahiye.");
  }

  if (btn) { btn.disabled = true; btn.textContent = "⏳ Uploading base.apk..."; }
  try {
    const token = await ensureOwnerSignedIn();
    const res = await fetch("/api/hdipo/upload-apk", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/vnd.android.package-archive",
      },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "APK upload fail hua.");
    }
    serverLocalApkInfo = { hasLocalApk: true, sizeBytes: Number(data.sizeBytes || file.size) };
    const cfg = getAppConfigSafe();
    await window.hdAuth.saveAppConfig(cfg.apkUrl || "", verVal, cfg.updateNotes || "New base.apk update").catch(() => {});
    showNotice(`✅ HD-IPO-${verVal}-base.apk live ho gaya! Ab har jagah 1-Click download chalega.`);
    if (currentPage === "home") renderIPOs();
    refreshOpenDrawer();
    openApkBuilderModal();
  } catch (err) {
    if (btn) { btn.disabled = false; btn.textContent = "⬆️ Upload base.apk & Activate 1-Click Download"; }
    showNotice(err && err.message ? err.message : "APK upload karne mein error aayi.");
  }
}

async function handleBuilderApkLinkSave() {
  const urlVal = (document.getElementById("builderApkUrl")?.value || "").trim();
  const verVal = (document.getElementById("directApkVerInput")?.value || "v1.0").trim() || "v1.0";
  const btn = document.getElementById("builderSaveLinkBtn");
  if (!urlVal) return showNotice("Pehle Google Drive / GitHub .apk link paste karein.");

  if (btn) { btn.disabled = true; btn.textContent = "⏳ Saving..."; }
  try {
    await ensureOwnerSignedIn();
    const cfg = getAppConfigSafe();
    await window.hdAuth.saveAppConfig(urlVal, verVal, cfg.updateNotes || "Direct APK Release");
    showNotice(`✅ Link save ho gaya! Ab har jagah 1-Click HD-IPO-${verVal}-base.apk download chalega.`);
    if (currentPage === "home") renderIPOs();
    refreshOpenDrawer();
    openApkBuilderModal();
  } catch (err) {
    if (btn) { btn.disabled = false; btn.textContent = "💾 Save Permanent APK Link"; }
    showNotice(err && err.message ? err.message : "APK link save karne mein error aayi.");
  }
}

// Offline status bar (PWA best practice)
(function setupOfflineIndicator() {
  const barId = "hdOfflineBar";
  const updateOfflineBar = () => {
    let bar = document.getElementById(barId);
    if (!navigator.onLine) {
      if (!bar) {
        bar = document.createElement("div");
        bar.id = barId;
        bar.style.cssText =
          "position:fixed;bottom:72px;left:50%;transform:translateX(-50%);z-index:9998;background:#f59e0b;color:#fff;padding:6px 14px;border-radius:999px;font-size:12px;font-weight:700;box-shadow:0 4px 14px rgba(0,0,0,.2);white-space:nowrap;";
        bar.textContent = "⚡ Offline Mode — Cached IPO data dikh raha hai";
        document.body.appendChild(bar);
      }
    } else if (bar) {
      bar.remove();
    }
  };
  window.addEventListener("online", updateOfflineBar);
  window.addEventListener("offline", updateOfflineBar);
  updateOfflineBar();
})();

window.addEventListener("hd-auth-changed", () => {
  updateAuthHeaderUI();
  refreshOpenDrawer();
  if (currentPage === "home") renderIPOs();
  if (activeAnalysisIpoId && !analysisModal.classList.contains("hidden")) {
    const ipo = getAllIPOs().find(item => String(item.id) === String(activeAnalysisIpoId));
    if (ipo) openAnalysis(ipo.id);
  }
});

// ===== NATIVE ANDROID BACK BUTTON HANDLER (Never Exit Accidentally) =====
let lastAndroidBackTapAt = 0;
window.__hdHandleAndroidBack = function () {
  if (popupOverlay && !popupOverlay.classList.contains("hidden")) {
    closePopupOverlay();
    return true;
  }
  if (sideDrawerOverlay && !sideDrawerOverlay.classList.contains("hidden")) {
    closeSideDrawer();
    return true;
  }
  if (analysisModal && !analysisModal.classList.contains("hidden")) {
    closeAnalysis();
    return true;
  }
  if (currentPage !== "home") {
    currentPage = "home";
    navItems.forEach((n) => n.classList.toggle("active", (n.dataset.page || "home") === "home"));
    renderCurrentPage();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return true;
  }
  if (currentSearch && searchInput) {
    currentSearch = "";
    searchInput.value = "";
    renderCurrentPage();
    return true;
  }
  const now = Date.now();
  if (now - lastAndroidBackTapAt < 2000) {
    return false; // Allow native Android exit on double-back
  }
  lastAndroidBackTapAt = now;
  showNotice("Press Back again to exit HD IPO");
  return true;
};

// ===== SMOOTH PULL-TO-REFRESH (Live GMP + App Update Check) =====
(function setupPullToRefresh() {
  let startY = 0;
  let pulling = false;
  let pullDist = 0;
  let pill = null;

  function ensurePill() {
    if (!pill) {
      pill = document.createElement("div");
      pill.className = "hd-ptr-pill";
      pill.textContent = "↓ Pull to refresh live GMP";
      document.body.appendChild(pill);
    }
    return pill;
  }

  window.addEventListener("touchstart", (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    if (window.scrollY > 4) return;
    if (analysisModal && !analysisModal.classList.contains("hidden")) return;
    if (sideDrawerOverlay && !sideDrawerOverlay.classList.contains("hidden")) return;
    if (popupOverlay && !popupOverlay.classList.contains("hidden")) return;
    startY = e.touches[0].clientY;
    pulling = true;
    pullDist = 0;
  }, { passive: true });

  window.addEventListener("touchmove", (e) => {
    if (!pulling || !e.touches || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 10 || window.scrollY > 4) {
      if (pill) pill.classList.remove("visible");
      return;
    }
    pullDist = Math.min(110, dy);
    const p = ensurePill();
    p.classList.add("visible");
    p.style.transform = `translate(-50%, ${Math.min(16, pullDist * 0.45 - 32)}px)`;
    p.textContent = pullDist >= 68 ? "↻ Release to sync live data" : "↓ Pull to refresh live GMP";
  }, { passive: true });

  window.addEventListener("touchend", () => {
    if (!pulling) return;
    pulling = false;
    const shouldRefresh = pullDist >= 68;
    pullDist = 0;
    if (shouldRefresh) {
      const p = ensurePill();
      p.classList.add("visible");
      p.style.transform = "translate(-50%, 6px)";
      p.textContent = "↻ Syncing live GMP & checking updates...";
      Promise.all([
        syncLiveData(true).catch(() => {}),
        typeof window.hdCheckRemoteConfigNow === "function" ? window.hdCheckRemoteConfigNow().catch(() => {}) : Promise.resolve()
      ]).finally(() => {
        setTimeout(() => {
          if (pill) {
            pill.classList.remove("visible");
            pill.style.transform = "translate(-50%, -60px)";
          }
        }, 500);
      });
    } else if (pill) {
      pill.classList.remove("visible");
      pill.style.transform = "translate(-50%, -60px)";
    }
  }, { passive: true });
})();

// APPLY SAVED DEFAULT CATEGORY & TAB CHIPS + INITIAL RENDER + AUTO LIVE SYNC
if (Array.isArray(remoteIPOs) && remoteIPOs.length > 0) {
  remoteIPOs.forEach((item) => {
    try {
      if (item.industryPe === 26) item.industryPe = 0;
      if (item.registrar) item.registrar = sanitizeRegistrarName(item.registrar);
      if (item.smartMoney && (item.allotmentIso || item.listingIso)) {
        const locks = computeAnchorLockInDates(item.allotmentIso, item.listingIso, item.smartMoney.anchorLockIn30, item.smartMoney.anchorLockIn90);
        item.smartMoney.anchorLockIn30 = locks.lock30;
        item.smartMoney.anchorLockIn90 = locks.lock90;
      }
      runAutoAnalyst(item);
    } catch (_) {}
  });
}
chips.forEach((c) => c.classList.toggle("active", (c.dataset.category || "all") === currentCategory));
tabs.forEach((t) => t.classList.toggle("active", (t.dataset.tab || "live") === currentTab));
updateAuthHeaderUI();
renderCurrentPage();
syncLiveData(false);
if (window.hdAuth && window.hdAuth.appConfig && window.hdAuth.appConfig.loaded) {
  checkStartupPopups();
} else {
  // Fallback if Firestore config takes longer than 2s (e.g., offline)
  setTimeout(() => { checkStartupPopups(); }, 2200);
}


