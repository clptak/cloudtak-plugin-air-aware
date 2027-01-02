import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FRAT, fratStatus, scoreFrat, sunElevation, type FratInput } from '../plugin/lib/frat.ts';
import { buildReport, planStatus } from '../plugin/lib/preflight.ts';
import { DEFAULT_WX_LIMITS, evaluate } from '../plugin/lib/wx.ts';
import type { PlanResult, Settings } from '../plugin/lib/store.ts';

const f = { temp: String, delta: String, speed: String, vis: String, height: String };
const result = {
    terrain: 'map', maxReachFt: 2000, altitudeAgl: 200, allowedMaxAgl: 400, onStationMin: 12,
    uasCells: [], obstacles: [], obstaclesAbove: 0, tfrs: [], nsufr: [], airspace: [], sua: [], notams: [], warnings: []
} as unknown as PlanResult;
const calm = { sky: 'clear', windMph: 5, tempF: 60, dewF: 40, visSm: 10, noCeiling: true } as const;

function input(over: Partial<FratInput> = {}): FratInput {
    return {
        result, checks: evaluate(calm, DEFAULT_WX_LIMITS, f, { altitudeFt: 200 }), values: calm,
        limits: DEFAULT_WX_LIMITS, sunDeg: 30, radiusFt: 2640,
        answers: { checked: [], reviewed: true }, thresholds: DEFAULT_FRAT, ...over
    };
}

test('a calm day with no answers is low and within limits', () => {
    const r = scoreFrat(input());
    assert.equal(r.score, 0);
    assert.equal(fratStatus(r), 'ok');
});

test('unreviewed questions are a caution', () => {
    assert.equal(fratStatus(scoreFrat(input({ answers: { checked: [], reviewed: false } }))), 'warn');
});

test('weather out of limits and wind near its limit both score', () => {
    const values = { ...calm, windMph: 20, visSm: 1 };
    const r = scoreFrat(input({ values, checks: evaluate(values, DEFAULT_WX_LIMITS, f, {}) }));
    assert.ok(r.items.some((i) => i.key === 'wx-vis' && i.points === 5));
    assert.ok(r.items.some((i) => i.key === 'near-wind' && i.points === 2));
});

test('answers and plan findings add up to the band', () => {
    const r = scoreFrat(input({
        result: { ...result, obstaclesAbove: 1, uasCells: [{ ceilingFt: 0, airport: 'X' }] } as PlanResult,
        answers: { checked: ['imsafe', 'rest', 'battery', 'people', 'pressure'], reviewed: true },
        sunDeg: -10
    }));
    // 5+3+3+3+2 answers, obstacles 3, 0 ft grid 3, no auth 1, night 3
    assert.equal(r.score, 26);
    assert.equal(r.level, 'high');
    assert.equal(fratStatus(r), 'fail');
});

test('an emptied threshold falls back to the default', () => {
    const r = scoreFrat(input({ thresholds: { mediumAt: '' as unknown as number, highAt: 20 } }));
    assert.equal(r.level, 'low');
});

test('sun elevation: noon high, midnight below the horizon (Denver, June)', () => {
    assert.ok(sunElevation(new Date('2026-06-21T19:00:00Z'), 39.74, -104.99) > 60);
    assert.ok(sunElevation(new Date('2026-06-21T07:00:00Z'), 39.74, -104.99) < -6);
});

test('the report carries the FRAT and a high score makes the plan out of limits', () => {
    const risk = scoreFrat(input({ answers: { checked: ['imsafe', 'rest', 'currency', 'maint', 'battery', 'people'], reviewed: true } }));
    const checks = evaluate(calm, DEFAULT_WX_LIMITS, f, {});
    assert.equal(planStatus(result, checks, [], risk), 'fail');
    const text = buildReport({
        at: new Date(0), home: { lon: -105, lat: 39.7 }, target: { lon: -105.01, lat: 39.7 }, result,
        settings: { radiusFt: 2640, standoffFt: 500, corridorFt: 250, weather: DEFAULT_WX_LIMITS } as unknown as Settings,
        weather: { checks, edited: false }, land: { warnings: [], summary: '' }, frat: risk,
        format: { ...f, dist: String, rel: String }
    });
    assert.ok(text.includes('FRAT: 20 HIGH'));
    assert.ok(text.includes('RISK ASSESSMENT (FRAT)'));
    assert.ok(text.includes('+5 Illness'));
    assert.ok(text.includes('Result: OUT OF LIMITS'));
});
