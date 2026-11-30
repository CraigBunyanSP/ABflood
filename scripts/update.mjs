// Fetches live data, runs the outlook model and writes docs/data.json.
// Run with Node 20+:  node scripts/update.mjs
// No dependencies. All network access goes through `get`, so the same
// build() can be exercised in a browser or against saved fixtures.

import {
  MODEL, windowOutlook, riskLevel, RISK_TEXT, wetnessText, snowFlag,
  tideEvents, round,
} from './model.mjs';

const KIWIS = 'https://timeseries.sepa.org.uk/KiWIS/KiWIS?service=kisters&type=queryServices&datasource=0&request=getTimeseriesValues&format=json';
export const TS = {
  renagour: '61246010',      // Duchray Water at Renagour Bridge, Aberfoyle - stage, 15 min
  renagourDayMax: '61250010',
  lochArd: '61262010',       // Loch Ard - stage, 15 min
  duchrayUpper: '61214010',  // Duchray Water (upstream station) - stage, 15 min
  rainHighCorrie: '56545010',// High Corrie (Gartmore) rain gauge - hourly total
  craigforth: '59973010',    // River Forth at Craigforth, Stirling - stage, 15 min
  craigforthDayMax: '59977010',
};
export const FLOODLINE_ABERFOYLE = 'https://floodline.sepa.org.uk/live-flood-information/info/group-id/27335/';
const STIRLING_HW_OFFSET_MIN = 45; // approx. Stirling high water after Leith
const TIDE_POINT = { lat: 56.04, lon: -3.21 }; // Firth of Forth off Leith

const iso = (ms) => new Date(ms).toISOString().slice(0, 19);
const H = 3600e3;

async function kiwis(get, ts, fromMs, toMs) {
  const url = `${KIWIS}&ts_id=${ts}&from=${iso(fromMs)}&to=${iso(toMs)}`;
  const j = JSON.parse(await get(url));
  return (j[0]?.data || []).filter((r) => r[1] != null).map((r) => [Date.parse(r[0]), Number(r[1])]);
}

// 15 min series -> hourly max, [[ms, v]]
function hourlyMax(series) {
  const m = new Map();
  for (const [t, v] of series) {
    const k = Math.floor(t / H) * H;
    if (!m.has(k) || v > m.get(k)) m.set(k, v);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => [t, round(v, 3)]);
}

function trendOf(series) {
  if (series.length < 5) return 'unknown';
  const [tl, vl] = series[series.length - 1];
  let ref = null;
  for (let i = series.length - 1; i >= 0; i--) if (tl - series[i][0] >= H) { ref = series[i][1]; break; }
  if (ref == null) return 'unknown';
  const d = vl - ref;
  if (d > 0.02) return 'rising';
  if (d < -0.02) return 'falling';
  return 'steady';
}

function latestOf(series) {
  if (!series.length) return null;
  const [t, v] = series[series.length - 1];
  return { t, v: round(v, 3), trend: trendOf(series) };
}

const londonFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
function london(ms) {
  const p = Object.fromEntries(londonFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

// SEPA Floodline page -> status
export function parseFloodline(html) {
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&ndash;|&#8211;/g, '-').replace(/\s+/g, ' ');
  const upd = text.match(/Last updated:?\s*(.{6,40}? at \d{1,2}:\d{2})/i);
  const updated = upd ? upd[1].trim() : null;
  let status = 'unknown';
  if (/currently no flood warning or alert in force/i.test(text)) status = 'none';
  else if (/danger to life/i.test(text)) status = 'severe';
  else if (/(flooding is expected|immediate action is required)/i.test(text)) status = 'warning';
  else if (/(flooding is possible|be prepared)/i.test(text)) status = 'alert';
  let message = null;
  if (status !== 'none' && status !== 'unknown' && upd) {
    let body = text.slice(upd.index + upd[0].length);
    const stop = body.search(/\b(Remain vigilant|SEPA is |SEPA will|Sign up|Floodline|Back to top|Find out more|Return to)/);
    if (stop > 0) body = body.slice(0, stop);
    body = body.replace(/^.*?(Immediate action is required|Be prepared|Danger to life)\s*/i, '')
      .replace(/^(Severe Flood Warning|Flood Warning|Flood Alert|Warning|Alert)( Update)?\.?\s*/i, '')
      .replace(/\s+\./g, '.').trim();
    message = body.slice(0, 600) || null;
  }
  return { status, updated, message };
}

// Met Office warnings RSS -> list of titles mentioning rain/snow
export function parseMetOfficeRss(xml) {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const title = (m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    const link = (m[1].match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
    const desc = (m[1].match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '';
    const clean = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
    return { title: clean(title), link: clean(link), description: clean(desc) };
  });
  return items.filter((i) => /rain|snow|thunder/i.test(i.title + i.description) && /Stirling/i.test(i.description));
}

export async function build({ get, now = Date.now() }) {
  const errors = {};
  const safe = async (name, fn, fallback) => {
    try { return await fn(); } catch (e) { errors[name] = String(e.message || e).slice(0, 200); return fallback; }
  };
  const from5d = now - 5 * 24 * H;

  const [ren, ard, duchU, rainObs, craig, ren15yr, craigDm] = await Promise.all([
    safe('renagour', () => kiwis(get, TS.renagour, from5d, now + H), []),
    safe('lochArd', () => kiwis(get, TS.lochArd, from5d, now + H), []),
    safe('duchrayUpper', () => kiwis(get, TS.duchrayUpper, from5d, now + H), []),
    safe('rainGauge', () => kiwis(get, TS.rainHighCorrie, from5d, now + H), []),
    safe('craigforth', () => kiwis(get, TS.craigforth, from5d, now + H), []),
    safe('renagourHistory', () => kiwis(get, TS.renagourDayMax, Date.UTC(2015, 0, 1), now), []),
    safe('craigforthHistory', () => kiwis(get, TS.craigforthDayMax, now - 10 * 365 * 24 * H, now), []),
  ]);

  // --- Rainfall forecast (Open-Meteo, UK Met Office model) ------------------
  const lat = MODEL.points.map((p) => p.lat).join(',');
  const lon = MODEL.points.map((p) => p.lon).join(',');
  const omUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=precipitation,snowfall,temperature_2m&models=ukmo_seamless&past_days=9&forecast_days=6&timezone=GMT`;
  const om = await safe('forecast', async () => JSON.parse(await get(omUrl)), null);

  let rainCatch = [], snowCatch = [], tempCatch = [], times = [];
  if (om) {
    const pts = Array.isArray(om) ? om : [om];
    times = pts[0].hourly.time.map((t) => Date.parse(t + 'Z'));
    const mean = (key) => times.map((_, i) => {
      const v = pts.map((p) => p.hourly[key][i]);
      return v.some((x) => x == null) ? null : v.reduce((a, b) => a + b, 0) / v.length;
    });
    rainCatch = mean('precipitation');
    snowCatch = mean('snowfall');
    tempCatch = mean('temperature_2m');
  }
  const nowIdx = times.findIndex((t) => t > now - H && t <= now);
  const lastValid = rainCatch.reduce((acc, v, i) => (v != null ? i : acc), -1);
  const haveWindow = (s) => s - 192 >= 0 && s + 24 <= lastValid + 1;

  const windows = [];
  if (nowIdx >= 0) {
    for (const [label, off] of [['Next 24 hours', 0], ['24 to 48 hours', 24]]) {
      const s = nowIdx + off;
      if (haveWindow(s)) windows.push({ label, start: times[s], end: times[s] + 24 * H, ...windowOutlook(rainCatch, s) });
    }
  }

  const days = [];
  if (nowIdx >= 0) {
    const today = london(now).date;
    for (let i = 0; i < times.length && days.length < 5; i++) {
      const l = london(times[i]);
      if (l.hour === 0 && l.date >= today && haveWindow(i)) {
        days.push({ date: l.date, start: times[i], ...windowOutlook(rainCatch, i) });
      }
    }
    // if today's local midnight is before the 8-day lookback, fall back to
    // starting today's card at the current hour
    if (days.length === 0 || days[0].date !== today) {
      if (haveWindow(nowIdx)) days.unshift({ date: today, start: times[nowIdx], partial: true, ...windowOutlook(rainCatch, nowIdx) });
    }
  }

  const snow = nowIdx >= 0 ? snowFlag(snowCatch, tempCatch, nowIdx) : null;

  // --- Live river state -----------------------------------------------------
  const renLatest = latestOf(ren);
  const warning = await safe('floodline', async () => parseFloodline(await get(FLOODLINE_ABERFOYLE)), { status: 'unknown', updated: null, message: null });
  const metOffice = await safe('metOffice', async () => parseMetOfficeRss(await get('https://www.metoffice.gov.uk/public/data/PWSCache/WarningsRSS/Region/ta')), []);

  // how unusual is the current level? most recent earlier day with a higher peak
  let highestSince = null;
  if (renLatest) {
    const past = ren15yr.filter(([t]) => t < now - 2 * 24 * H);
    for (let i = past.length - 1; i >= 0; i--) if (past[i][1] >= renLatest.v) { highestSince = past[i][0]; break; }
    if (highestSince == null && past.length && renLatest.v >= MODEL.high.level) highestSince = 'record';
  }
  const peaks = topPeaks(ren15yr, 5);

  let liveLevel = 0;
  if (renLatest) {
    if (renLatest.v >= MODEL.warning.level) liveLevel = 3;
    else if (renLatest.v >= MODEL.warning.level - 0.2 && renLatest.trend === 'rising') liveLevel = 2;
    else if (renLatest.v >= MODEL.high.level) liveLevel = 1;
  }
  const sepaLevel = { severe: 3, warning: 3, alert: 1 }[warning.status] || 0;
  const forecastLevel = windows.length ? windows[0].level : 0;
  const headlineLevel = Math.max(liveLevel, sepaLevel, forecastLevel);
  const headline = makeHeadline({ warning, renLatest, liveLevel, forecastLevel, windows, headlineLevel });

  // --- Stirling: tides + river ---------------------------------------------
  const stirling = await safe('tides', async () => {
    const url = `https://marine-api.open-meteo.com/v1/marine?latitude=${TIDE_POINT.lat}&longitude=${TIDE_POINT.lon}&hourly=sea_level_height_msl&past_days=14&forecast_days=4&timezone=GMT`;
    const j = JSON.parse(await get(url));
    const tt = j.hourly.time.map((t) => Date.parse(t + 'Z'));
    const vv = j.hourly.sea_level_height_msl;
    if (!vv || vv.filter((v) => v != null).length < 200) throw new Error('no tide data');
    const shift = STIRLING_HW_OFFSET_MIN * 60e3;
    const events = tideEvents(tt, vv).map((e) => ({ ...e, t: e.t + shift })).filter((e) => e.t >= now - 3 * H && e.t <= now + 76 * H);
    const curve = tt.map((t, i) => [t + shift, vv[i]]).filter(([t, v]) => v != null && t >= now - 24 * H && t <= now + 72 * H).map(([t, v]) => [t, round(v, 2)]);
    const craigLatest = latestOf(craig);
    let craigPct = null;
    if (craigLatest && craigDm.length > 300) craigPct = round(craigDm.filter(([, v]) => v < craigLatest.v).length / craigDm.length, 3);
    return {
      offsetMinutes: STIRLING_HW_OFFSET_MIN,
      events,
      curve,
      craigforth: { latest: craigLatest, percentile: craigPct, series: hourlyMax(craig) },
    };
  }, null);

  const out = {
    generated: now,
    model: { thresholds: { high: MODEL.high.level, warning: MODEL.warning.level }, trainedOn: MODEL.trainedOn, points: MODEL.points },
    headline: { level: headlineLevel, ...headline },
    warning: { ...warning, url: FLOODLINE_ABERFOYLE },
    metOffice,
    river: {
      renagour: { latest: renLatest, series: hourlyMax(ren), highestSince, peaks },
      lochArd: { latest: latestOf(ard), series: hourlyMax(ard) },
      duchrayUpper: { latest: latestOf(duchU), series: hourlyMax(duchU) },
    },
    rain: {
      gauge: rainObs.map(([t, v]) => [t, round(v, 1)]),
      catchment: times.map((t, i) => [t, rainCatch[i] == null ? null : round(rainCatch[i], 2)]).filter(([t, v]) => v != null && t >= now - 5 * 24 * H),
      nowIdxTime: nowIdx >= 0 ? times[nowIdx] : null,
    },
    outlook: { windows, days, wetness: windows[0] ? { mm: windows[0].wetness + windows[0].rainBefore, text: wetnessText(windows[0].wetness + windows[0].rainBefore) } : null },
    snow,
    stirling,
    errors,
  };
  return out;
}

function topPeaks(dayMax, n) {
  const s = [...dayMax].sort((a, b) => b[1] - a[1]);
  const picked = [];
  for (const p of s) {
    if (picked.every((q) => Math.abs(q[0] - p[0]) > 4 * 24 * H)) picked.push(p);
    if (picked.length >= n) break;
  }
  return picked.map(([t, v]) => ({ t, v: round(v, 2) }));
}

function makeHeadline({ warning, renLatest, liveLevel, forecastLevel, windows, headlineLevel }) {
  const rising = renLatest?.trend === 'rising';
  if (warning.status === 'severe') return { title: 'Severe flood warning in force', sub: 'Danger to life. Follow SEPA and emergency services advice.' };
  if (warning.status === 'warning') return { title: 'Flood warning in force', sub: rising ? 'SEPA expect flooding in Aberfoyle and the river is still rising.' : 'SEPA expect flooding in Aberfoyle.' };
  if (liveLevel === 3) return { title: 'River at flood warning level', sub: rising ? 'The Duchray Water is at the level where SEPA have issued past warnings, and rising.' : 'The Duchray Water is at the level where SEPA have issued past warnings.' };
  if (liveLevel === 2) return { title: 'River close to flood level and rising', sub: 'Keep an eye on SEPA Floodline.' };
  if (headlineLevel === forecastLevel && forecastLevel > 0) {
    const w = windows[0];
    return { title: RISK_TEXT[forecastLevel].label, sub: `${w.rain} mm of rain forecast over the hills in the next 24 hours, on ${wetnessText(w.wetness + w.rainBefore).toLowerCase()}.` };
  }
  if (liveLevel === 1) return { title: 'River high', sub: rising ? 'Well above normal and rising.' : 'Well above normal.' };
  if (warning.status === 'alert') return { title: 'Flood alert for the wider area', sub: 'Flooding is possible. Be prepared.' };
  return { title: 'No flooding expected', sub: 'No significant rise forecast in the next 24 hours.' };
}

// --- CLI -------------------------------------------------------------------
const isMain = typeof process !== 'undefined' && process.argv?.[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const fs = await import('node:fs/promises');
  const get = async (url) => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await fetch(url, { headers: { 'User-Agent': 'aberfoyle-river-outlook (community flood info)' }, signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error(`${r.status} ${url}`);
        return await r.text();
      } catch (e) {
        if (attempt === 3) throw e;
        await new Promise((res) => setTimeout(res, 2000 * attempt));
      }
    }
  };
  const data = await build({ get });
  await fs.writeFile(new URL('../docs/data.json', import.meta.url), JSON.stringify(data));
  // append one line per run to a log, so forecasts can be checked later
  const w = data.outlook.windows[0];
  const line = [new Date(data.generated).toISOString(), data.river.renagour.latest?.v ?? '', data.warning.status, w?.rain ?? '', w?.pWarn ?? '', w?.pHigh ?? '', data.headline.level].join(',');
  const logUrl = new URL('../docs/history.csv', import.meta.url);
  let existing = '';
  try { existing = await fs.readFile(logUrl, 'utf8'); } catch { existing = 'time,renagour_m,sepa_status,rain_next24_mm,p_warning_next24,p_high_next24,headline_level\n'; }
  await fs.writeFile(logUrl, existing + line + '\n');
  console.log(JSON.stringify({ headline: data.headline, errors: data.errors, windows: data.outlook.windows }, null, 2));
}
