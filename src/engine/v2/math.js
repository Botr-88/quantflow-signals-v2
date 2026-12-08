/** Small, dependency-free numerical helpers shared by the engine. */

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const isNum = (value) => typeof value === 'number' && Number.isFinite(value);

export const sum = (values) => values.reduce((acc, value) => acc + (isNum(value) ? value : 0), 0);

export function mean(values) {
  let total = 0;
  let count = 0;
  for (const value of values) {
    if (isNum(value)) {
      total += value;
      count += 1;
    }
  }
  return count ? total / count : null;
}

export function stdev(values, sample = true) {
  const nums = values.filter(isNum);
  if (nums.length < 2) return null;
  const avg = mean(nums);
  const variance = nums.reduce((acc, value) => acc + (value - avg) ** 2, 0) / (nums.length - (sample ? 1 : 0));
  return Math.sqrt(variance);
}

export function quantile(values, q) {
  const nums = values.filter(isNum).slice().sort((a, b) => a - b);
  if (!nums.length) return null;
  const pos = clamp(q, 0, 1) * (nums.length - 1);
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return nums[lower];
  return nums[lower] + (nums[upper] - nums[lower]) * (pos - lower);
}

/** Fraction of historical values at or below `value` (0..1). */
export function percentileRank(values, value) {
  const nums = values.filter(isNum);
  if (!nums.length || !isNum(value)) return null;
  let count = 0;
  for (const item of nums) if (item <= value) count += 1;
  return count / nums.length;
}

export function roundTo(value, decimals = 2) {
  if (!isNum(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Ordinary least squares over y = a + b*x. */
export function linreg(values) {
  const points = values
    .map((value, index) => ({ x: index, y: value }))
    .filter((point) => isNum(point.y));
  if (points.length < 2) return { slope: null, intercept: null, r2: null };
  const n = points.length;
  const meanX = points.reduce((acc, p) => acc + p.x, 0) / n;
  const meanY = points.reduce((acc, p) => acc + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const point of points) {
    const dx = point.x - meanX;
    const dy = point.y - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (sxx === 0) return { slope: 0, intercept: meanY, r2: 0 };
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const r2 = syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept, r2 };
}

export function correlation(a, b) {
  const length = Math.min(a.length, b.length);
  const pairs = [];
  for (let i = 0; i < length; i += 1) {
    if (isNum(a[i]) && isNum(b[i])) pairs.push([a[i], b[i]]);
  }
  if (pairs.length < 2) return null;
  const meanA = mean(pairs.map((p) => p[0]));
  const meanB = mean(pairs.map((p) => p[1]));
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (const [x, y] of pairs) {
    cov += (x - meanA) * (y - meanB);
    varA += (x - meanA) ** 2;
    varB += (y - meanB) ** 2;
  }
  if (varA === 0 || varB === 0) return 0;
  return cov / Math.sqrt(varA * varB);
}

/** Kaufman efficiency ratio: net move divided by total path length. */
export function efficiencyRatio(values, period) {
  if (values.length <= period) return null;
  const end = values[values.length - 1];
  const start = values[values.length - 1 - period];
  if (!isNum(end) || !isNum(start)) return null;
  let path = 0;
  for (let i = values.length - period; i < values.length; i += 1) {
    const prev = values[i - 1];
    const curr = values[i];
    if (isNum(prev) && isNum(curr)) path += Math.abs(curr - prev);
  }
  if (path === 0) return 0;
  return Math.abs(end - start) / path;
}

/** Mulberry32 — deterministic PRNG so Monte Carlo results are reproducible. */
export function seededRandom(seed = 42) {
  let state = seed >>> 0;
  return function next() {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a hash used for stable signal ids. */
export function hashString(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function safeDiv(numerator, denominator, fallback = null) {
  if (!isNum(numerator) || !isNum(denominator) || denominator === 0) return fallback;
  return numerator / denominator;
}

/** Map a value from one range to 0..100, clamped. */
export function scale(value, min, max) {
  if (!isNum(value)) return 50;
  if (max === min) return 50;
  return clamp(((value - min) / (max - min)) * 100, 0, 100);
}

/** Piecewise linear score: value <= low => 0, >= high => 100. */
export function bandScore(value, low, high) {
  return scale(value, low, high);
}

/** Score peaking at `ideal` and falling off over `tolerance`. */
export function idealScore(value, ideal, tolerance) {
  if (!isNum(value)) return 50;
  const distance = Math.abs(value - ideal);
  return clamp(100 - (distance / tolerance) * 100, 0, 100);
}
