/**
 * Land management through the plugin proxy: point queries at Home, read as soon as Home is set,
 * and polygon queries over the flight area, read when the plan is computed.
 */
import { computed } from 'vue';
import { fetchJson } from './egress.ts';
import { queryRing, type LL } from './area.ts';
import { assess, needsRanger, type LandAssessment, type LandInput, type LandService, type RangerHit, type SmaHit, type WildernessHit } from './land.ts';
import { state } from './store.ts';

const SMA = 'https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_LimitedScale/MapServer/1/query';
const WILDERNESS = 'https://services1.arcgis.com/IAQQkLXctKHrf8Av/ArcGIS/rest/services/Designated_Wilderness/FeatureServer/0/query';
const RANGER = 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_RangerDistricts_03/MapServer/0/query';

/** Most pages read for one area query before it counts as unread. */
const MAX_PAGES = 5;

interface ArcReply {
    exceededTransferLimit?: boolean;
    features?: Array<{ attributes: Record<string, unknown> }>;
    error?: { message?: string; details?: string[] };
}

type Attrs = Record<string, unknown>;

const str = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v.trim() : null;

function pointUrl(base: string, lon: number, lat: number, fields: string): string {
    const q = new URLSearchParams({
        geometry: `${lon},${lat}`,
        geometryType: 'esriGeometryPoint',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
        outFields: fields,
        returnGeometry: 'false',
        f: 'json'
    });
    return `${base}?${q.toString()}`;
}

/** ArcGIS answers 200 with an `error` body when a query fails; that is a failure, not "nothing here". */
async function query(base: string, lon: number, lat: number, fields: string): Promise<Attrs[]> {
    const reply = await fetchJson<ArcReply>(pointUrl(base, lon, lat, fields));
    if (!reply || reply.error || !Array.isArray(reply.features)) {
        throw new Error(reply?.error?.message || 'Unexpected reply');
    }
    return reply.features.map((f) => f.attributes || {});
}

/** Longer query URLs go as a form POST: the wilderness service refuses them (seen at about 3.3 KB). */
const MAX_GET_URL = 1900;
/** The plan waits on the area check no longer than this per service. */
const AREA_TIMEOUT_MS = 25_000;

function within<T>(job: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out')), ms);
        job.then(resolve, reject).finally(() => clearTimeout(timer));
    });
}

/** Every feature touching a polygon, paged. A partial answer is a failure, never a short list. */
async function queryArea(base: string, ring: LL[], fields: string): Promise<Attrs[]> {
    const out: Attrs[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
        const form = new URLSearchParams({
            geometry: JSON.stringify({ rings: [ring], spatialReference: { wkid: 4326 } }),
            geometryType: 'esriGeometryPolygon',
            inSR: '4326',
            spatialRel: 'esriSpatialRelIntersects',
            outFields: fields,
            returnGeometry: 'false',
            ...(page ? { resultOffset: String(out.length) } : {}),
            f: 'json'
        }).toString();
        const url = `${base}?${form}`;
        const reply = url.length <= MAX_GET_URL
            ? await fetchJson<ArcReply>(url)
            : await fetchJson<ArcReply>(base, undefined, { form });
        if (!reply || reply.error || !Array.isArray(reply.features)) {
            throw new Error(reply?.error?.message || 'Unexpected reply');
        }
        out.push(...reply.features.map((f) => f.attributes || {}));
        if (!reply.exceededTransferLimit) return out;
        if (!reply.features.length) break;
    }
    throw new Error('Too many results to read for this area');
}

const SERVICES = {
    manager: { url: SMA, fields: 'ADMIN_AGENCY_CODE,ADMIN_UNIT_NAME,ADMIN_ST' },
    wilderness: { url: WILDERNESS, fields: 'NAME,Agency,STATE,URL' },
    ranger: { url: RANGER, fields: 'forestname,districtname' }
} as const;

const toSma = (a: Attrs): SmaHit => ({ code: str(a.ADMIN_AGENCY_CODE), unit: str(a.ADMIN_UNIT_NAME), state: str(a.ADMIN_ST) });
const toWilderness = (a: Attrs): WildernessHit => ({ name: str(a.NAME) || 'Unnamed', agency: str(a.Agency), state: str(a.STATE), url: str(a.URL) });
const toRanger = (a: Attrs): RangerHit => ({ forest: str(a.forestname), district: str(a.districtname) });

/**
 * The services read with one query function: land manager and wilderness together, then the
 * ranger district only on Forest Service land. One failing is recorded in `failed`; the others stand.
 */
async function readAll(read: (url: string, fields: string) => Promise<Attrs[]>): Promise<LandInput> {
    const out: LandInput = { failed: {} };
    const one = async <T>(name: LandService, to: (a: Attrs) => T): Promise<T[] | undefined> => {
        try {
            return (await read(SERVICES[name].url, SERVICES[name].fields)).map(to);
        } catch (err) {
            out.failed[name] = message(err);
            return undefined;
        }
    };
    const wilderness = one('wilderness', toWilderness);
    out.sma = await one('manager', toSma);
    if (needsRanger(out.sma)) out.ranger = await one('ranger', toRanger);
    out.wilderness = await wilderness;
    return out;
}

/** The last area read cleanly, so replanning the same area does not ask again. */
let lastArea: { key: string; input: LandInput } | undefined;

/** Land over a flight area made of one or more polygons (their corners). */
export async function readAreaLand(polygons: LL[][]): Promise<LandAssessment & { simplified: boolean }> {
    const rings = polygons.map(queryRing);
    const key = JSON.stringify(rings);
    const input = lastArea?.key === key ? lastArea.input : await readAll(async (url, fields) =>
        (await within(Promise.all(rings.map((r) => queryArea(url, r.ring, fields))), AREA_TIMEOUT_MS)).flat());
    if (!Object.keys(input.failed).length) lastArea = { key, input };
    return { ...assess(input, 'area'), simplified: rings.some((r) => r.simplified) };
}

let seq = 0;

export function clearLand(): void {
    seq++;
    lastArea = undefined;
    state.land = { loading: false, failed: {} };
}

const message = (err: unknown): string => err instanceof Error ? err.message : String(err);

/**
 * Look up Home. Without `force` it does nothing when Home has not moved since the last lookup.
 * One service failing leaves the others in place and is recorded in `failed`.
 */
export async function loadLand(force = false): Promise<void> {
    const home = state.plan.home;
    if (!home) return;
    const key = `${home.lat.toFixed(4)},${home.lon.toFixed(4)}`;
    if (!force && state.land.key === key) return;
    const mine = ++seq;
    // Another place's land must never stand in for this one.
    state.land = { loading: true, failed: {}, key };
    const { lon, lat } = home;
    const read = await readAll((url, fields) => query(url, lon, lat, fields));
    if (mine !== seq) return;
    state.land = { ...read, loading: false, key };
}

/** Rows, warnings and the report line for what has been read; undefined before any lookup. */
export const landAssessment = computed((): LandAssessment | undefined => {
    const l = state.land;
    if (l.loading || !l.key) return undefined;
    return assess(l);
});
