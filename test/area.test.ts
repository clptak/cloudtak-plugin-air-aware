import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corners, drawnProblem, MAX_QUERY_CORNERS, nearestM, queryRing, shapeCorners, type LL } from '../plugin/lib/area.ts';
import { assess, SEEK_TEXT } from '../plugin/lib/land.ts';

const square: LL[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
const circle = (n: number): LL[] => Array.from({ length: n }, (_, i): LL => [Math.cos(i * 2 * Math.PI / n), Math.sin(i * 2 * Math.PI / n)]);

test('drawn polygons need 3 to 50 corners and no crossing', () => {
    assert.equal(drawnProblem(square), undefined);
    assert.match(drawnProblem(square.slice(0, 2))!, /at least 3/);
    assert.match(drawnProblem(circle(51))!, /at most 50/);
    assert.equal(drawnProblem(circle(50)), undefined);
    assert.match(drawnProblem([[0, 0], [1, 1], [1, 0], [0, 1]])!, /crosses itself/);
    assert.match(drawnProblem([[0, 0], [1, 1], [2, 2]])!, /straight line/);
});

test('repeated and closing corners are dropped', () => {
    assert.equal(corners([...square, square[0]]).length, 4);
    assert.equal(corners([[0, 0], [0, 0], [1, 0], [1, 1]]).length, 3);
});

test('only polygons can be picked, outer ring only', () => {
    assert.equal(shapeCorners({ type: 'LineString', coordinates: square }), undefined);
    assert.equal(shapeCorners({ type: 'Point', coordinates: [0, 0] }), undefined);
    assert.equal(shapeCorners({ type: 'Polygon', coordinates: [[...square, square[0]], [[0.4, 0.4], [0.5, 0.4], [0.5, 0.5]]] })!.length, 4);
});

test('the query ring is closed, clockwise, and only simplified when very detailed', () => {
    const q = queryRing(square);
    assert.deepEqual(q.ring[0], q.ring.at(-1));
    assert.deepEqual(q.ring.slice(0, 4), [...square].reverse());
    assert.equal(q.simplified, false);
    const big = queryRing(circle(MAX_QUERY_CORNERS + 10));
    assert.equal(big.simplified, true);
    assert.ok(big.ring.length <= MAX_QUERY_CORNERS + 1);
});

test('over an area, wilderness comes first and warning managers are still raised', () => {
    const a = assess({
        sma: [{ code: 'BLM', unit: null, state: null }, { code: 'BIA', unit: null, state: null }, { code: 'BIA', unit: null, state: null }],
        wilderness: [{ name: 'Kachina Peaks Wilderness', agency: 'FS', state: null, url: null }],
        failed: {}
    }, 'area');
    assert.equal(a.warnings.length, 2);
    assert.match(a.warnings[0], /^Wilderness in the flight area/);
    assert.ok(a.warnings[1].includes('Tribal land') && a.warnings[1].endsWith(SEEK_TEXT));
    assert.equal(a.rows.filter((r) => r.label === 'Land manager').length, 2);
});

test('distance from Home to a polygon is 0 inside and to the nearest edge outside', () => {
    const c: LL[] = [[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01]];
    assert.equal(nearestM([0.005, 0.005], c), 0);
    assert.ok(Math.abs(nearestM([0.02, 0.005], c) - 1113.2) < 1);
});
