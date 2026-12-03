/**
 * Choosing a polygon flight area on the map: tapping an existing shape, or drawing corners.
 * The shape is copied into the plan; later edits to it do not follow.
 */
import type { Map as MLMap, MapMouseEvent } from 'maplibre-gl';
import { corners, drawnProblem, MAX_CORNERS, shapeCorners, type LL } from './area.ts';
import { hostStore } from './host.ts';
import { runtime } from './runtime.ts';
import { state, type AreaShape } from './store.ts';

/** Pixels around a tap that still count as touching a shape's edge. */
const TOLERANCE = 6;

interface CotLike {
    geometry?: { type?: string; coordinates?: unknown };
    properties?: { callsign?: string };
}

interface MapStoreLike {
    worker: { db: { get(id: string, opts: { mission: boolean }): Promise<CotLike | undefined> } };
    radial?: { mode?: unknown; cot?: unknown };
    select?: { feats?: unknown[] };
}

/**
 * CloudTAK's own click handler opens its radial menu or chooser for any marker or shape
 * tapped. While Air Aware is taking taps for the flight area, close it again.
 */
function closeCoreMenu(): void {
    const close = (): void => {
        try {
            const s = hostStore<MapStoreLike>('cloudtak');
            if (s.radial) {
                s.radial.mode = undefined;
                s.radial.cot = undefined;
            }
            if (s.select?.feats?.length) s.select.feats = [];
        } catch {
            // No host store: nothing was opened that we can close.
        }
    };
    // Core's handler is asynchronous and slower on a phone: keep closing for a moment.
    for (let ms = 0; ms <= 1500; ms += 100) setTimeout(close, ms);
}

function cursor(value: string): void {
    if (runtime.map) runtime.map.getCanvas().style.cursor = value;
}

/** Double-tap zoom is off while drawing, so quick corner taps do not zoom the map. */
let zoomWasOn = false;
function doubleTapZoom(on: boolean): void {
    const z = runtime.map?.doubleClickZoom;
    if (!z) return;
    if (!on) {
        zoomWasOn = zoomWasOn || z.isEnabled();
        z.disable();
    } else if (zoomWasOn) {
        zoomWasOn = false;
        z.enable();
    }
}

export function resetPicking(): void {
    state.plan.picking = false;
    state.plan.draft = [];
    state.plan.choices = undefined;
    state.plan.pickNote = undefined;
    cursor('');
    doubleTapZoom(true);
}

export function startAreaPick(mode: 'shape' | 'draw'): void {
    resetPicking();
    state.plan.picking = mode;
    cursor('crosshair');
    if (mode === 'draw') doubleTapZoom(false);
}

/** Make a polygon the flight area; it replaces the target. */
export function useArea(shape: AreaShape): void {
    resetPicking();
    state.plan.target = undefined;
    state.plan.result = undefined;
    state.plan.areaShape = shape;
}

/** Back to choosing between a target and a polygon. */
export function dropArea(): void {
    resetPicking();
    state.plan.target = undefined;
    state.plan.areaShape = undefined;
    state.plan.result = undefined;
}

export function addCorner(p: LL): void {
    if (state.plan.draft.length >= MAX_CORNERS) {
        state.plan.pickNote = `A flight area can have at most ${MAX_CORNERS} corners.`;
        return;
    }
    state.plan.draft = [...state.plan.draft, p];
    state.plan.pickNote = undefined;
}

export function undoCorner(): void {
    state.plan.draft = state.plan.draft.slice(0, -1);
    state.plan.pickNote = undefined;
}

export function finishDrawing(): void {
    const problem = drawnProblem(state.plan.draft);
    if (problem) {
        state.plan.pickNote = problem;
        return;
    }
    useArea({ source: 'drawn', corners: corners(state.plan.draft) });
}

async function tapShape(map: MLMap, e: MapMouseEvent): Promise<void> {
    const { x, y } = e.point;
    const hits = map.queryRenderedFeatures([[x - TOLERANCE, y - TOLERANCE], [x + TOLERANCE, y + TOLERANCE]]);
    // The rendered geometry is clipped to map tiles: only the id is used, and the shape is read whole.
    const ids = [...new Set(hits.map((h) => String(h.properties?.id || h.id || '')).filter((id) => id !== ''))];
    const found: AreaShape[] = [];
    try {
        const { db } = hostStore<MapStoreLike>('cloudtak').worker;
        for (const id of ids) {
            const cot = await db.get(id, { mission: true });
            const c = shapeCorners(cot?.geometry);
            if (c) found.push({ source: 'shape', id, name: cot?.properties?.callsign || 'Unnamed shape', corners: c });
        }
    } catch (err) {
        state.plan.pickNote = `The shape could not be read: ${err instanceof Error ? err.message : String(err)}`;
        return;
    }
    // The pick may have been cancelled while the shapes were read.
    if (state.plan.picking !== 'shape') return;
    if (!found.length) {
        state.plan.pickNote = 'No polygon shape there. Tap inside a shape or on its edge.';
    } else if (found.length === 1) {
        useArea(found[0]);
    } else {
        resetPicking();
        state.plan.choices = found;
    }
}

/** A map tap while picking a flight area. */
export function areaClick(map: MLMap, e: MapMouseEvent): void {
    if (state.plan.picking === 'draw') addCorner([e.lngLat.lng, e.lngLat.lat]);
    else if (state.plan.picking === 'shape') void tapShape(map, e);
    closeCoreMenu();
}
