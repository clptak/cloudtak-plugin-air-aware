/**
 * The pre-flight record: a plain-text report for a mission log and the plan's map objects.
 * Only type imports, so it runs outside CloudTAK too.
 */
import type { PlanGridSquare, PlanResult, Settings } from './store.ts';
import type { PlanGeometry } from './planner.ts';
import type { Level, WxCheck, WxFormat } from './wx.ts';
import { FRAT_LEVEL_TEXT, fratReport, fratStatus, type FratResult } from './frat.ts';

type LL = [number, number];

export const STATUS_TEXT: Record<Level, string> = { ok: 'WITHIN LIMITS', warn: 'CAUTION', fail: 'OUT OF LIMITS' };

export interface ReportFormat extends WxFormat {
    dist(ft: number): string;
    rel(ft: number | undefined): string;
}

export interface ReportInput {
    at: Date;
    home: { lon: number; lat: number };
    /** Absent for a polygon area. */
    target?: { lon: number; lat: number };
    result: PlanResult;
    settings: Settings;
    weather: {
        checks: WxCheck[];
        edited: boolean;
        station?: string;
        stationMi?: number;
        ageMin?: number;
        raw?: string;
        error?: string;
    };
    /** LAANC or waiver authorization number the pilot entered. */
    authNumber?: string;
    /** The pilot's acknowledgement or remark. */
    note?: string;
    /** Land management at Home; undefined when it was never read. */
    land?: { warnings: string[]; summary: string };
    /** The risk assessment; undefined leaves it out of the report and the status. */
    frat?: FratResult;
    format: ReportFormat;
}

/** The worst finding of the whole plan: airspace, altitude, obstacles, weather and the FRAT. */
export function planStatus(result: PlanResult, checks: WxCheck[], landWarnings: string[] = [], frat?: FratResult): Level {
    const risk = frat ? fratStatus(frat) : 'ok';
    if (result.altitudeAgl === undefined || result.tfrs.length || result.nsufr.length
        || checks.some((c) => c.level === 'fail') || risk === 'fail') return 'fail';
    // Weather that was never checked cannot count as within limits.
    if (!checks.length || result.warnings.length || landWarnings.length || result.obstaclesAbove
        || checks.some((c) => c.level === 'warn') || risk === 'warn') return 'warn';
    return 'ok';
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** "2026-11-28 15:40" in the device's time zone. */
export function localStamp(d: Date): string {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const zulu = (d: Date): string => `${d.toISOString().slice(0, 16).replace('T', ' ')}Z`;
const point = (p: { lon: number; lat: number }): string => `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;

function limitsLine(settings: Settings, f: ReportFormat): string {
    const l = settings.weather;
    const show = (v: number | null, fmt: (n: number) => string): string => v === null ? 'off' : fmt(v);
    const flag = (on: boolean): string => on ? 'on' : 'off';
    return [
        `wind ${show(l.maxWindMph, f.speed)}`,
        `gust ${show(l.maxGustMph, f.speed)}`,
        `temp ${show(l.minTempF, f.temp)} to ${show(l.maxTempF, f.temp)}`,
        `spread ${show(l.minSpreadF, f.delta)}`,
        `visibility ${show(l.minVisSm, f.vis)}`,
        `ceiling ${show(l.minCeilingFt, f.height)}`,
        `cloud clearance ${show(l.cloudClearanceFt, f.height)}`,
        `report age ${show(l.maxAgeMin, (n) => `${n} min`)}`,
        `station distance ${show(l.maxStationMi, f.vis)}`,
        `alarms: rain ${flag(l.alarmRain)}, snow ${flag(l.alarmSnow)}, cloudy ${flag(l.alarmCloudy)}`
    ].join('; ');
}

export function buildReport(input: ReportInput): string {
    const { result: r, settings: s, weather: w, format: f } = input;
    const status = planStatus(r, w.checks, input.land?.warnings ?? ['Land management was not checked.'], input.frat);
    const risk = input.frat;
    const out: string[] = [
        'UAS PRE-FLIGHT',
        `${localStamp(input.at)} local (${zulu(input.at)})`,
        `Result: ${STATUS_TEXT[status]}`,
        ...(risk ? [`FRAT: ${risk.score} ${FRAT_LEVEL_TEXT[risk.level]}`] : [])
    ];

    const flags = [
        ...r.warnings,
        ...(input.land ? input.land.warnings : ['Land management was not checked.']),
        ...(r.obstaclesAbove ? [`${r.obstaclesAbove} obstacle(s) reach the planned altitude.`] : []),
        ...w.checks.filter((c) => c.level !== 'ok')
            .map((c) => `${c.level === 'fail' ? 'OUT' : 'CAUTION'} ${c.label}: ${c.value}${c.note ? ` (${c.note})` : ''}`),
        ...(w.checks.length ? [] : ['Weather was not checked.']),
        ...(risk && risk.level !== 'low' ? [`${risk.level === 'high' ? 'OUT' : 'CAUTION'} FRAT: ${risk.score} ${FRAT_LEVEL_TEXT[risk.level]}`] : []),
        ...(risk && !risk.reviewed ? ['FRAT pilot, aircraft and external questions were not reviewed.'] : [])
    ];
    if (flags.length) out.push('', 'FLAGGED', ...flags.map((x) => `- ${x}`));
    if (input.note?.trim()) out.push('', `Pilot note: ${input.note.trim()}`);

    out.push(
        '', 'PLAN',
        `Home: ${point(input.home)}`,
        ...(r.polygon ? [
            `Flight area: polygon, ${r.polygon.source === 'drawn' ? 'drawn in the planner' : `from shape "${r.polygon.name}"`}, ${r.polygon.corners} corners`,
            r.polygon.nearestFt > 0
                ? `Home is outside the area, ${f.dist(r.polygon.nearestFt)} from its nearest edge. Transit from Home to the area was NOT checked.`
                : 'Home is inside the area.'
        ] : input.target ? [`Target: ${point(input.target)} (${f.dist(r.targetDistanceFt ?? 0)}, ${Math.round(r.targetBearing ?? 0)}° from Home)`] : []),
        `Altitude: ${r.altitudeAgl === undefined ? 'none' : `${f.height(r.altitudeAgl)} above Home`}${r.clamped ? ' (lowered to the maximum)' : ''}`,
        `Maximum: ${r.allowedMaxAgl === undefined ? 'unknown' : f.height(r.allowedMaxAgl)}${r.raisedBy ? ' (raised to clear an obstacle)' : ''}`,
        `Furthest from Home: ${f.dist(r.maxReachFt)} (operating range ${f.dist(s.radiusFt)})`,
        ...(r.polygon ? [] : [`Standoff: ${f.dist(s.standoffFt)}, corridor ${f.dist(s.corridorFt)} each side`])
    );
    if (r.gimbalDeg !== undefined && r.slantRangeFt !== undefined) {
        out.push(`Gimbal: ${-r.gimbalDeg}°, slant range ${f.dist(r.slantRangeFt)}`);
    }
    if (r.transitMin !== undefined) {
        out.push(`Transit${r.polygon ? ' (to the furthest point)' : ''}: ${r.transitMin.toFixed(1)} min${r.onStationMin === undefined ? '' : `, on station ${Math.max(0, r.onStationMin).toFixed(1)} min`}`);
    }

    const list = (x: string[]): string => x.length ? x.join('; ') : 'none listed';
    const grids = [...new Set(r.uasCells.map((c) => c.ceilingFt))].sort((a, b) => a - b);
    out.push(
        '', 'FLIGHT AREA',
        `UAS grid: ${grids.length ? grids.map((g) => f.height(g)).join(', ') : 'none listed'}`,
        ...(input.authNumber?.trim() ? [`LAANC / waiver authorization: ${input.authNumber.trim()} (not verified)`]
            : grids.length ? ['LAANC / waiver authorization: no number entered'] : []),
        `Terrain: ${r.terrain === 'none' ? 'no data' : `${f.rel(r.dropFt)} to ${f.rel(r.riseFt)} from Home`}`,
        `Obstacles: ${r.obstacles.length} (${r.obstaclesAbove} reach the altitude)`,
        `TFRs: ${list(r.tfrs)}`,
        `UAS No-Fly: ${list(r.nsufr)}`,
        `Airspace: ${list(r.airspace)}`,
        `Special use: ${list(r.sua)}`,
        `NOTAMs: ${list(r.notams)}`,
        `Land management at Home: ${input.land ? input.land.summary || 'none listed' : 'not checked'}`,
        `Land management in the flight area: ${r.areaLand ? `${r.areaLand.summary || 'none listed'}${r.areaLand.simplified ? ' (queried with a simplified outline, may over-report)' : ''}` : 'not checked'}`
    );

    out.push('', 'WEATHER');
    if (w.station) {
        const from = [
            w.station,
            w.stationMi === undefined ? '' : `${f.vis(w.stationMi)} from Home`,
            w.ageMin === undefined ? '' : `${Math.round(w.ageMin)} min old`
        ].filter(Boolean).join(', ');
        out.push(`Station: ${from}`);
    }
    if (w.edited) out.push('Values edited by hand.');
    if (w.error) out.push(w.error);
    out.push(...w.checks.map((c) => `${c.label}: ${c.value}`));
    if (w.raw) out.push(w.raw);
    out.push(`Limits: ${limitsLine(s, f)}`);

    if (risk) out.push('', 'RISK ASSESSMENT (FRAT)', ...fratReport(risk));

    out.push('', 'Advisory only. Not an authorization.');
    return out.join('\n');
}

// ---- map objects ----

export interface PreflightFeature {
    /** Extrusion height above ground, m, for the shapes drawn in 3D. */
    heightM?: number;
    id: string;
    type: 'Feature';
    properties: Record<string, unknown>;
    geometry:
        | { type: 'Point'; coordinates: number[] }
        | { type: 'LineString'; coordinates: number[][] }
        | { type: 'Polygon'; coordinates: number[][][] };
}

export interface FeatureInput {
    at: Date;
    geometry: PlanGeometry;
    /** The operating range ring around Home. */
    range: { type: 'Polygon'; coordinates: number[][][] };
    colors: { plan: string; target: string };
    /** Planned altitude, ft above Home: the height of the corridor and standoff ring. */
    altitudeFt?: number;
    /** Carried in the Home marker's remarks. */
    report: string;
    /** UAS Facility Map squares to include. */
    grid?: PlanGridSquare[];
    height?: (ft: number) => string;
    uuid?: () => string;
}

/** Past this many squares (a very wide operating range) only the flight area's are sent. */
export const MAX_GRID = 200;

const M_PER_FT = 0.3048;
/** CloudTAK drops the CoT height on the way back, so the 3D view reads it from the remarks. */
const HEIGHT_LINE = /3D height: (\d+(?:\.\d+)?) m\b/;

export function heightFromRemarks(remarks: unknown): number | undefined {
    const m = typeof remarks === 'string' ? HEIGHT_LINE.exec(remarks) : null;
    return m ? Number(m[1]) : undefined;
}

function raise(feature: PreflightFeature, ft: number | undefined): void {
    if (ft === undefined || !(ft > 0)) return;
    const m = Math.round(ft * M_PER_FT * 10) / 10;
    feature.heightM = m;
    const before = feature.properties.remarks;
    feature.properties.remarks = `${typeof before === 'string' ? `${before}\n` : ''}3D height: ${m} m`;
}

/** One year: mission content persists regardless, this only keeps clients from greying it out. */
const STALE_MS = 365 * 24 * 3600_000;

function centerOf(g: PreflightFeature['geometry']): LL {
    if (g.type === 'Point') return [g.coordinates[0], g.coordinates[1]];
    const pts = g.type === 'LineString' ? g.coordinates : g.coordinates[0];
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** The plan as mission objects, each with a fresh UID so one flight never moves another's. */
export function buildFeatures(input: FeatureInput): PreflightFeature[] {
    const { geometry: g, colors } = input;
    const uuid = input.uuid ?? (() => globalThis.crypto.randomUUID());
    const time = input.at.toISOString();
    const stale = new Date(input.at.getTime() + STALE_MS).toISOString();
    const clock = localStamp(input.at).slice(11);

    const make = (name: string, geometry: PreflightFeature['geometry'], style: Record<string, unknown>): PreflightFeature => ({
        id: uuid(),
        type: 'Feature',
        properties: {
            callsign: `${name} ${clock}`,
            type: geometry.type === 'Point' ? 'u-d-p' : 'u-d-f',
            how: 'h-g-i-g-o',
            center: centerOf(geometry),
            time,
            start: time,
            stale,
            ...style
        },
        geometry
    });
    const marker = (color: string, remarks?: string): Record<string, unknown> =>
        ({ 'marker-color': color, 'marker-opacity': 1, ...(remarks ? { remarks } : {}) });
    const shape = (color: string, fill: number): Record<string, unknown> =>
        ({ stroke: color, 'stroke-width': 2, 'stroke-opacity': 1, fill: color, 'fill-opacity': fill });

    function gridFeatures(): PreflightFeature[] {
        const out: PreflightFeature[] = [];
        const height = input.height ?? ((ft: number) => `${ft} ft`);
        const all = input.grid ?? [];
        const grid = all.length > MAX_GRID ? all.filter((c) => c.inFlight) : all;
        for (const c of grid) {
            const square = make('', { type: 'Polygon', coordinates: [c.ring] }, {
                ...shape(c.color, c.ceilingFt <= 0 ? 0.35 : 0.22),
                'stroke-width': 1,
                remarks: `FAA UAS Facility Map ceiling ${height(c.ceilingFt)}${c.airport ? ` (${c.airport})` : ''}, as of ${localStamp(input.at)}. Advisory only.`
            });
            square.properties.callsign = `UAS Grid ${height(c.ceilingFt)}`;
            raise(square, c.ceilingFt);
            out.push(square);
        }
        return out;
    }

    const home = make('UAS Home', { type: 'Point', coordinates: g.home }, marker(colors.plan, input.report));
    const range = make('UAS Operating Range', input.range, shape(colors.plan, 0));
    if (g.kind === 'polygon') {
        const area = make('UAS Flight Area', g.polygon, shape(colors.plan, 0.1));
        raise(area, input.altitudeFt);
        return [home, range, area, ...gridFeatures()];
    }
    const features = [
        home,
        make('UAS Target', { type: 'Point', coordinates: g.target }, marker(colors.target)),
        range,
        make('UAS Flight Corridor', g.corridor, shape(colors.plan, 0.1)),
        make('UAS Standoff Ring', g.ring, shape(colors.target, 0.05)),
        make('UAS Track', { type: 'LineString', coordinates: [g.home, g.standoff] }, {
            stroke: colors.plan, 'stroke-width': 3, 'stroke-opacity': 1
        })
    ];
    for (const f of features) {
        if (f.geometry === g.corridor || f.geometry === g.ring) raise(f, input.altitudeFt);
    }
    // Overhead: the standoff point is the target itself.
    if (g.standoffM > 0) {
        features.push(make('UAS Standoff', { type: 'Point', coordinates: g.standoff }, marker(colors.plan)));
    }
    features.push(...gridFeatures());
    // Target on Home: no track to draw.
    return features.filter((f) => f.geometry.type !== 'LineString'
        || f.geometry.coordinates[0].join() !== f.geometry.coordinates[1].join());
}
