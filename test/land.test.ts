import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess, classify, LAND_TABLE, needsRanger, SEEK_TEXT, WILDERNESS_TEXT } from '../plugin/lib/land.ts';
import { buildReport, planStatus } from '../plugin/lib/preflight.ts';
import type { PlanResult, Settings } from '../plugin/lib/store.ts';
import { DEFAULT_WX_LIMITS } from '../plugin/lib/wx.ts';

const WARN = ['BIA', 'NTVALL', 'NTVPIC', 'NPS', 'FWS', 'DOD', 'ARMY', 'NAVY', 'USAF', 'USMC', 'USACE'];
const LIST = ['BLM', 'USFS', 'USBR', 'ST', 'LG', 'PVT', 'UND', 'OTHFE', 'USPS', 'VA'];

test('warning codes warn, listed codes do not', () => {
    for (const c of WARN) assert.equal(classify(c).warns, true, c);
    for (const c of LIST) assert.equal(classify(c).warns, false, c);
    assert.equal(Object.values(LAND_TABLE).filter((x) => x.warns).length, WARN.length);
});

test('unknown or empty codes are listed without a warning', () => {
    assert.deepEqual(classify('ZZZ'), { label: 'ZZZ', warns: false });
    assert.equal(classify(null).warns, false);
    assert.equal(classify('nps').label, 'National Park Service');
});

test('NPS and BIA warn with the seek text', () => {
    for (const code of ['NPS', 'BIA']) {
        const a = assess({ sma: [{ code, unit: null, state: 'AZ' }], failed: {} });
        assert.equal(a.warnings.length, 1);
        assert.ok(a.warnings[0].endsWith(SEEK_TEXT));
    }
});

test('BLM lists the manager and does not warn', () => {
    const a = assess({ sma: [{ code: 'BLM', unit: null, state: 'AZ' }], failed: {} });
    assert.deepEqual(a.warnings, []);
    assert.equal(a.rows[0].value, 'Bureau of Land Management');
});

test('wilderness takes precedence over the manager warning', () => {
    const a = assess({
        sma: [{ code: 'NPS', unit: null, state: 'AZ' }],
        wilderness: [{ name: 'Kachina Peaks Wilderness', agency: 'FS', state: 'AZ', url: null }],
        failed: {}
    });
    assert.equal(a.warnings.length, 1);
    assert.ok(a.warnings[0].includes('Kachina Peaks Wilderness (FS)'));
    assert.ok(a.warnings[0].includes(WILDERNESS_TEXT));
    assert.ok(a.rows.some((r) => r.label === 'Land manager'));
});

test('wilderness over USFS: warns even though USFS alone would not', () => {
    const a = assess({
        sma: [{ code: 'USFS', unit: null, state: 'AZ' }],
        wilderness: [{ name: 'Kachina Peaks', agency: 'FS', state: 'AZ', url: null }],
        failed: {}
    });
    assert.equal(a.warnings.length, 1);
    assert.ok(a.warnings[0].includes('Kachina Peaks Wilderness'));
});

test('a failed service is never read as clear', () => {
    const a = assess({ sma: [{ code: 'BLM', unit: null, state: 'AZ' }], failed: { wilderness: 'Upstream answered 500' } });
    assert.equal(a.warnings.length, 1);
    assert.ok(a.warnings[0].includes('could not be read'));
    assert.ok(a.rows.some((r) => r.value === 'Could not be read'));
});

test('a failed ranger district does not raise a caution but is reported', () => {
    const a = assess({ sma: [{ code: 'BLM', unit: null, state: 'AZ' }], wilderness: [], failed: { ranger: 'timeout' } });
    assert.deepEqual(a.warnings, []);
    assert.ok(a.summary.includes('ranger district: could not be read'));
});

test('ranger district is named', () => {
    const a = assess({
        sma: [{ code: 'USFS', unit: null, state: 'AZ' }], wilderness: [],
        ranger: [{ forest: 'Coconino National Forest', district: 'Flagstaff Ranger District' }], failed: {}
    });
    assert.ok(a.summary.includes('Flagstaff Ranger District, Coconino National Forest'));
});

const result = {
    computedAt: 'x', terrain: 'none', samples: 0, targetDistanceFt: 1000, targetBearing: 90,
    standoffDistanceFt: 500, maxReachFt: 1000, capFt: 400, altitudeAgl: 200, allowedMaxAgl: 400,
    uasCells: [], uasGrid: [], obstacles: [], obstaclesAbove: 0, tfrs: [], nsufr: [], airspace: [],
    sua: [], notams: [], warnings: []
} as unknown as PlanResult;
const wxOk = [{ key: 'wind', label: 'Wind', level: 'ok', value: '5' }] as never;

test('land warnings make the plan a caution, never out of limits', () => {
    assert.equal(planStatus(result, wxOk, []), 'ok');
    assert.equal(planStatus(result, wxOk, ['x']), 'warn');
});

test('report carries the land line and flags land warnings', () => {
    const land = assess({ sma: [{ code: 'NPS', unit: null, state: 'AZ' }], wilderness: [], failed: {} });
    const fmt = {
        temp: String, delta: String, speed: String, vis: String, height: (n: number) => `${n} ft`,
        dist: (n: number) => `${n} ft`, rel: (n: number | undefined) => String(n)
    };
    const text = buildReport({
        at: new Date(0), home: { lon: -112, lat: 36 }, target: { lon: -112, lat: 36.01 }, result,
        settings: { radiusFt: 2640, standoffFt: 500, corridorFt: 250, weather: DEFAULT_WX_LIMITS } as unknown as Settings,
        weather: { checks: wxOk, edited: false }, land, format: fmt
    });
    assert.ok(text.includes('Result: CAUTION'));
    assert.ok(text.includes('FLAGGED'));
    assert.ok(text.includes(SEEK_TEXT));
    assert.ok(text.includes('Land management at Home: Land manager: National Park Service'));
});

test('report without a land lookup says it was not checked', () => {
    const fmt = {
        temp: String, delta: String, speed: String, vis: String, height: (n: number) => `${n} ft`,
        dist: (n: number) => `${n} ft`, rel: (n: number | undefined) => String(n)
    };
    const text = buildReport({
        at: new Date(0), home: { lon: -112, lat: 36 }, target: { lon: -112, lat: 36.01 }, result,
        settings: { radiusFt: 2640, standoffFt: 500, corridorFt: 250, weather: DEFAULT_WX_LIMITS } as unknown as Settings,
        weather: { checks: wxOk, edited: false }, format: fmt
    });
    assert.ok(text.includes('Land management was not checked.'));
    assert.ok(text.includes('Land management at Home: not checked'));
});

test('the ranger district is looked up only on Forest Service land', () => {
    const hit = (code: string | null) => ({ code, unit: null, state: null });
    assert.equal(needsRanger([hit('USFS')]), true);
    assert.equal(needsRanger([hit('BIA'), hit('usfs')]), true);
    assert.equal(needsRanger([hit('BIA'), hit('USDA'), hit(null)]), false);
    assert.equal(needsRanger([]), false);
    assert.equal(needsRanger(undefined), false);
});
