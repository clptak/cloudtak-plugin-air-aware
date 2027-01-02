<template>
    <section v-if='f'>
        <div class='aa-frat-head'>
            <IconGauge
                :size='18'
                stroke='1.5'
            />
            Flight Risk Assessment (FRAT)
            <span
                class='aa-frat-badge ms-auto'
                :class='`aa-frat-${f.level}`'
            >{{ f.score }} · {{ LEVELS[f.level] }}</span>
        </div>
        <div class='aa-frat-note'>
            Low under {{ f.thresholds.mediumAt }}, medium {{ f.thresholds.mediumAt }} to {{ f.thresholds.highAt - 1 }}, high {{ f.thresholds.highAt }} and over.
            <template v-if='f.level === "high"'>
                High risk is out of limits: mitigate, or record who accepted the risk in the pilot note.
            </template>
        </div>

        <div class='aa-frat-group'>
            From the plan and weather
        </div>
        <div
            v-for='i in autoItems'
            :key='i.key'
            class='aa-frat-row aa-frat-row-on'
        >
            <span class='aa-frat-pts'>+{{ i.points }}</span>
            <span>{{ i.label }}</span>
        </div>
        <div
            v-if='!autoItems.length'
            class='aa-frat-note'
        >
            {{ state.plan.result ? 'Nothing scored.' : 'Scored once the plan is computed.' }}
        </div>

        <template
            v-for='g in GROUPS'
            :key='g'
        >
            <div class='aa-frat-group'>
                {{ FRAT_GROUPS[g] }}
            </div>
            <label
                v-for='q in questions(g)'
                :key='q.key'
                class='aa-frat-row m-0'
                :class='{ "aa-frat-row-on": checked.has(q.key) }'
            >
                <input
                    class='form-check-input flex-shrink-0 m-0'
                    type='checkbox'
                    :checked='checked.has(q.key)'
                    @change='toggle(q.key, ($event.target as HTMLInputElement).checked)'
                >
                <span class='aa-frat-pts'>+{{ q.points }}</span>
                <span>{{ q.label }}</span>
            </label>
        </template>

        <label class='d-flex align-items-start gap-3 mt-2 mb-0'>
            <span class='form-switch flex-shrink-0'>
                <input
                    v-model='state.plan.frat.reviewed'
                    class='form-check-input aa-frat-switch'
                    type='checkbox'
                >
            </span>
            <span>I have answered every question above (ticked means it applies)</span>
        </label>
        <div
            v-if='!f.reviewed'
            class='aa-frat-note text-warning'
        >
            Until the questions are reviewed, the FRAT is a caution.
        </div>
    </section>
</template>

<script setup lang='ts'>
import { computed } from 'vue';
import { IconGauge } from '@tabler/icons-vue';
import { state } from './store.ts';
import { frat } from './risk.ts';
import { FRAT_GROUPS, FRAT_QUESTIONS, type FratGroup, type FratLevel } from './frat.ts';

const LEVELS: Record<FratLevel, string> = { low: 'Low', medium: 'Medium', high: 'High' };
const GROUPS: FratGroup[] = ['pilot', 'aircraft', 'environment', 'external'];

const f = frat;
const autoItems = computed(() => f.value?.items.filter((i) => i.auto) ?? []);
const checked = computed(() => new Set(state.plan.frat.checked));

function questions(g: FratGroup) {
    return FRAT_QUESTIONS.filter((q) => q.group === g);
}

function toggle(key: string, on: boolean): void {
    const rest = state.plan.frat.checked.filter((k) => k !== key);
    state.plan.frat.checked = on ? [...rest, key] : rest;
}
</script>

<style scoped>
.aa-frat-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 700;
    margin-bottom: 6px;
}
.aa-frat-badge {
    padding: 2px 8px;
    border-radius: 4px;
    font-size: 0.75rem;
    text-transform: uppercase;
    white-space: nowrap;
}
.aa-frat-low { background: #2f9e44; color: #fff; }
.aa-frat-medium { background: #ffb300; color: #000; }
.aa-frat-high { background: #e01b24; color: #fff; }
.aa-frat-group {
    font-weight: 600;
    font-size: 0.8rem;
    margin-top: 8px;
}
.aa-frat-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 4px 6px;
    font-size: 0.8rem;
    border-bottom: 1px solid rgba(127, 127, 127, 0.15);
    cursor: pointer;
}
.aa-frat-row-on { background: rgba(255, 179, 0, 0.15); }
.aa-frat-pts {
    flex: 0 0 2em;
    font-weight: 700;
    text-align: right;
}
.aa-frat-note {
    font-size: 0.8rem;
    color: var(--tblr-secondary, #9aa0ac);
    margin: 4px 0;
}
.aa-frat-switch {
    width: 2.4em !important;
    height: 1.3em;
    margin: 0.1em 0 0 0 !important;
    float: none !important;
    cursor: pointer;
}
@media (pointer: coarse) {
    .aa-frat-row { min-height: 44px; align-items: center; }
}
</style>
