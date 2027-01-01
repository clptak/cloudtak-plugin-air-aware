/**
 * Flight Risk Assessment Tool (FRAT): a points score in the PAVE layout
 * (Pilot, Aircraft, enVironment, External pressures), as in the FAA's sample FRATs.
 * Environment items are scored from the plan and the weather check; the pilot answers the rest.
 * Only type imports, so it runs outside CloudTAK too.
 */
import type { PlanResult } from './store.ts';
import type { WxCheck, WxLimits, WxValues } from './wx.ts';

export type FratGroup = 'pilot' | 'aircraft' | 'environment' | 'external';
export type FratLevel = 'low' | 'medium' | 'high';

export const FRAT_GROUPS: Record<FratGroup, string> = {
    pilot: 'Pilot',
    aircraft: 'Aircraft',
    environment: 'Environment',
    external: 'External Pressures'
};

export const FRAT_LEVEL_TEXT: Record<FratLevel, string> = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH' };

export interface FratQuestion {
    key: string;
    group: FratGroup;
    label: string;
    points: number;
}

/** Answered by the pilot: checked means the risk is present. */
export const FRAT_QUESTIONS: FratQuestion[] = [
    { key: 'rest', group: 'pilot', label: 'Less than 8 hours of sleep, or more than 12 hours on duty', points: 3 },
    { key: 'imsafe', group: 'pilot', label: 'Illness, medication, stress, alcohol, fatigue or not eating (IMSAFE)', points: 5 },
    { key: 'currency', group: 'pilot', label: 'Fewer than 3 flights on this aircraft in the last 90 days', points: 3 },
    { key: 'mission', group: 'pilot', label: 'First time flying this kind of mission', points: 2 },
    { key: 'vo', group: 'pilot', label: 'No visual observer', points: 2 },

    { key: 'maint', group: 'aircraft', label: 'Repair, crash or hard landing since the last flight', points: 3 },
    { key: 'firmware', group: 'aircraft', label: 'Firmware or app updated since the last flight', points: 2 },
    { key: 'battery', group: 'aircraft', label: 'Batteries not fully charged, cold, swollen or past their cycle limit', points: 3 },
    { key: 'sensors', group: 'aircraft', label: 'Compass, IMU or GPS warnings, or weak satellite count', points: 3 },
    { key: 'payload', group: 'aircraft', label: 'Payload or configuration not flown before', points: 2 },

    { key: 'people', group: 'environment', label: 'Flight over people or moving vehicles', points: 3 },
    { key: 'vlos', group: 'environment', label: 'Visual line of sight may be lost (terrain, trees, smoke, distance)', points: 3 },
    { key: 'rf', group: 'environment', label: 'Radio interference likely (power lines, towers, metal structures, urban area)', points: 2 },
    { key: 'site', group: 'environment', label: 'Unfamiliar site, or no ground survey of launch and recovery', points: 1 },
    { key: 'traffic', group: 'environment', label: 'Manned aircraft or other UAS working in the area', points: 3 },

    { key: 'pressure', group: 'external', label: 'Time pressure or urgent tasking', points: 2 },
    { key: 'crew', group: 'external', label: 'New crew, or crew not briefed on the mission and emergency procedures', points: 2 },
    { key: 'comms', group: 'external', label: 'No reliable communication with the incident or ground lead', points: 2 },
    { key: 'unplanned', group: 'external', label: 'Mission changed after the plan was made', points: 2 }
];

/** Scored from the plan and weather; the pilot cannot untick these. */
export const FRAT_AUTO_POINTS = {
    wxFail: 5,
    wxWarn: 2,
    windNear: 2,
    night: 3,
    twilight: 1,
    tfr: 5,
    nsufr: 5,
    gridZero: 3,
    grid: 2,
    noAuth: 1,
    sua: 2,
    notam: 1,
    obstacles: 3,
    noTerrain: 1,
    range: 3,
    battery: 3,
    shortStation: 2,
    transit: 2,
    land: 2
} as const;

/** Share of the wind or gust limit at which a within-limits wind still scores. */
export const WIND_NEAR = 0.75;
/** Time on station below this is scored, minutes. */
export const SHORT_STATION_MIN = 5;

export interface FratThresholds {
    /** A score at or above this is medium risk. */
    mediumAt: number;
    /** A score at or above this is high risk. */
    highAt: number;
}

export const DEFAULT_FRAT: FratThresholds = { mediumAt: 10, highAt: 20 };

export interface FratAnswers {
    /** Keys of FRAT_QUESTIONS the pilot marked as present. */
    checked: string[];
    /** The pilot went through every question. */
    reviewed: boolean;
}

export interface FratItem {
    key: string;
    group: FratGroup;
    label: string;
    points: number;
    auto: boolean;
}

export interface FratResult {
    score: number;
    level: FratLevel;
    items: FratItem[];
    reviewed: boolean;
    thresholds: FratThresholds;
}

export interface FratInput {
    result?: PlanResult;
    checks: WxCheck[];
    values: WxValues;
    limits: WxLimits;
    /** Land management warnings at Home. */
    landWarnings?: string[];
    /** Sun elevation at Home, degrees; undefined when unknown. */
    sunDeg?: number;
    authNumber?: string;
    /** Operating range, ft. */
    radiusFt?: number;
    answers: FratAnswers;
    thresholds: FratThresholds;
    speed?(mph: number): string;
}

export function fratLevel(score: number, t: FratThresholds): FratLevel {
    if (score >= t.highAt) return 'high';
    return score >= t.mediumAt ? 'medium' : 'low';
}

export function scoreFrat(input: FratInput): FratResult {
    const P = FRAT_AUTO_POINTS;
    const items: FratItem[] = [];
    const auto = (key: string, label: string, points: number): void => {
        items.push({ key, group: 'environment', label, points, auto: true });
    };
    const speed = input.speed ?? ((mph: number) => `${Math.round(mph)} mph`);

    // ---- weather: every check not within limits, and wind close to its limit ----
    for (const c of input.checks) {
        if (c.level === 'ok') continue;
        auto(`wx-${c.key}`, `${c.level === 'fail' ? 'Out of limits' : 'Caution'}: ${c.label} ${c.value}${c.note ? ` (${c.note})` : ''}`,
            c.level === 'fail' ? P.wxFail : P.wxWarn);
    }
    const near = (key: 'wind' | 'gust', label: string, v: number | undefined, max: number | null): void => {
        if (v === undefined || max === null || !(max > 0)) return;
        if (input.checks.find((c) => c.key === key)?.level !== 'ok') return;
        if (v >= max * WIND_NEAR) auto(`near-${key}`, `${label} ${speed(v)} is near the ${speed(max)} limit`, P.windNear);
    };
    near('wind', 'Wind', input.values.windMph, input.limits.maxWindMph);
    near('gust', 'Gusts', input.values.gustMph, input.limits.maxGustMph);

    // ---- light ----
    if (input.sunDeg !== undefined) {
        if (input.sunDeg < -6) auto('night', 'Night (after civil twilight): anti-collision lighting and night training required', P.night);
        else if (input.sunDeg < 0) auto('twilight', 'Civil twilight: anti-collision lighting required', P.twilight);
    }

    // ---- the plan ----
    const r = input.result;
    if (r) {
        if (r.tfrs.length) auto('tfr', `TFR over the flight area: ${r.tfrs.join('; ')}`, P.tfr);
        if (r.nsufr.length) auto('nsufr', `UAS No-Fly area: ${r.nsufr.join('; ')}`, P.nsufr);
        const grids = r.uasCells.map((c) => c.ceilingFt);
        if (grids.length) {
            const zero = grids.some((g) => g <= 0);
            auto('grid', zero ? 'Controlled airspace with a 0 ft UAS grid: needs a waiver or further coordination'
                : 'Controlled airspace (UAS Facility Map grid): LAANC or waiver needed', zero ? P.gridZero : P.grid);
            if (!input.authNumber?.trim()) auto('noauth', 'No LAANC or waiver number entered', P.noAuth);
        }
        if (r.sua.length) auto('sua', `Special use airspace: ${r.sua.length} area(s)`, P.sua);
        if (r.notams.length) auto('notam', `NOTAMs over the flight area: ${r.notams.length}`, P.notam);
        if (r.obstaclesAbove) auto('obstacles', `${r.obstaclesAbove} obstacle(s) reach the planned altitude`, P.obstacles);
        if (r.terrain === 'none') auto('terrain', 'No terrain data: obstacle tops not known relative to Home', P.noTerrain);
        if (r.polygon && r.polygon.nearestFt > 0) auto('transit', 'Transit from Home to the polygon was not checked', P.transit);
        if (r.onStationMin !== undefined) {
            if (r.onStationMin <= 0) auto('battery', 'The round trip uses all the usable battery', P.battery);
            else if (r.onStationMin < SHORT_STATION_MIN) auto('station', `Only ${r.onStationMin.toFixed(1)} min on station`, P.shortStation);
        }
    }
    if (input.landWarnings?.length) auto('land', 'Land management agency must be notified or consulted', P.land);
    if (r && input.radiusFt !== undefined && r.maxReachFt > input.radiusFt) {
        auto('range', 'The flight area reaches past the operating range', P.range);
    }

    // ---- the pilot's answers ----
    const checked = new Set(input.answers.checked);
    for (const q of FRAT_QUESTIONS) {
        if (checked.has(q.key)) items.push({ key: q.key, group: q.group, label: q.label, points: q.points, auto: false });
    }

    const score = items.reduce((sum, i) => sum + i.points, 0);
    // An emptied settings box must not make every plan high risk.
    const pick = (v: unknown, d: number): number => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d;
    const mediumAt = pick(input.thresholds.mediumAt, DEFAULT_FRAT.mediumAt);
    const thresholds = { mediumAt, highAt: Math.max(mediumAt + 1, pick(input.thresholds.highAt, DEFAULT_FRAT.highAt)) };
    return { score, level: fratLevel(score, thresholds), items, reviewed: input.answers.reviewed, thresholds };
}

/** The FRAT as the plan status sees it: high is out of limits, medium or not reviewed is a caution. */
export function fratStatus(f: FratResult): 'ok' | 'warn' | 'fail' {
    if (f.level === 'high') return 'fail';
    return f.level === 'medium' || !f.reviewed ? 'warn' : 'ok';
}

/** Lines for the pre-flight report. */
export function fratReport(f: FratResult): string[] {
    const t = f.thresholds;
    const out = [
        `Score: ${f.score} ${FRAT_LEVEL_TEXT[f.level]} (medium from ${t.mediumAt}, high from ${t.highAt})`,
        `Pilot, aircraft and external questions: ${f.reviewed ? 'reviewed' : 'NOT reviewed'}`
    ];
    for (const g of Object.keys(FRAT_GROUPS) as FratGroup[]) {
        const items = f.items.filter((i) => i.group === g);
        if (!items.length) continue;
        out.push(`${FRAT_GROUPS[g]}:`, ...items.map((i) => `  +${i.points} ${i.label}${i.auto ? ' [auto]' : ''}`));
    }
    if (!f.items.length) out.push('No risk items.');
    return out;
}

/**
 * Sun elevation above the horizon, degrees (NOAA low-precision formula, good to about 1°).
 * Used for night and civil twilight, where 14 CFR 107.29 sets the lighting rules.
 */
export function sunElevation(at: Date, lat: number, lon: number): number {
    const rad = Math.PI / 180;
    const jd = at.getTime() / 86_400_000 + 2_440_587.5;
    const n = jd - 2_451_545.0;
    const L = (280.46 + 0.9856474 * n) % 360;
    const g = ((357.528 + 0.9856003 * n) % 360) * rad;
    const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
    const eps = (23.439 - 0.0000004 * n) * rad;
    const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
    const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
    const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
    const ha = ((gmst * 15 + lon) * rad) - ra;
    const el = Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha));
    return el / rad;
}
