import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFeatures, buildReport } from '../plugin/lib/preflight.ts';
import type { PlanGeometry } from '../plugin/lib/planner.ts';
import type { PlanResult, Settings } from '../plugin/lib/store.ts';
import { DEFAULT_WX_LIMITS } from '../plugin/lib/wx.ts';

const ring = [[-112, 36], [-111.99, 36], [-111.99, 36.01], [-112, 36]];
const geometry = { kind: 'polygon', home: [-112.01, 36], polygon: { type: 'Polygon', coordinates: [ring] } } as unknown as PlanGeometry;

test('a polygon plan sends Home, range, area and grid only', () => {
    const features = buildFeatures({
        at: new Date(0), geometry, range: { type: 'Polygon', coordinates: [ring] },
        colors: { plan: '#000', target: '#111' }, altitudeFt: 200, report: 'r',
        grid: [{ ceilingFt: 100, airport: 'X', color: '#222', inFlight: true, ring }]
    });
    assert.deepEqual(features.map((f) => String(f.properties.callsign).replace(/ \d\d:\d\d$/, '')),
        ['UAS Home', 'UAS Operating Range', 'UAS Flight Area', 'UAS Grid 100 ft']);
    assert.ok(features[2].heightM! > 0);
});

test('a polygon report describes the area and says transit was not checked', () => {
    const fmt = {
        temp: String, delta: String, speed: String, vis: String, height: (n: number) => `${n} ft`,
        dist: (n: number) => `${n} ft`, rel: (n: number | undefined) => String(n)
    };
    const result = {
        terrain: 'none', maxReachFt: 3000, altitudeAgl: 200, allowedMaxAgl: 400, transitMin: 1.5,
        polygon: { source: 'shape', name: 'Search A', corners: 3, nearestFt: 900 },
        areaLand: { summary: 'Land manager: Tribal land', simplified: false },
        uasCells: [], obstacles: [], obstaclesAbove: 0, tfrs: [], nsufr: [], airspace: [], sua: [], notams: [], warnings: []
    } as unknown as PlanResult;
    const text = buildReport({
        at: new Date(0), home: { lon: -112.01, lat: 36 }, result,
        settings: { radiusFt: 2640, standoffFt: 500, corridorFt: 250, weather: DEFAULT_WX_LIMITS } as unknown as Settings,
        weather: { checks: [], edited: false }, format: fmt
    });
    assert.ok(text.includes('from shape "Search A", 3 corners'));
    assert.ok(text.includes('NOT checked'));
    assert.ok(text.includes('Land management in the flight area: Land manager: Tribal land'));
    assert.ok(!text.includes('Target:') && !text.includes('Standoff:'));
});
