/**
 * Writing the pre-flight record to a Data Sync. Plain REST plus CloudTAK's local
 * subscription table, so it works compiled in and as a runtime bundle.
 */
import type { Feature, FeatureCollection } from 'geojson';
import { apiFetch, hostStore } from './host.ts';
import { heightFromRemarks, type PreflightFeature } from './preflight.ts';

/** Small batches keep each confirmed submit inside its time limit (the route accepts 100). */
const SUBMIT_BATCH = 25;
const FILE_BATCH = 100;
/** The optional server route (server/plugin-air-aware.ts). */
const SERVER_ROUTE = '/api/plugin/air-aware';

export interface Mission {
    guid: string;
    name: string;
    /** Needed for password-protected missions. */
    token?: string;
}

interface SubscriptionRow {
    guid: string;
    name: string;
    subscribed: boolean;
    token?: string;
    role?: { permissions?: string[] };
}

/** CloudTAK's local database, opened read-only and closed again so it never blocks an upgrade. */
function table<T>(name: string): Promise<T[]> {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open('CloudTAK');
        const fail = (): void => reject(new Error('CloudTAK\'s Data Sync data could not be read'));
        // Only fires when the database does not exist: never create CloudTAK's database here.
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = fail;
        open.onsuccess = () => {
            const db = open.result;
            try {
                const req = db.transaction(name, 'readonly').objectStore(name).getAll();
                req.onsuccess = () => { db.close(); resolve(req.result as T[]); };
                req.onerror = () => { db.close(); fail(); };
            } catch {
                db.close();
                fail();
            }
        };
    });
}

/** Subscribed Data Syncs this user may write to, by name. */
export async function writableMissions(): Promise<Mission[]> {
    return (await table<SubscriptionRow>('subscription'))
        .filter((s) => s.subscribed && s.role?.permissions?.includes('MISSION_WRITE'))
        .map((s) => ({ guid: s.guid, name: s.name, token: s.token }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/** The mission CloudTAK is currently writing new objects to, if any. */
export function activeMissionGuid(): string | undefined {
    try {
        return hostStore<{ mission?: { guid?: string } }>('cloudtak').mission?.guid;
    } catch {
        return undefined;
    }
}

const base = (m: Mission): string => `/api/marti/missions/${encodeURIComponent(m.guid)}`;
const headers = (m: Mission): Record<string, string> => m.token ? { MissionAuthorization: m.token } : {};

/** Layer responses may be the layer or wrapped in `data` once or twice. */
function layerUid(res: unknown): string | undefined {
    let cur = res;
    for (let i = 0; i < 3; i++) {
        if (!cur || typeof cur !== 'object') return undefined;
        const obj = cur as { uid?: unknown; data?: unknown };
        if (typeof obj.uid === 'string') return obj.uid;
        cur = obj.data;
    }
    return undefined;
}

/**
 * One batch through the plugin's route, which keeps the 3D heights. A server without that
 * route answers 404: CloudTAK's own route then takes the objects, without height.
 */
async function submit(m: Mission, batch: PreflightFeature[], flat: boolean): Promise<{ uids: string[]; flat: boolean }> {
    const heights: Record<string, number> = {};
    const features = batch.map(({ heightM, ...feature }) => {
        if (heightM !== undefined) heights[feature.id] = heightM;
        return feature;
    });
    // The server answers only once TAK Server confirms every object, which can be slow.
    const opts = { method: 'PUT', headers: headers(m), timeout: 120_000 };

    if (!flat) {
        const res = await apiFetch(`${SERVER_ROUTE}/mission/${encodeURIComponent(m.guid)}/cot`, {
            ...opts, body: { features, heights }, raw: true
        });
        if (res.status !== 404) {
            const json = await res.json().catch(() => ({})) as { uids?: string[]; message?: string };
            if (!res.ok || !Array.isArray(json.uids)) throw new Error(json.message || `Status Code: ${res.status}`);
            return { uids: json.uids, flat: false };
        }
    }

    const res = await apiFetch(`${base(m)}/cot`, { ...opts, body: { features } }) as { uids?: string[] };
    if (!Array.isArray(res?.uids)) throw new Error('The server did not confirm the map objects');
    return { uids: res.uids, flat: true };
}

/**
 * Put the objects in the mission and file them under a folder. Resolves a warning when
 * the objects arrived but could not be filed.
 */
export async function sendObjects(m: Mission, features: PreflightFeature[], folder: string): Promise<string | undefined> {
    const uids: string[] = [];
    let flat = false;
    for (let i = 0; i < features.length; i += SUBMIT_BATCH) {
        const batch = features.slice(i, i + SUBMIT_BATCH);
        const res = await submit(m, batch, flat);
        flat = res.flat;
        uids.push(...res.uids);
    }
    const notes = flat ? ['Objects were sent flat: the server does not have this version of the Air Aware route.'] : [];

    try {
        const created = layerUid(await apiFetch(`${base(m)}/layer`, {
            method: 'POST', headers: headers(m), body: { name: folder, type: 'UID' }
        }));
        if (!created) throw new Error('no folder was returned');
        for (let i = 0; i < uids.length; i += FILE_BATCH) {
            await apiFetch(`${base(m)}/layer/${encodeURIComponent(created)}/cot`, {
                method: 'PUT', headers: headers(m), body: { uids: uids.slice(i, i + FILE_BATCH) }
            });
        }
    } catch (err) {
        notes.push(`Objects were sent but not filed into a folder: ${err instanceof Error ? err.message : String(err)}`);
    }
    return notes.join(' ') || undefined;
}

export async function sendLog(m: Mission, content: string, at: Date): Promise<void> {
    await apiFetch(`${base(m)}/log`, {
        method: 'POST',
        headers: headers(m),
        body: { dtg: at.toISOString(), content, keywords: ['uas', 'preflight'] }
    });
}

/** Show the new content on this device now; other subscribers get it from TAK Server. */
export async function refreshMission(guid: string): Promise<void> {
    try {
        const map = hostStore<{ loadMission?: (g: string, o: { reload: boolean }) => Promise<unknown> }>('cloudtak');
        await map.loadMission?.(guid, { reload: true });
    } catch (err) {
        console.warn('[air-aware] sent, but the local mission refresh failed', err);
    }
}

interface FeatureRow {
    mission: string;
    deleted?: boolean;
    properties?: { remarks?: string; stroke?: string; fill?: string };
    geometry?: { type: string; coordinates: number[][][] };
}

/** The active mission's pre-flight shapes that carry a height, for the 3D view. */
export async function missionVolumes(): Promise<FeatureCollection> {
    const guid = activeMissionGuid();
    const rows = guid ? await table<FeatureRow>('subscription_feature') : [];
    const features: Feature[] = [];
    for (const row of rows) {
        const topM = heightFromRemarks(row.properties?.remarks);
        if (row.mission !== guid || row.deleted || topM === undefined || row.geometry?.type !== 'Polygon') continue;
        features.push({
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: row.geometry.coordinates },
            properties: { topM, color: row.properties?.fill || row.properties?.stroke || '#00bcd4' }
        });
    }
    return { type: 'FeatureCollection', features };
}
