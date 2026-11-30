// Offline test: runs build() against fixture responses shaped exactly like the
// real APIs (checked live on 30 Nov 2026), writes docs/data.json.
import { build, parseFloodline, parseMetOfficeRss } from '../scripts/update.mjs';
import fs from 'node:fs/promises';

const H = 3600e3;
const now = Date.parse(process.argv[2] || '2026-11-30T13:40:00Z');
const quiet = process.argv[3] === 'quiet';
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const kiwisResp = (fn, step, from, to) => {
  const data = [];
  for (let t = Math.ceil(from / step) * step; t <= Math.min(to, now); t += step) data.push([new Date(t).toISOString(), fn(t)]);
  return JSON.stringify([{ ts_id: 'x', rows: String(data.length), columns: 'Timestamp,Value', data }]);
};
const hrsBefore = (t) => (now - t) / H;
const renagour = (t) => {
  if (quiet) return 0.6 + 0.02 * Math.sin(t / 5e6);
  const h = hrsBefore(t);
  if (h > 24) return 0.9 + 0.5 * Math.exp(-((h - 47) ** 2) / 20);
  if (h > 9) return 1.15 + (24 - h) * 0.008;
  return 1.26 + (9 - h) * 0.18 - (9 - h) ** 2 * 0.004;
};
const lochArd = (t) => (quiet ? 0.95 : 1.24 + Math.max(0, 10 - hrsBefore(t)) * 0.025);
const gaugeRain = (t) => {
  if (quiet) return 0;
  const h = hrsBefore(t);
  if (h < 12 && h > 1) return Math.round((2 + 2.5 * Math.sin((12 - h) / 3)) * 10) / 10;
  if (h > 50 && h < 53) return 1.5;
  return 0;
};

function omForecast() {
  const start = Date.UTC(2026, 10, 21);
  const day0 = Math.floor(now / 864e5) * 864e5;
  const base = Math.floor(now / 864e5) * 864e5 - 9 * 864e5;
  const times = [];
  for (let t = base; t < base + 15 * 864e5; t += H) times.push(new Date(t).toISOString().slice(0, 16));
  const mk = (scale) => ({
    latitude: 56.19, longitude: -4.56, generationtime_ms: 1, utc_offset_seconds: 0, timezone: 'GMT',
    hourly_units: { time: 'iso8601', precipitation: 'mm', snowfall: 'cm', temperature_2m: '°C' },
    hourly: {
      time: times,
      precipitation: times.map((s) => {
        const t = Date.parse(s + 'Z');
        const dh = (t - day0) / H; // hours since today 00:00
        if (quiet) return dh > 70 && dh < 80 ? 1.2 * scale : 0;
        if (dh > -60 && dh < -40) return 0.9 * scale;              // Fri/Sat showers
        if (dh > -130 && dh < -110) return 1.5 * scale;
        if (dh >= 2 && dh < 14) return 3.2 * scale;                 // today's rain
        if (dh >= 14 && dh < 20) return 0.6 * scale;
        if (dh >= 30 && dh < 44) return 2.1 * scale;                // Tuesday
        if (dh >= 100 && dh < 106) return 0.8 * scale;
        return 0;
      }),
      snowfall: times.map(() => 0),
      temperature_2m: times.map((s) => 6 + 3 * Math.sin(Date.parse(s + 'Z') / 13.7e6)),
    },
  });
  return JSON.stringify([mk(1.1), mk(0.95), mk(1.0)]);
}

function marine() {
  const base = Math.floor(now / H) * H - 14 * 24 * H;
  const time = [], v = [];
  for (let t = base; t < base + 18 * 24 * H; t += H) {
    const th = t / H;
    time.push(new Date(t).toISOString().slice(0, 16));
    v.push(Math.round((1.6 * Math.cos((2 * Math.PI * th) / 12.42) + 0.5 * Math.cos((2 * Math.PI * th) / 12)) * 100) / 100);
  }
  return JSON.stringify({ latitude: 56.04, longitude: -3.2, hourly: { time, sea_level_height_msl: v } });
}

const dayMax = (from, peakEvery, base) => {
  const data = [];
  for (let t = from; t < now - 864e5; t += 864e5) {
    const r = rnd();
    data.push([new Date(t).toISOString(), Math.round((base + r * r * r * peakEvery) * 1000) / 1000]);
  }
  return JSON.stringify([{ data }]);
};

const FLOODLINE = quiet
  ? '<html><body><h1>Aberfoyle</h1><p>There is currently no flood warning or alert in force for Aberfoyle.</p></body></html>'
  : `<html><body><a>Back to live flooding information</a><h1>Aberfoyle</h1><p>Last updated: 30th November 2026 at 09:41</p>
<h2>Flooding is expected &ndash; Immediate action is required</h2><p>Warning Update. Flooding is expected in Aberfoyle . Act now.</p>
<p>River levels are continuing to respond to rainfall. Levels are expected to continue to rise until the early afternoon. Flooding may affect properties and the Main Street in Aberfoyle. Access on the B829 Lochard Road is impassable.</p>
<p>Remain vigilant and remember, it is your responsibility to take actions which help protect yourself and your property.</p><p>SEPA is monitoring the situation.</p></body></html>`;
const RSS = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Met Office warnings for Central, Tayside &amp; Fife</title>
${quiet ? '' : `<item><title>Yellow warning of rain affecting Central, Tayside &amp; Fife</title>
<link>https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings#?date=2026-11-30&amp;id=e23db4e3&amp;referrer=rss</link>
<description>Yellow warning of rain affecting Central, Tayside &amp; Fife: Angus, Clackmannanshire, Falkirk, Perth and Kinross, Stirling valid from 0300 Mon 30 Nov to 2000 Tue 01 Dec</description></item>`}
</channel></rss>`;

const get = async (url) => {
  const u = new URL(url);
  const ts = u.searchParams.get('ts_id');
  const from = Date.parse(u.searchParams.get('from') + 'Z'), to = Date.parse(u.searchParams.get('to') + 'Z');
  if (ts === '61246010') return kiwisResp(renagour, 15 * 60e3, from, to);
  if (ts === '61262010') return kiwisResp(lochArd, 15 * 60e3, from, to);
  if (ts === '61214010') return kiwisResp((t) => renagour(t) * 0.8, 15 * 60e3, from, to);
  if (ts === '56545010') return kiwisResp(gaugeRain, H, from, to);
  if (ts === '59973010') return kiwisResp((t) => 1.4 + 0.3 * Math.max(0, 8 - hrsBefore(t)) / 8, 15 * 60e3, from, to);
  if (ts === '61250010') return dayMax(Date.UTC(2015, 0, 1), 2.3, 0.6);
  if (ts === '59977010') return dayMax(now - 3650 * 864e5, 4, 0.5);
  if (u.host === 'api.open-meteo.com') return omForecast();
  if (u.host === 'marine-api.open-meteo.com') return marine();
  if (u.host === 'floodline.sepa.org.uk') return FLOODLINE;
  if (u.host === 'www.metoffice.gov.uk') return RSS;
  throw new Error('unmocked ' + url);
};

const data = await build({ get, now });
await fs.writeFile(new URL('../docs/data.json', import.meta.url), JSON.stringify(data));
console.log(JSON.stringify({
  headline: data.headline, warning: data.warning, metOffice: data.metOffice, errors: data.errors,
  windows: data.outlook.windows, days: data.outlook.days.map((d) => [d.date, d.partial || false, d.rain, d.pWarn, d.level]),
  wetness: data.outlook.wetness, renLatest: data.river.renagour.latest, since: data.river.renagour.highestSince,
  tides: data.stirling?.events.slice(0, 4), craig: data.stirling?.craigforth.latest, pct: data.stirling?.craigforth.percentile,
  sizeKB: Math.round(JSON.stringify(data).length / 1024),
}, null, 1));
