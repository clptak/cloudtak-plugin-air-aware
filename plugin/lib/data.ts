import { fetchGzipJson, fetchJson, fetchText, tooLarge } from './egress.ts';
import { FAA_ARCGIS, METAR, PACK_BASE, TFR_DETAIL, TFR_LIST } from './constants.ts';
import { fromListRow, parseDetail, validNotamId, type Tfr, type TfrListRow } from './tfr.ts';

export type PackName = 'airspace' | 'obstacles' | 'uasfm' | 'notams';

export interface Manifest {
    cycle?: string;
    built?: string;
    credit?: string;
    tile_degrees?: number;
    tiles?: Record<string, { sha256?: string; count?: number }>;
    fields?: string[];
}

interface Timed<T> { at: number; value: T }

const MANIFEST_TTL: Record<PackName, number> = {
    airspace: 6 * 3600_000,
    obstacles: 6 * 3600_000,
    uasfm: 6 * 3600_000,
    notams: 3 * 60_000
};

const manifests = new Map<PackName, Timed<Manifest>>();
const tiles = new Map<string, Timed<unknown>>();
const MAX_TILES = 160;

export async function manifest(pack: PackName): Promise<Manifest> {
    const hit = manifests.get(pack);
    if (hit && Date.now() - hit.at < MANIFEST_TTL[pack]) return hit.value;
    try {
        const value = await fetchJson<Manifest>(`${PACK_BASE}${pack}/${pack}.json`);
        manifests.set(pack, { at: Date.now(), value });
        return value;
    } catch (err) {
        if (hit) return hit.value;
        throw err;
    }
}

/** Tile keys (SW corner, floored to the tile size) a bbox touches that the manifest knows. */
export function keysFor(m: Manifest, south: number, west: number, north: number, east: number, max = 24): string[] {
    const step = Math.min(10, Math.max(1, m.tile_degrees || 2));
    const floor = (v: number): number => Math.floor(v / step) * step;
    const known = m.tiles || {};
    const keys: string[] = [];
    const clampLat = (v: number): number => Math.max(-90, Math.min(89.999, v));
    const clampLon = (v: number): number => Math.max(-180, Math.min(179.999, v));
    for (let lat = floor(clampLat(south)); lat <= floor(clampLat(north)); lat += step) {
        for (let lon = floor(clampLon(west)); lon <= floor(clampLon(east)); lon += step) {
            const key = `${lat}_${lon}`;
            if (known[key]) keys.push(key);
            if (keys.length >= max) return keys;
        }
    }
    return keys;
}

/**
 * One tile. Re-fetched only when the manifest names a different sha256 for it, so a pan
 * back over somewhere already seen costs nothing.
 */
export async function tile<T>(pack: PackName, key: string, m: Manifest): Promise<T> {
    const sha = m.tiles?.[key]?.sha256 || m.cycle || '';
    const id = `${pack}/${key}/${sha}`;
    const hit = tiles.get(id);
    if (hit) {
        tiles.delete(id);
        tiles.set(id, hit);
        return hit.value as T;
    }
    const value = await fetchGzipJson<T>(`${PACK_BASE}${pack}/tiles/${key}.json.gz`);
    tiles.set(id, { at: Date.now(), value });
    while (tiles.size > MAX_TILES) {
        const oldest = tiles.keys().next();
        if (oldest.done) break;
        tiles.delete(oldest.value);
    }
    return value;
}

export async function packFile<T>(pack: PackName, file: string, m: Manifest): Promise<T> {
    const id = `${pack}/file/${file}/${m.cycle || m.built || ''}`;
    const hit = tiles.get(id);
    if (hit) return hit.value as T;
    const value = await fetchGzipJson<T>(`${PACK_BASE}${pack}/${file}.json.gz`);
    tiles.set(id, { at: Date.now(), value });
    return value;
}

/** Run jobs with a fixed concurrency. */
export async function pool<T, R>(items: T[], limit: number, job: (item: T) => Promise<R>): Promise<Array<R | undefined>> {
    const out: Array<R | undefined> = new Array(items.length);
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const i = next++;
            try {
                out[i] = await job(items[i]);
            } catch {
                out[i] = undefined;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
}

const tfrDetails = new Map<string, Timed<Tfr>>();
let tfrList: Timed<Tfr[]> | undefined;

/** The national TFR list with every detail document parsed. */
export async function loadTfrs(): Promise<{ tfrs: Tfr[]; failed: number }> {
    if (tfrList && Date.now() - tfrList.at < 5 * 60_000) return { tfrs: tfrList.value, failed: 0 };

    const rows = await fetchJson<TfrListRow[]>(TFR_LIST, []);
    const list = (Array.isArray(rows) ? rows : []).map(fromListRow).filter((t) => validNotamId(t.notamId));
    let failed = 0;
    await pool(list, 6, async (t) => {
        const hit = tfrDetails.get(t.notamId);
        if (hit && Date.now() - hit.at < 10 * 60_000) {
            Object.assign(t, { ...hit.value, ...{ type: t.type, description: t.description } });
            return;
        }
        try {
            const xml = await fetchText(`${TFR_DETAIL}${t.notamId.replace('/', '_')}.xml`);
            parseDetail(xml, t);
            tfrDetails.set(t.notamId, { at: Date.now(), value: t });
        } catch {
            failed++;
            if (hit) Object.assign(t, hit.value);
        }
    });
    tfrList = { at: Date.now(), value: list };
    return { tfrs: list, failed };
}

export interface MetarRow {
    icaoId: string;
    name?: string;
    lat: number;
    lon: number;
    fltCat?: string;
    rawOb?: string;
    reportTime?: string;
    /** Observation time, seconds since the epoch. */
    obsTime?: number;
    /** Present weather groups, e.g. "-RA BR". */
    wxString?: string;
    temp?: number;
    dewp?: number;
    wdir?: number | string;
    wspd?: number;
    wgst?: number;
    visib?: number | string;
    altim?: number;
    cover?: string;
    clouds?: Array<{ cover: string; base: number | null }>;
}

export async function loadMetars(south: number, west: number, north: number, east: number): Promise<MetarRow[]> {
    // Rounded to a tenth of a degree, as the old server route did.
    const r = (x: number): string => (Math.round(x * 10) / 10).toFixed(1);
    const rows = await fetchJson<MetarRow[]>(`${METAR}?bbox=${r(south)},${r(west)},${r(north)},${r(east)}&format=json`, []);
    return Array.isArray(rows) ? rows : [];
}

export interface SfraFeature {
    attributes: Record<string, string | number | null>;
    geometry?: { rings?: number[][][] };
}

// FAA AIS airspace, TYPE_CODE SATA: Special Flight Rules Areas and Special Air Traffic Rules.
// The takwerx airspace pack leaves these out.
const SFRA = FAA_ARCGIS + 'Airspace/FeatureServer/0/query'
    + '?where=' + encodeURIComponent("TYPE_CODE='SATA'")
    + '&outFields=OBJECTID,NAME_TXT,DISTVERTUPPER_VAL,DISTVERTUPPER_UOM,DISTVERTUPPER_CODE,DISTVERTLOWER_VAL,DISTVERTLOWER_UOM,DISTVERTLOWER_CODE,WORKHR_CODE,REMARKS_TXT'
    + '&outSR=4326&maxAllowableOffset=0.0002&geometryPrecision=5&f=json';

let sfraCache: Timed<SfraFeature[]> | undefined;

/** Every Special Flight Rules / Special Air Traffic Rules area (FAA AIS airspace, TYPE SATA). */
export async function loadSfra(): Promise<SfraFeature[]> {
    if (sfraCache && Date.now() - sfraCache.at < 6 * 3600_000) return sfraCache.value;
    try {
        const res = await fetchJson<{ features?: SfraFeature[]; error?: unknown }>(SFRA, {});
        if (res?.error || !Array.isArray(res?.features)) throw new Error('FAA airspace service returned no features');
        const value = res.features;
        sfraCache = { at: Date.now(), value };
        return value;
    } catch (err) {
        if (sfraCache) return sfraCache.value;
        throw err;
    }
}

export interface NsufrFeature {
    id: string;
    status: 'full-time' | 'part-time' | 'pending';
    attributes: Record<string, string | number | null>;
    geometry?: { rings?: number[][][] };
}

/**
 * The three FAA National Security UAS Flight Restriction services the takwerx pack is built
 * from. The pack itself (about 1.7 MB) is over CloudTAK's 1 MB proxy limit.
 */
const NSUFR_SOURCES: Array<{ service: string; status: NsufrFeature['status']; prefix: string }> = [
    { service: 'DoD_Mar_13', status: 'full-time', prefix: 'fu' },
    { service: 'Part_Time_National_Security_UAS_Flight_Restrictions', status: 'part-time', prefix: 'pt' },
    { service: 'UAS_NSR_Pending', status: 'pending', prefix: 'pe' }
];
const NSUFR_PAGE = 250;

type EsriRow = { attributes?: Record<string, string | number | null>; geometry?: { rings?: number[][][] } };

interface EsriPage {
    features?: EsriRow[];
    exceededTransferLimit?: boolean;
    error?: { message?: string };
}

/**
 * Every feature of one FAA service, paged so each answer stays under CloudTAK's 1 MB proxy
 * limit. Some facilities are drawn in great detail, so a page that is still too large is
 * asked for again at half the size.
 */
async function esriAll(service: string): Promise<EsriRow[]> {
    const out: EsriRow[] = [];
    let offset = 0;
    let size = NSUFR_PAGE;
    for (let guard = 0; guard < 200; guard++) {
        const url = FAA_ARCGIS + service + '/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326'
            + '&geometryPrecision=5&maxAllowableOffset=0.0001&orderByFields=OBJECTID'
            + `&resultOffset=${offset}&resultRecordCount=${size}&f=json`;
        let page: EsriPage;
        try {
            page = await fetchJson<EsriPage>(url, {});
        } catch (err) {
            if (tooLarge(err) && size > 1) {
                size = Math.floor(size / 2);
                continue;
            }
            throw err;
        }
        if (page.error) throw new Error(page.error.message || 'FAA service returned an error');
        const got = page.features || [];
        out.push(...got);
        offset += got.length;
        if (!got.length || !page.exceededTransferLimit) return out;
        size = NSUFR_PAGE;
    }
    return out;
}

let nsufrCache: Timed<NsufrFeature[]> | undefined;

/** Every National Security UAS Flight Restriction (full-time, part-time and pending), from the FAA. */
export async function loadNsufr(): Promise<NsufrFeature[]> {
    if (nsufrCache && Date.now() - nsufrCache.at < 3600_000) return nsufrCache.value;
    try {
        const parts = await Promise.all(NSUFR_SOURCES.map(async (src) => {
            const rows = await esriAll(src.service);
            return rows.map((f): NsufrFeature => ({
                id: `${src.prefix}:${f.attributes?.OBJECTID ?? ''}`,
                status: src.status,
                attributes: f.attributes || {},
                geometry: f.geometry
            }));
        }));
        const value = parts.flat();
        nsufrCache = { at: Date.now(), value };
        return value;
    } catch (err) {
        if (nsufrCache) return nsufrCache.value;
        throw err;
    }
}
