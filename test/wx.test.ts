import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WX_LIMITS, evaluate } from '../plugin/lib/wx.ts';

const f = { temp: String, delta: String, speed: String, vis: String, height: String };
const spread = (tempF: number) => evaluate({ tempF, dewF: tempF - 2 }, DEFAULT_WX_LIMITS, f, {})
    .find((c) => c.key === 'spread')!;

test('a low spread is only ever a caution', () => {
    for (const t of [-10, 29.9, 30, 38, 70]) assert.equal(spread(t).level, 'warn', String(t));
});

test('a low spread reads as icing risk only below 30°F', () => {
    assert.ok(spread(29.9).note!.includes('icing risk'));
    assert.ok(spread(30).note!.includes('fog or moisture risk'));
});
