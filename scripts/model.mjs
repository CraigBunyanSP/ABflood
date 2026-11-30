// Pure logic for the Aberfoyle river outlook. No network access in here,
// so it can be tested offline and run in Node or a browser.

// ---------------------------------------------------------------------------
// Flood outlook model
//
// Logistic regression fitted on Mar 2022 to Nov 2026:
//   outcome  = SEPA Renagour Bridge (Duchray Water at Aberfoyle) daily max
//              level reaching the threshold
//   features = catchment rainfall from Open-Meteo's UK Met Office model
//              (mean of three points over the upper Forth catchment):
//              r0  rain in the 24 h window itself (mm)
//              r1  rain in the 24 h before it (mm)
//              a7  rain in the 7 days before that (mm), a measure of how wet
//                  the ground is
//   z = w0 + w1*(r0/20) + w2*(r1/20) + w3*(a7/50);  p = 1 / (1 + e^-z)
//
// Reliability on the training data (share of days that reached 2.5 m):
//   p < 5%: 0 of 1660   5-20%: 7%   20-50%: 36%   over 50%: 88%
// ---------------------------------------------------------------------------
export const MODEL = {
  warning: { level: 2.5, w: [-8.951, 2.76, 1.436, 0.641] },
  high: { level: 2.0, w: [-7.964, 3.498, 1.631, 0.424] },
  points: [
    { lat: 56.19, lon: -4.56, name: 'Duchray Water headwaters' },
    { lat: 56.17, lon: -4.47, name: 'Loch Ard Forest' },
    { lat: 56.21, lon: -4.5, name: 'Loch Chon / Loch Ard' },
  ],
  trainedOn: 'March 2022 to November 2026',
};

export function logistic(w, r0, r1, a7) {
  const z = w[0] + w[1] * (r0 / 20) + w[2] * (r1 / 20) + w[3] * (a7 / 50);
  return 1 / (1 + Math.exp(-z));
}

const sum = (arr, a, b) => {
  let s = 0;
  for (let i = Math.max(0, a); i < Math.min(arr.length, b); i++) s += arr[i] || 0;
  return s;
};

// rain: hourly catchment rainfall (mm), rain[i] covers hour times[i]
// start: index of the first hour of a 24 h window
export function windowOutlook(rain, start) {
  const r0 = sum(rain, start, start + 24);
  const r1 = sum(rain, start - 24, start);
  const a7 = sum(rain, start - 192, start - 24);
  const pWarn = logistic(MODEL.warning.w, r0, r1, a7);
  const pHigh = logistic(MODEL.high.w, r0, r1, a7);
  return { rain: round(r0, 1), rainBefore: round(r1, 1), wetness: round(a7, 0), pWarn: round(pWarn, 3), pHigh: round(pHigh, 3), level: riskLevel(pWarn, pHigh) };
}

// 0 = no flooding expected, 1 = river high / flooding possible,
// 2 = real chance of flooding, 3 = flooding likely
export function riskLevel(pWarn, pHigh) {
  if (pWarn >= 0.5) return 3;
  if (pWarn >= 0.2) return 2;
  if (pWarn >= 0.05 || pHigh >= 0.2) return 1;
  return 0;
}

export const RISK_TEXT = [
  { key: 'low', label: 'No flooding expected' },
  { key: 'possible', label: 'River high, flooding possible' },
  { key: 'chance', label: 'Real chance of flooding' },
  { key: 'likely', label: 'Flooding likely' },
];

// Wetness band from the 7-day antecedent rainfall, for plain-English text
export function wetnessText(a7) {
  if (a7 >= 100) return 'Ground saturated';
  if (a7 >= 50) return 'Ground wet';
  if (a7 >= 20) return 'Ground damp';
  return 'Ground fairly dry';
}

// Very simple degree-day snow model, used only to raise a flag.
// snowfall in cm (Open-Meteo convention: cm = mm water * 0.7), temp in C.
export function snowFlag(snowfallCm, temp, nowIdx) {
  let pack = 0;
  for (let i = 0; i < nowIdx; i++) {
    pack += (snowfallCm[i] || 0) / 0.7;
    const t = temp[i];
    if (t > 0) pack = Math.max(0, pack - 0.15 * t);
  }
  let melt = 0;
  let p = pack;
  for (let i = nowIdx; i < Math.min(temp.length, nowIdx + 48); i++) {
    p += (snowfallCm[i] || 0) / 0.7;
    const t = temp[i];
    if (t > 0) {
      const m = Math.min(p, 0.15 * t);
      melt += m;
      p -= m;
    }
  }
  return { snowpackMm: round(pack, 0), melt48Mm: round(melt, 0), flag: pack >= 10 && melt >= 10 };
}

// ---------------------------------------------------------------------------
// Tides: Open-Meteo marine model sea level (hourly, includes tides) for the
// Firth of Forth at Leith. High/low waters are found with a parabola through
// each hourly turning point. Tide size compares each high water with the
// biggest and smallest high waters in the fetched window (covers a full
// spring/neap cycle).
// ---------------------------------------------------------------------------
export function tideEvents(times, values) {
  const ev = [];
  for (let i = 1; i < values.length - 1; i++) {
    const a = values[i - 1], b = values[i], c = values[i + 1];
    if (a == null || b == null || c == null) continue;
    const isHW = b > a && b >= c, isLW = b < a && b <= c;
    if (!isHW && !isLW) continue;
    const den = a - 2 * b + c;
    const off = den === 0 ? 0 : (0.5 * (a - c)) / den; // hours, -0.5..0.5
    const h = b - 0.25 * (a - c) * off;
    ev.push({ t: Math.round(times[i] + off * 3600e3), type: isHW ? 'HW' : 'LW', h: round(h, 2) });
  }
  const hws = ev.filter((e) => e.type === 'HW').map((e) => e.h);
  const lo = Math.min(...hws), hi = Math.max(...hws);
  for (const e of ev) if (e.type === 'HW') e.size = hi > lo ? round((e.h - lo) / (hi - lo), 2) : 0.5;
  return ev;
}

export function round(v, dp) {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}
