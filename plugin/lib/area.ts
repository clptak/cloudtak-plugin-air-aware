/**
 * The optional polygon flight area: validation of drawn and picked shapes, and the ring sent to
 * the land services. No imports with side effects, so it runs outside CloudTAK too.
 */
export type LL = [number, number];

export const MAX_CORNERS = 50;
export const MIN_CORNERS = 3;
/** Above this many corners a picked shape is queried by its convex hull: 1000 corners (about 30 KB) stays well inside request limits. */
export const MAX_QUERY_CORNERS = 1000;

const same = (a: LL, b: LL): boolean => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;

/** Corners without repeats of the neighbour or a closing copy of the first. */
export function corners(points: ReadonlyArray<ReadonlyArray<number>>): LL[] {
    const out: LL[] = [];
    for (const p of points) {
        const q: LL = [Number(p[0]), Number(p[1])];
        if (!Number.isFinite(q[0]) || !Number.isFinite(q[1])) continue;
        if (!out.length || !same(out[out.length - 1], q)) out.push(q);
    }
    if (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
    return out;
}

export function closed(c: LL[]): LL[] {
    return [...c, c[0]];
}

const cross = (o: LL, a: LL, b: LL): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

const onSegment = (p: LL, a: LL, b: LL): boolean =>
    Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

function segmentsCross(a: LL, b: LL, c: LL, d: LL): boolean {
    const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    return (d1 === 0 && onSegment(a, c, d)) || (d2 === 0 && onSegment(b, c, d))
        || (d3 === 0 && onSegment(c, a, b)) || (d4 === 0 && onSegment(d, a, b));
}

export function selfCrosses(c: LL[]): boolean {
    const n = c.length;
    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            // Neighbouring edges share a corner by design.
            if (j === i + 1 || (i === 0 && j === n - 1)) continue;
            if (segmentsCross(c[i], c[(i + 1) % n], c[j], c[(j + 1) % n])) return true;
        }
    }
    return false;
}

/** Why a drawn polygon cannot be used; undefined when it can. */
export function drawnProblem(points: LL[]): string | undefined {
    const c = corners(points);
    if (c.length < MIN_CORNERS) return `A flight area needs at least ${MIN_CORNERS} corners.`;
    if (c.length > MAX_CORNERS) return `A flight area can have at most ${MAX_CORNERS} corners.`;
    if (c.every((p) => Math.abs(cross(c[0], c[1], p)) < 1e-12)) return 'The corners are in a straight line.';
    if (selfCrosses(c)) return 'The outline crosses itself. Undo and tap the corners in order around the area.';
    return undefined;
}

/**
 * The corners of a picked shape: the outer ring of a Polygon. Holes are ignored, which can only
 * over-report. Anything else is not a flight area.
 */
export function shapeCorners(geometry: { type?: string; coordinates?: unknown } | null | undefined): LL[] | undefined {
    if (geometry?.type !== 'Polygon') return undefined;
    const outer = (geometry.coordinates as number[][][] | undefined)?.[0];
    if (!Array.isArray(outer)) return undefined;
    const c = corners(outer);
    return c.length >= MIN_CORNERS ? c : undefined;
}

export function convexHull(points: LL[]): LL[] {
    const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const half = (list: LL[]): LL[] => {
        const h: LL[] = [];
        for (const q of list) {
            while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
            h.push(q);
        }
        h.pop();
        return h;
    };
    return [...half(p), ...half([...p].reverse())];
}

function envelope(points: LL[]): LL[] {
    const x = points.map((p) => p[0]), y = points.map((p) => p[1]);
    const w = x.reduce((a, b) => Math.min(a, b)), e = x.reduce((a, b) => Math.max(a, b));
    const s = y.reduce((a, b) => Math.min(a, b)), n = y.reduce((a, b) => Math.max(a, b));
    return [[w, s], [e, s], [e, n], [w, n]];
}

const clockwise = (c: LL[]): boolean => c.reduce((sum, p, i) => {
    const q = c[(i + 1) % c.length];
    return sum + (q[0] - p[0]) * (q[1] + p[1]);
}, 0) > 0;

/**
 * The closed, clockwise (Esri outer ring) ring to query. A very detailed outline is replaced by
 * one that covers it, which can over-report but not miss.
 */
export function queryRing(points: LL[]): { ring: LL[]; simplified: boolean } {
    let c = corners(points);
    let simplified = false;
    if (c.length > MAX_QUERY_CORNERS) {
        c = convexHull(c);
        if (c.length > MAX_QUERY_CORNERS) c = envelope(c);
        simplified = true;
    }
    const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;
    c = c.map((p): LL => [r6(p[0]), r6(p[1])]);
    if (!clockwise(c)) c.reverse();
    return { ring: closed(c), simplified };
}

/** Shortest distance from a point to the polygon, m; 0 when the point is inside. Flat-earth, fine at flight ranges. */
export function nearestM(point: LL, points: LL[]): number {
    const kx = 111_320 * Math.cos(point[1] * Math.PI / 180), ky = 110_540;
    const c = corners(points).map((p): LL => [(p[0] - point[0]) * kx, (p[1] - point[1]) * ky]);
    let inside = false;
    let best = Infinity;
    for (let i = 0; i < c.length; i++) {
        const a = c[i], b = c[(i + 1) % c.length];
        if ((a[1] > 0) !== (b[1] > 0) && a[0] + (b[0] - a[0]) * -a[1] / (b[1] - a[1]) > 0) inside = !inside;
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const len = dx * dx + dy * dy;
        const t = len ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / len)) : 0;
        best = Math.min(best, Math.hypot(a[0] + t * dx, a[1] + t * dy));
    }
    return inside ? 0 : best;
}
