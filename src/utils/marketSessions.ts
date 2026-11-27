/**
 * Pure Global Market Sessions & Zero-Dependency Dotted World Matrix Engine.
 * Evaluates all 13 institutional global trading hubs in real-time using IANA timezones,
 * computes live solar daylight longitude, and generates the equirectangular landmass dot matrix.
 */

export type MarketHubStatus = 'OPEN' | 'CLOSED' | 'ALWAYS_OPEN';

export interface MarketHubDefinition {
  id: string;
  name: string;
  timeZone: string;
  lat: number | null;
  lon: number | null;
  region: 'AMERICAS' | 'EMEA' | 'APAC' | 'COMMODITIES' | 'CRYPTO';
  scheduleKind: 'WEEKDAY_HOURS' | 'COMEX_FUTURES' | 'ALWAYS_OPEN';
  openMin?: number; // minutes from midnight local
  closeMin?: number; // minutes from midnight local
  sessionLabel: string;
}

export interface EvaluatedMarketHub extends MarketHubDefinition {
  status: MarketHubStatus;
  localTime: string; // HH:MM
  timeUntilChange: string;
}

export interface WorldLandDot {
  col: number;
  row: number;
  lon: number;
  lat: number;
  /** Normalized SVG coordinates in [0..1000] x [0..440] */
  x: number;
  y: number;
}

export const WORLD_MAP_VIEWBOX_W = 1000;
export const WORLD_MAP_VIEWBOX_H = 440;

export const GLOBAL_MARKET_HUBS: readonly MarketHubDefinition[] = [
  {
    id: 'mumbai-nse',
    name: 'Mumbai NSE',
    timeZone: 'Asia/Kolkata',
    lat: 19.07,
    lon: 72.88,
    region: 'APAC',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 9 * 60 + 15,
    closeMin: 15 * 60 + 30,
    sessionLabel: 'Mon–Fri 09:15–15:30 IST',
  },
  {
    id: 'new-york-nyse',
    name: 'New York NYSE',
    timeZone: 'America/New_York',
    lat: 40.71,
    lon: -74.01,
    region: 'AMERICAS',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 9 * 60 + 30,
    closeMin: 16 * 60,
    sessionLabel: 'Mon–Fri 09:30–16:00 ET',
  },
  {
    id: 'london-lse',
    name: 'London LSE',
    timeZone: 'Europe/London',
    lat: 51.51,
    lon: -0.13,
    region: 'EMEA',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 8 * 60,
    closeMin: 16 * 60 + 30,
    sessionLabel: 'Mon–Fri 08:00–16:30 UK',
  },
  {
    id: 'frankfurt',
    name: 'Frankfurt',
    timeZone: 'Europe/Berlin',
    lat: 50.11,
    lon: 8.68,
    region: 'EMEA',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 9 * 60,
    closeMin: 17 * 60 + 30,
    sessionLabel: 'Mon–Fri 09:00–17:30 CET',
  },
  {
    id: 'tokyo',
    name: 'Tokyo',
    timeZone: 'Asia/Tokyo',
    lat: 35.68,
    lon: 139.77,
    region: 'APAC',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 9 * 60,
    closeMin: 15 * 60 + 30,
    sessionLabel: 'Mon–Fri 09:00–15:30 JST',
  },
  {
    id: 'hong-kong',
    name: 'Hong Kong',
    timeZone: 'Asia/Hong_Kong',
    lat: 22.28,
    lon: 114.16,
    region: 'APAC',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 9 * 60 + 30,
    closeMin: 16 * 60,
    sessionLabel: 'Mon–Fri 09:30–16:00 HKT',
  },
  {
    id: 'shanghai',
    name: 'Shanghai',
    timeZone: 'Asia/Shanghai',
    lat: 31.23,
    lon: 121.47,
    region: 'APAC',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 9 * 60 + 30,
    closeMin: 15 * 60,
    sessionLabel: 'Mon–Fri 09:30–15:00 CST',
  },
  {
    id: 'sydney',
    name: 'Sydney',
    timeZone: 'Australia/Sydney',
    lat: -33.87,
    lon: 151.21,
    region: 'APAC',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 10 * 60,
    closeMin: 16 * 60,
    sessionLabel: 'Mon–Fri 10:00–16:00 AEST',
  },
  {
    id: 'dubai',
    name: 'Dubai',
    timeZone: 'Asia/Dubai',
    lat: 25.2,
    lon: 55.27,
    region: 'EMEA',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 10 * 60,
    closeMin: 14 * 60 + 45,
    sessionLabel: 'Mon–Fri 10:00–14:45 GST',
  },
  {
    id: 'sao-paulo',
    name: 'São Paulo',
    timeZone: 'America/Sao_Paulo',
    lat: -23.55,
    lon: -46.63,
    region: 'AMERICAS',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 10 * 60,
    closeMin: 17 * 60,
    sessionLabel: 'Mon–Fri 10:00–17:00 BRT',
  },
  {
    id: 'toronto',
    name: 'Toronto',
    timeZone: 'America/Toronto',
    lat: 43.65,
    lon: -79.38,
    region: 'AMERICAS',
    scheduleKind: 'WEEKDAY_HOURS',
    openMin: 9 * 60 + 30,
    closeMin: 16 * 60,
    sessionLabel: 'Mon–Fri 09:30–16:00 ET',
  },
  {
    id: 'comex-gold',
    name: 'COMEX gold',
    timeZone: 'America/New_York',
    lat: 41.88,
    lon: -87.63,
    region: 'COMMODITIES',
    scheduleKind: 'COMEX_FUTURES',
    sessionLabel: 'Sun 18:00–Fri 17:00 ET (17–18h break)',
  },
  {
    id: 'crypto-always',
    name: 'Crypto · always open',
    timeZone: 'UTC',
    lat: null,
    lon: null,
    region: 'CRYPTO',
    scheduleKind: 'ALWAYS_OPEN',
    sessionLabel: '24/7/365 Continuous Spot & Perps',
  },
] as const;

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getTzParts(date: Date, timeZone: string): {
  weekday: number;
  hour: number;
  minute: number;
  localTime: string;
} {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    formatterCache.set(timeZone, fmt);
  }
  const parts = fmt.formatToParts(date);
  let wdStr = 'Mon';
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'weekday') wdStr = p.value;
    if (p.type === 'hour') hour = parseInt(p.value, 10) % 24;
    if (p.type === 'minute') minute = parseInt(p.value, 10);
  }
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return {
    weekday: WEEKDAY_INDEX[wdStr] ?? 1,
    hour,
    minute,
    localTime: `${hh}:${mm}`,
  };
}

function formatDurationMinutes(totalMinutes: number): string {
  const safe = Math.max(1, Math.round(totalMinutes));
  const days = Math.floor(safe / (24 * 60));
  const remAfterDays = safe % (24 * 60);
  const hours = Math.floor(remAfterDays / 60);
  const mins = remAfterDays % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  return `${mins}m`;
}

export function evaluateMarketHub(
  hub: MarketHubDefinition,
  now: Date = new Date()
): EvaluatedMarketHub {
  if (hub.scheduleKind === 'ALWAYS_OPEN') {
    const parts = getTzParts(now, 'UTC');
    return {
      ...hub,
      status: 'ALWAYS_OPEN',
      localTime: `${parts.localTime} UTC`,
      timeUntilChange: '24/7 live liquidity',
    };
  }

  const { weekday, hour, minute, localTime } = getTzParts(now, hub.timeZone);
  const nowMin = hour * 60 + minute;

  if (hub.scheduleKind === 'COMEX_FUTURES') {
    // COMEX Gold Globex: Sun 18:00 ET through Fri 17:00 ET, closed daily 17:00–18:00 ET
    const isSaturday = weekday === 6;
    const isSundayBeforeOpen = weekday === 0 && nowMin < 18 * 60;
    const isFridayAfterClose = weekday === 5 && nowMin >= 17 * 60;
    const isDailyBreak = weekday >= 1 && weekday <= 4 && nowMin >= 17 * 60 && nowMin < 18 * 60;

    if (isSaturday || isSundayBeforeOpen || isFridayAfterClose || isDailyBreak) {
      let minsUntilOpen: number;
      if (isDailyBreak) {
        minsUntilOpen = 18 * 60 - nowMin;
      } else if (isSundayBeforeOpen) {
        minsUntilOpen = 18 * 60 - nowMin;
      } else if (isSaturday) {
        minsUntilOpen = (24 * 60 - nowMin) + 18 * 60;
      } else {
        // Friday >= 17:00 -> Sunday 18:00
        minsUntilOpen = (24 * 60 - nowMin) + 24 * 60 + 18 * 60;
      }
      return {
        ...hub,
        status: 'CLOSED',
        localTime,
        timeUntilChange: `Opens in ${formatDurationMinutes(minsUntilOpen)}`,
      };
    }

    // Open: closes at 17:00 today (or tomorrow 17:00 if after 18:00)
    const minsUntilClose =
      nowMin < 17 * 60 ? 17 * 60 - nowMin : (24 * 60 - nowMin) + 17 * 60;
    return {
      ...hub,
      status: 'OPEN',
      localTime,
      timeUntilChange:
        weekday === 5
          ? `Weekend close in ${formatDurationMinutes(minsUntilClose)}`
          : `Daily break in ${formatDurationMinutes(minsUntilClose)}`,
    };
  }

  // Standard Mon–Fri cash exchange hours
  const openMin = hub.openMin ?? 9 * 60;
  const closeMin = hub.closeMin ?? 16 * 60;
  const isWeekday = weekday >= 1 && weekday <= 5;
  const isOpen = isWeekday && nowMin >= openMin && nowMin < closeMin;

  if (isOpen) {
    return {
      ...hub,
      status: 'OPEN',
      localTime,
      timeUntilChange: `Closes in ${formatDurationMinutes(closeMin - nowMin)}`,
    };
  }

  let minsUntilOpen: number;
  if (isWeekday && nowMin < openMin) {
    minsUntilOpen = openMin - nowMin;
  } else {
    // Next weekday open
    const daysToAdd = weekday === 5 ? 3 : weekday === 6 ? 2 : 1;
    minsUntilOpen = (24 * 60 - nowMin) + (daysToAdd - 1) * 24 * 60 + openMin;
  }

  return {
    ...hub,
    status: 'CLOSED',
    localTime,
    timeUntilChange: `Opens in ${formatDurationMinutes(minsUntilOpen)}`,
  };
}

export function evaluateAllMarketHubs(now: Date = new Date()): EvaluatedMarketHub[] {
  return GLOBAL_MARKET_HUBS.map((hub) => evaluateMarketHub(hub, now));
}

export function computeGlobalSessionBadge(hubs: EvaluatedMarketHub[]): {
  label: string;
  openCount: number;
  tone: 'emerald' | 'gold' | 'muted';
} {
  const isOpen = (id: string) => hubs.find((h) => h.id === id)?.status === 'OPEN';
  const openExchanges = hubs.filter((h) => h.status === 'OPEN').length;

  const nyOpen = isOpen('new-york-nyse') || isOpen('toronto');
  const londonOpen = isOpen('london-lse') || isOpen('frankfurt');
  const asiaOpen =
    isOpen('tokyo') || isOpen('hong-kong') || isOpen('shanghai') || isOpen('sydney') || isOpen('mumbai-nse');
  const comexOpen = isOpen('comex-gold');

  if (londonOpen && nyOpen) {
    return { label: 'LONDON–NY OVERLAP', openCount: openExchanges, tone: 'emerald' };
  }
  if (asiaOpen && londonOpen) {
    return { label: 'ASIA–EUROPE OVERLAP', openCount: openExchanges, tone: 'emerald' };
  }
  if (nyOpen) {
    return { label: 'AMERICAS SESSION LIVE', openCount: openExchanges, tone: 'emerald' };
  }
  if (londonOpen) {
    return { label: 'EUROPE SESSION LIVE', openCount: openExchanges, tone: 'emerald' };
  }
  if (asiaOpen) {
    return { label: 'ASIA SESSION LIVE', openCount: openExchanges, tone: 'emerald' };
  }
  if (comexOpen) {
    return { label: '24/7 CRYPTO & COMEX LIVE', openCount: openExchanges, tone: 'gold' };
  }
  return { label: '24/7 CRYPTO SESSION', openCount: openExchanges, tone: 'gold' };
}

/**
 * Computes current UTC subsolar longitude in [-180, 180].
 * At 12:00 UTC the sun is over 0° longitude; at 00:00 UTC it is over ±180°.
 */
export function computeSolarLongitude(date: Date = new Date()): number {
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  let lon = (12 - utcHours) * 15;
  while (lon > 180) lon -= 360;
  while (lon < -180) lon += 360;
  return Number(lon.toFixed(2));
}

/**
 * Computes normalized daylight intensity in [0, 1] for a given longitude relative to the live solar meridian.
 * Returns > 0 inside the ±90° sunlit hemisphere with smooth twilight falloff near the terminator.
 */
export function computeDaylightFactor(lon: number, sunLon: number): number {
  let diff = Math.abs(lon - sunLon);
  if (diff > 180) diff = 360 - diff;
  if (diff >= 96) return 0;
  if (diff <= 68) return 1;
  // Smooth twilight blend between 68° and 96°
  return Number(((96 - diff) / 28).toFixed(3));
}

/**
 * Projects geographic (lat, lon) into the SVG world matrix viewport [0..1000] x [0..440].
 * Uses trimmed latitude window [-56°, +78°] so inhabited continents fill the canvas cleanly without Antarctica bloat.
 */
export function projectGeoToSvg(lat: number, lon: number): { x: number; y: number } {
  const minLon = -170;
  const maxLon = 180;
  const minLat = -56;
  const maxLat = 78;

  const padX = 24;
  const padY = 18;
  const x = padX + ((lon - minLon) / (maxLon - minLon)) * (WORLD_MAP_VIEWBOX_W - padX * 2);
  const y = padY + ((maxLat - lat) / (maxLat - minLat)) * (WORLD_MAP_VIEWBOX_H - padY * 2);
  return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
}

// Compact simplified continental polygons [lon, lat] for crisp zero-dependency dotted landmass rasterization
const CONTINENT_POLYGONS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // North America
  [
    [-168, 65], [-162, 70], [-140, 70], [-125, 70], [-110, 68], [-95, 68], [-80, 64],
    [-64, 59], [-55, 52], [-66, 44], [-71, 41], [-76, 35], [-81, 25], [-83, 29],
    [-90, 29], [-97, 26], [-97, 19], [-88, 21], [-83, 10], [-78, 8], [-85, 11],
    [-93, 15], [-105, 19], [-110, 24], [-117, 32], [-124, 41], [-125, 49], [-136, 58],
    [-150, 60], [-162, 58],
  ],
  // Greenland
  [
    [-54, 60], [-42, 60], [-22, 70], [-18, 80], [-42, 82], [-64, 76], [-56, 68],
  ],
  // South America
  [
    [-79, 9], [-72, 12], [-62, 10], [-50, 1], [-35, -6], [-38, -14], [-41, -22],
    [-48, -26], [-53, -34], [-62, -40], [-67, -54], [-74, -52], [-73, -38],
    [-71, -18], [-81, -5], [-79, 2],
  ],
  // UK & Ireland
  [
    [-10, 52], [-6, 50], [2, 51], [-1, 58], [-6, 58], [-10, 55],
  ],
  // Europe (Western, Central, Southern, Scandinavia)
  [
    [-9, 37], [-9, 43], [-2, 44], [-4, 48], [2, 51], [8, 54], [10, 58], [5, 61],
    [14, 68], [28, 71], [32, 68], [28, 60], [22, 59], [20, 54], [28, 52], [40, 50],
    [38, 45], [29, 41], [24, 37], [16, 38], [13, 44], [6, 43], [0, 39], [-5, 36],
  ],
  // Africa
  [
    [-17, 15], [-13, 28], [-6, 36], [10, 37], [15, 32], [25, 32], [33, 31],
    [43, 12], [51, 11], [41, -2], [40, -15], [35, -24], [28, -33], [18, -34],
    [14, -22], [12, -6], [9, 4], [-5, 5], [-16, 11],
  ],
  // Madagascar
  [
    [44, -25], [47, -25], [50, -13], [48, -13], [44, -20],
  ],
  // Asia + Middle East + India + Siberia + China + SE Asia
  [
    [27, 41], [36, 36], [35, 30], [44, 13], [59, 22], [56, 26], [50, 30],
    [62, 25], [68, 23], [73, 18], [77, 8], [81, 14], [88, 22], [94, 18],
    [98, 13], [102, 4], [104, 1], [109, 12], [108, 21], [116, 22], [122, 30],
    [120, 38], [126, 35], [129, 39], [135, 44], [141, 52], [158, 55], [172, 63],
    [176, 68], [140, 73], [105, 76], [72, 72], [58, 69], [40, 66], [32, 60],
    [38, 50],
  ],
  // Japan
  [
    [130, 31], [136, 34], [141, 36], [145, 44], [141, 44], [139, 38], [131, 34],
  ],
  // Indonesia / Sumatra / Java / Borneo
  [
    [96, 5], [106, -6], [118, -8], [119, -2], [116, 5], [109, 2], [101, 0],
  ],
  // Australia
  [
    [114, -22], [122, -17], [131, -12], [136, -12], [142, -11], [149, -20],
    [153, -28], [150, -37], [141, -38], [136, -34], [124, -34], [115, -34], [113, -26],
  ],
  // New Zealand
  [
    [167, -46], [173, -43], [178, -37], [174, -35], [170, -42],
  ],
];

function pointInPolygon(x: number, y: number, poly: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function generateWorldLandDots(): WorldLandDot[] {
  const dots: WorldLandDot[] = [];
  const cols = 88;
  const rows = 36;
  const minLon = -170;
  const maxLon = 180;
  const minLat = -56;
  const maxLat = 78;

  for (let row = 0; row < rows; row++) {
    const lat = maxLat - ((row + 0.5) / rows) * (maxLat - minLat);
    for (let col = 0; col < cols; col++) {
      const lon = minLon + ((col + 0.5) / cols) * (maxLon - minLon);
      let isLand = false;
      for (const poly of CONTINENT_POLYGONS) {
        if (pointInPolygon(lon, lat, poly)) {
          isLand = true;
          break;
        }
      }
      if (isLand) {
        const { x, y } = projectGeoToSvg(lat, lon);
        dots.push({ col, row, lon, lat, x, y });
      }
    }
  }
  return dots;
}

export const WORLD_LAND_DOTS: readonly WorldLandDot[] = generateWorldLandDots();
