/** Land management at Home: three point queries through the plugin proxy, read as soon as Home is set. */
import { computed } from 'vue';
import { fetchJson } from './egress.ts';
import { assess, type LandAssessment, type LandService, type RangerHit, type SmaHit, type WildernessHit } from './land.ts';
import { state } from './store.ts';

const SMA = 'https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_LimitedScale/MapServer/1/query';
const WILDERNESS = 'https://services1.arcgis.com/IAQQkLXctKHrf8Av/ArcGIS/rest/services/Designated_Wilderness/FeatureServer/0/query';
const RANGER = 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_RangerDistricts_03/MapServer/0/query';

interface ArcReply {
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

export const readSma = async (lon: number, lat: number): Promise<SmaHit[]> =>
    (await query(SMA, lon, lat, 'ADMIN_AGENCY_CODE,ADMIN_UNIT_NAME,ADMIN_ST')).map((a) => ({
        code: str(a.ADMIN_AGENCY_CODE), unit: str(a.ADMIN_UNIT_NAME), state: str(a.ADMIN_ST)
    }));

export const readWilderness = async (lon: number, lat: number): Promise<WildernessHit[]> =>
    (await query(WILDERNESS, lon, lat, 'NAME,Agency,STATE,URL')).map((a) => ({
        name: str(a.NAME) || 'Unnamed', agency: str(a.Agency), state: str(a.STATE), url: str(a.URL)
    }));

export const readRanger = async (lon: number, lat: number): Promise<RangerHit[]> =>
    (await query(RANGER, lon, lat, 'forestname,districtname')).map((a) => ({
        forest: str(a.forestname), district: str(a.districtname)
    }));

let seq = 0;

export function clearLand(): void {
    seq++;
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
    const jobs: Array<[LandService, Promise<unknown>]> = [
        ['manager', readSma(lon, lat)],
        ['wilderness', readWilderness(lon, lat)],
        ['ranger', readRanger(lon, lat)]
    ];
    const done = await Promise.allSettled(jobs.map(([, p]) => p));
    if (mine !== seq) return;
    const next: typeof state.land = { loading: false, failed: {}, key };
    done.forEach((r, i) => {
        const name = jobs[i][0];
        if (r.status === 'rejected') {
            next.failed[name] = message(r.reason);
        } else if (name === 'manager') {
            next.sma = r.value as SmaHit[];
        } else if (name === 'wilderness') {
            next.wilderness = r.value as WildernessHit[];
        } else {
            next.ranger = r.value as RangerHit[];
        }
    });
    state.land = next;
}

/** Rows, warnings and the report line for what has been read; undefined before any lookup. */
export const landAssessment = computed((): LandAssessment | undefined => {
    const l = state.land;
    if (l.loading || !l.key) return undefined;
    return assess(l);
});
