import type { Feature, FeatureCollection, Polygon } from 'geojson';
import type { Map as MLMap } from 'maplibre-gl';
import { groundSampler } from './terrain.ts';
import { COLORS, uasColor } from './constants.ts';
import { keysFor, manifest, tile } from './data.ts';
import {
    bearing, circle, corridor, destination, distanceM, inArea, makeArea, overlapsArea,
    FT_PER_M, M_PER_FT, type Area
} from './geo.ts';
import { airportName, obstacleDetail, ICON_HOME, ICON_TARGET, type AirAwareLayers, type ObstacleRow, type PlanHazardKind } from './layers.ts';
import { runtime } from './runtime.ts';
import { clearWeather } from './weather.ts';
import { clearLand, readAreaLand } from './land-data.ts';
import { closed, nearestM } from './area.ts';
import { resetPicking } from './pick.ts';
import { fmtDist, fmtH } from './units.ts';
import { state, type Detail, type PlanGridSquare, type PlanObstacle, type PlanResult, type PlanUasCell } from './store.ts';

type LL = [number, number];

/** Part 107 ceiling, ft AGL. */
export const PART_107_FT = 400;
/** Battery held back for the return and landing. */
const RESERVE = 0.2;
const GRID = 40;
const UAS_PER_DEG = 120;

export interface CorridorGeometry {
    kind: 'corridor';
    home: LL;
    target: LL;
    /** Where the aircraft holds, on the Home side of the target. */
    standoff: LL;
    /** Distance actually held from the target, m (shorter when Home is closer than the standoff). */
    standoffM: number;
    corridor: Polygon;
    /** Standoff ring: exactly the standoff distance from the target (what is drawn). */
    ring: Polygon;
    /** Standoff ring widened by the corridor buffer (used for hazard checks only). */
    orbit: Polygon;
    area: Area;
}

export interface PolygonGeometry {
    kind: 'polygon';
    home: LL;
    polygon: Polygon;
    area: Area;
}

export type PlanGeometry = CorridorGeometry | PolygonGeometry;

export function planGeometry(): PlanGeometry | undefined {
    const p = state.plan;
    if (p.home && p.areaShape) {
        const polygon: Polygon = { type: 'Polygon', coordinates: [closed(p.areaShape.corners)] };
        return { kind: 'polygon', home: [p.home.lon, p.home.lat], polygon, area: makeArea([polygon]) };
    }
    if (!p.home || !p.target) return undefined;
    const s = state.settings;
    const home: LL = [p.home.lon, p.home.lat];
    const target: LL = [p.target.lon, p.target.lat];
    const dist = distanceM(home, target);
    const halfW = Math.max(25, s.corridorFt) * M_PER_FT;
    const wantM = Math.max(0, s.standoffFt) * M_PER_FT;
    const standoffM = Math.min(wantM, dist);
    const standoff: LL = standoffM > 0 ? destination(target, standoffM, bearing(target, home)) : target;
    const corridorPoly = corridor(home, standoff, halfW);
    // Standoff 0 (overhead): a small 10 ft ring still marks the target.
    const ring = circle(target, wantM > 0 ? wantM : 10 * M_PER_FT);
    const orbit = circle(target, wantM + halfW);
    return { kind: 'corridor', home, target, standoff, standoffM, corridor: corridorPoly, ring, orbit, area: makeArea([corridorPoly, orbit]) };
}

/** What the plan layer draws: range ring, flight area, track and the three points. */
export function planShape(): FeatureCollection {
    const p = state.plan;
    const features: Feature[] = [];
    if (!p.home) return { type: 'FeatureCollection', features };
    const home: LL = [p.home.lon, p.home.lat];
    features.push({
        type: 'Feature',
        geometry: circle(home, state.settings.radiusFt * M_PER_FT),
        properties: { color: COLORS.plan, ring: true }
    });
    const g = planGeometry();
    // The planned altitude, once computed, raises the flight area in the 3D view.
    const alt = state.plan.result?.altitudeAgl;
    const raised = alt ? { topM: alt * M_PER_FT } : {};
    if (p.draft.length) {
        if (p.draft.length > 1) {
            const line = p.draft.length > 2 ? closed(p.draft) : p.draft;
            features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: { color: COLORS.target } });
        }
        p.draft.forEach((c, i) => features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { color: COLORS.target, radius: 5, label: String(i + 1) } }));
    }
    if (g?.kind === 'polygon') {
        features.push({ type: 'Feature', geometry: g.polygon, properties: { color: COLORS.plan, ...raised } });
    } else if (g) {
        features.push(
            { type: 'Feature', geometry: g.corridor, properties: { color: COLORS.plan, ...raised } },
            { type: 'Feature', geometry: g.ring, properties: { color: COLORS.target, ...raised } },
            { type: 'Feature', geometry: { type: 'LineString', coordinates: [g.home, g.standoff] }, properties: { color: COLORS.plan } }
        );
        if (g.standoffM > 0) {
            features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: g.standoff }, properties: { color: COLORS.plan, radius: 5, label: 'Standoff' } });
        }
        features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: g.target }, properties: { icon: ICON_TARGET, label: 'Target' } });
    } else if (p.target) {
        features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.target.lon, p.target.lat] }, properties: { icon: ICON_TARGET, label: 'Target' } });
    }
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: home }, properties: { icon: ICON_HOME, label: 'Home' } });
    return { type: 'FeatureCollection', features };
}

interface UasCellHit extends PlanUasCell {
    li: number;
    lo: number;
}

/** UAS Facility Map cells whose squares fall in a box. */
async function uasCellsIn(south: number, west: number, north: number, east: number): Promise<UasCellHit[]> {
    const m = await manifest('uasfm');
    const out = new Map<string, UasCellHit>();
    const size = 1 / UAS_PER_DEG;
    for (const k of keysFor(m, south, west, north, east)) {
        const t = await tile<{ airports: string[]; cells: Array<[number, number, number, number]> }>('uasfm', k, m);
        for (const [li, lo, ceiling, ai] of t.cells || []) {
            const lat = li / UAS_PER_DEG, lon = lo / UAS_PER_DEG;
            if (lat + size < south || lat > north || lon + size < west || lon > east) continue;
            out.set(`${li}_${lo}`, { li, lo, ceilingFt: ceiling, airport: airportName(t.airports?.[ai]) });
        }
    }
    return [...out.values()];
}

function cellFeature(c: UasCellHit): Feature {
    const size = 1 / UAS_PER_DEG;
    const lat = c.li / UAS_PER_DEG, lon = c.lo / UAS_PER_DEG;
    return {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]]] },
        properties: { kind: 'uasfm', ceiling: c.ceilingFt, airport: c.airport, color: uasColor(c.ceilingFt), label: String(c.ceilingFt), fillOpacity: 0.22, ...(c.ceilingFt > 0 ? { baseM: 0, topM: c.ceilingFt * M_PER_FT } : {}) }
    };
}

export interface PlanOutput {
    result: PlanResult;
    hazards: FeatureCollection;
    islands: FeatureCollection;
    bag: Map<string, Detail>;
}

const HAZARD_NAMES: Record<PlanHazardKind, string> = {
    tfr: 'TFRs',
    nsufr: 'UAS No-Fly areas',
    airspace: 'Airspace',
    sua: 'Special use airspace',
    notams: 'NOTAMs'
};

export async function computePlan(map: MLMap, layers: AirAwareLayers): Promise<PlanOutput | undefined> {
    const g = planGeometry();
    if (!g) return undefined;
    const s = state.settings;
    const p = state.plan;
    const [west, south, east, north] = g.area.bbox;
    const warnings: string[] = [];
    const bag = new Map<string, Detail>();
    const hazards: Feature[] = [];

    // Start the restriction loads while the terrain is read.
    const box = { s: south, w: west, n: north, e: east, zoom: 20, center: [(west + east) / 2, (south + north) / 2] as LL };
    const hazardJob = layers.loadForPlan(box, bag);
    const landJob = readAreaLand(g.area.polygons.map((poly) => poly.coordinates[0] as LL[]));

    // ---- terrain ----
    // Home can lie outside a polygon area, and everything is measured from the ground there.
    const { sampler, tried } = await groundSampler(map, Math.min(south, g.home[1]), Math.min(west, g.home[0]),
        Math.max(north, g.home[1]), Math.max(east, g.home[0]));
    const groundFt = (lon: number, lat: number): number | null => sampler ? sampler.sample(lon, lat) : null;
    const homeGround = groundFt(g.home[0], g.home[1]);
    const targetGround = g.kind === 'corridor' ? groundFt(g.target[0], g.target[1]) : null;
    const samples: Array<{ lon: number; lat: number; ft: number }> = [];
    for (let i = 0; i < GRID; i++) {
        for (let j = 0; j < GRID; j++) {
            const lat = south + (north - south) * (i + 0.5) / GRID;
            const lon = west + (east - west) * (j + 0.5) / GRID;
            if (!inArea([lon, lat], g.area)) continue;
            const ft = groundFt(lon, lat);
            if (ft !== null) samples.push({ lon, lat, ft });
        }
    }
    // A thin polygon can fall between the grid points: its corners are always read.
    if (g.kind === 'polygon') {
        for (const [lon, lat] of g.polygon.coordinates[0]) {
            const ft = groundFt(lon, lat);
            if (ft !== null) samples.push({ lon, lat, ft });
        }
    }
    const terrain = samples.length && homeGround !== null ? 'map' : 'none';
    if (terrain === 'none') {
        warnings.push(`No terrain data (tried: ${tried.join('; ') || 'nothing'}): obstacle tops are not known relative to Home.`);
    }
    // Everything below is relative to Home: what the drone's altimeter reads.
    const base = homeGround ?? 0;
    const rel = samples.map((q) => ({ ...q, rel: q.ft - base }));
    const rise = rel.length ? Math.max(0, ...rel.map((q) => q.rel)) : undefined;
    const drop = rel.length ? Math.min(0, ...rel.map((q) => q.rel)) : undefined;

    // ---- distances and timing ----
    const targetDistanceFt = g.kind === 'corridor' ? distanceM(g.home, g.target) * FT_PER_M : undefined;
    const standoffDistanceFt = g.kind === 'corridor' ? distanceM(g.home, g.standoff) * FT_PER_M : undefined;
    let maxReachM = 0;
    for (const poly of g.area.polygons) {
        for (const q of poly.coordinates[0]) maxReachM = Math.max(maxReachM, distanceM(g.home, [q[0], q[1]]));
    }
    const maxReachFt = maxReachM * FT_PER_M;
    const shape = state.plan.areaShape;
    const polygon = g.kind === 'polygon' && shape ? {
        source: shape.source,
        name: shape.name,
        corners: shape.corners.length,
        nearestFt: nearestM(g.home, shape.corners) * FT_PER_M
    } : undefined;
    if (maxReachFt > s.radiusFt) {
        warnings.push(`The flight area reaches ${fmtDist(maxReachFt)} from Home, past your ${fmtDist(s.radiusFt)} operating range.`);
    }

    // ---- UAS Facility Map: drawn across the whole range, ceiling from the flight area ----
    const cells: PlanUasCell[] = [];
    const uasGrid: PlanGridSquare[] = [];
    try {
        const range = makeArea([circle(g.home, s.radiusFt * M_PER_FT)]);
        const [rw, rs, re, rn] = range.bbox;
        for (const c of await uasCellsIn(Math.min(south, rs), Math.min(west, rw), Math.max(north, rn), Math.max(east, re))) {
            const f = cellFeature(c);
            const inFlight = overlapsArea(f, g.area);
            if (inFlight) cells.push({ ceilingFt: c.ceilingFt, airport: c.airport });
            if (inFlight || overlapsArea(f, range)) {
                hazards.push(f);
                uasGrid.push({
                    ceilingFt: c.ceilingFt, airport: c.airport, color: uasColor(c.ceilingFt), inFlight,
                    ring: (f.geometry as Polygon).coordinates[0]
                });
            }
        }
    } catch {
        warnings.push('The UAS Facility Map could not be read for this area, so it is not known whether LAANC or a waiver is needed. Check the FAA UAS Facility Map before flight.');
    }
    cells.sort((a, b) => a.ceilingFt - b.ceilingFt);
    const lowestGrid = cells.length ? cells[0].ceilingFt : undefined;

    // ---- obstacles (before the altitude: a tall one can raise it) ----
    const obstacles: PlanObstacle[] = [];
    const obstacleRows: ObstacleRow[] = [];
    try {
        const m = await manifest('obstacles');
        const types = new Set(s.obstacleTypes);
        const seen = new Set<string>();
        for (const k of keysFor(m, south, west, north, east)) {
            const t = await tile<{ obstacles: ObstacleRow[] }>('obstacles', k, m);
            for (const o of t.obstacles || []) {
                const [oas, type, lat, lon, agl, amsl, lighting] = o;
                if (seen.has(oas)) continue;
                if (types.size && !types.has(type)) continue;
                if (!inArea([lon, lat], g.area)) continue;
                seen.add(oas);
                obstacleRows.push(o);
                obstacles.push({
                    oas, type, lat, lon, aglFt: agl, amslFt: amsl, lighting,
                    topAboveTakeoffFt: homeGround !== null ? amsl - homeGround : undefined,
                    distanceFt: distanceM(g.home, [lon, lat]) * FT_PER_M,
                    bearing: bearing(g.home, [lon, lat])
                });
            }
        }
    } catch {
        warnings.push('The obstacle file could not be read for this area.');
    }
    const tops = obstacles.map((o) => o.topAboveTakeoffFt).filter((t): t is number => t !== undefined);
    const obstacleNeedAgl = tops.length ? Math.ceil((Math.max(...tops) + s.separationFt) / 10) * 10 : undefined;

    // ---- altitude ----
    // The legal ceiling is the lower of 400 ft and the lowest grid over the flight area.
    // Without a grid below 400 ft, a taller obstacle may take the plan above 400 ft, and only
    // that far. A published grid ceiling is never exceeded.
    const capFt = Math.max(0, Math.min(PART_107_FT, lowestGrid ?? PART_107_FT));
    const maxAltitudeAgl = capFt;
    const gridBinds = lowestGrid !== undefined && lowestGrid < PART_107_FT;
    const allowedMaxAgl = gridBinds ? maxAltitudeAgl : Math.max(maxAltitudeAgl, obstacleNeedAgl ?? 0);
    const raisedBy = allowedMaxAgl > maxAltitudeAgl ? 'obstacle' as const : undefined;

    let altitudeAgl: number | undefined;
    let clamped = false;
    if (lowestGrid !== undefined && lowestGrid <= 0) {
        warnings.unshift('A UAS Facility Map grid of 0 overlaps the flight area: any flight there needs an FAA authorization.');
    } else if (p.mode === 'need') {
        altitudeAgl = allowedMaxAgl;
    } else if (p.givenAltitudeAgl) {
        altitudeAgl = p.givenAltitudeAgl;
        if (altitudeAgl > allowedMaxAgl) {
            altitudeAgl = allowedMaxAgl;
            clamped = true;
        }
    } else {
        warnings.push('Enter your altitude above Home.');
    }

    if (altitudeAgl !== undefined && obstacleNeedAgl !== undefined && obstacleNeedAgl > allowedMaxAgl) {
        warnings.unshift(`Clearing the tallest obstacle needs ${fmtH(obstacleNeedAgl)}; the ${fmtH(lowestGrid)} grid caps you at ${fmtH(allowedMaxAgl)}.`);
    }

    const islands: Feature[] = [];

    // ---- obstacles that reach the altitude ----
    let obstaclesAbove = 0;
    obstacleRows.forEach((o, i) => {
        const top = obstacles[i].topAboveTakeoffFt;
        const above = altitudeAgl !== undefined && top !== undefined && top + s.separationFt > altitudeAgl;
        if (above) obstaclesAbove++;
        hazards.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [o[3], o[2]] },
            properties: { aaid: layers.planDetail(bag, obstacleDetail(o)), color: above ? COLORS.island : COLORS.obstacle, label: `${o[4]}' AGL` }
        });
    });
    obstacles.sort((a, b) => a.distanceFt - b.distanceFt);

    // ---- restrictions touching the area ----
    const loaded = await hazardJob;
    const named: Record<PlanHazardKind, string[]> = { tfr: [], nsufr: [], airspace: [], sua: [], notams: [] };
    const fill: Record<PlanHazardKind, number> = { tfr: 0.25, nsufr: 0.25, airspace: 0.05, sua: 0.08, notams: 0.18 };
    for (const kind of Object.keys(named) as PlanHazardKind[]) {
        const list = loaded[kind];
        if (!list) {
            warnings.push(`${HAZARD_NAMES[kind]} could not be read: not checked.`);
            continue;
        }
        const names = new Set<string>();
        for (const f of list) {
            const pr = f.properties || {};
            // Class A starts at 18,000 ft MSL: never a drone's concern.
            if (kind === 'airspace' && pr.cls === 'A') continue;
            if (!overlapsArea(f, g.area)) continue;
            const label = String(pr.label || '').split('\n')[0];
            const name = String(pr.name || '');
            names.add(kind === 'airspace' ? (name ? `${name} (${label})` : label)
                : kind === 'notams' ? `NOTAM ${label}`.trim()
                    : name || label);
            hazards.push({ ...f, properties: { ...pr, fillOpacity: fill[kind] } });
        }
        named[kind] = [...names];
    }
    if (named.tfr.length) warnings.unshift(`${named.tfr.length} TFR${named.tfr.length > 1 ? 's' : ''} overlap the flight area.`);
    if (named.nsufr.length) warnings.unshift('A National Security UAS Flight Restriction overlaps the flight area.');

    // ---- mission timing ----
    let slantRangeFt: number | undefined;
    let gimbalDeg: number | undefined;
    if (altitudeAgl !== undefined && g.kind === 'corridor') {
        const tRel = targetGround !== null && homeGround !== null ? targetGround - homeGround : 0;
        const standoffFt = g.standoffM * FT_PER_M;
        slantRangeFt = Math.sqrt(standoffFt ** 2 + (altitudeAgl - tRel) ** 2);
        // Camera depression from level to the target: 90 straight down when overhead.
        gimbalDeg = Math.round(Math.atan2(altitudeAgl - tRel, standoffFt) * 180 / Math.PI);
    }
    let transitMin: number | undefined;
    let onStationMin: number | undefined;
    if (s.cruiseMph > 0) {
        // A polygon has no target: time the farthest point of it.
        transitMin = ((standoffDistanceFt ?? maxReachFt) / 5280) / s.cruiseMph * 60;
        if (s.enduranceMin > 0) {
            onStationMin = s.enduranceMin * (1 - RESERVE) - 2 * transitMin;
            if (onStationMin <= 0) warnings.push('The round trip uses all the usable battery: no time on station.');
        }
    }

    // ---- land over the flight area ----
    const land = await landJob;
    warnings.push(...land.warnings);

    const result: PlanResult = {
        computedAt: new Date().toISOString(),
        terrain,
        terrainSource: sampler?.source,
        homeGroundFt: homeGround ?? undefined,
        targetRelFt: targetGround !== null && homeGround !== null ? targetGround - homeGround : undefined,
        riseFt: rise,
        dropFt: drop,
        samples: samples.length,
        targetDistanceFt,
        targetBearing: g.kind === 'corridor' ? bearing(g.home, g.target) : undefined,
        polygon,
        areaLand: { summary: land.summary, simplified: land.simplified },
        standoffDistanceFt,
        maxReachFt,
        slantRangeFt,
        gimbalDeg,
        transitMin,
        onStationMin,
        obstacleNeedAgl,
        maxAltitudeAgl,
        allowedMaxAgl,
        raisedBy,
        capFt,
        altitudeAgl,
        clamped,
        uasCells: cells,
        uasGrid,
        uasCeilingUsedFt: lowestGrid,
        obstacles,
        obstaclesAbove,
        tfrs: named.tfr,
        nsufr: named.nsufr,
        airspace: named.airspace,
        sua: named.sua,
        notams: named.notams,
        warnings
    };

    return {
        result,
        hazards: { type: 'FeatureCollection', features: hazards },
        islands: { type: 'FeatureCollection', features: islands },
        bag
    };
}

/** Remove the plan: points, result and everything it drew. */
export function clearPlan(): void {
    state.plan.home = undefined;
    state.plan.target = undefined;
    state.plan.areaShape = undefined;
    resetPicking();
    state.plan.result = undefined;
    state.plan.computing = false;
    state.plan.authNumber = undefined;
    state.plan.frat = { checked: [], reviewed: false };
    clearWeather();
    clearLand();
    if (runtime.map) runtime.map.getCanvas().style.cursor = '';
    runtime.layers?.setPlanHazards({ type: 'FeatureCollection', features: [] });
    runtime.layers?.setIslands({ type: 'FeatureCollection', features: [] });
    runtime.layers?.setPlan(planShape());
}

/** Start (or restart) guided planning: clear everything, then wait for a Home click. */
export function startPlan(): void {
    clearPlan();
    state.plan.picking = 'home';
    if (runtime.map) runtime.map.getCanvas().style.cursor = 'crosshair';
}
