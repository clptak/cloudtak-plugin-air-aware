<template>
    <section>
        <div class='aa-pf-head'>
            <IconClipboardCheck
                :size='18'
                stroke='1.5'
            />
            Pre-Flight Record
        </div>

        <div
            v-if='listError'
            class='aa-pf-note text-warning'
        >
            {{ listError }}
        </div>
        <div
            v-else-if='loaded && !missions.length'
            class='aa-pf-note'
        >
            Subscribe to a Data Sync you can write to, then open this panel again.
        </div>

        <template v-if='missions.length'>
            <label class='form-label mb-0'>Data Sync</label>
            <select
                v-model='guid'
                class='form-select'
                :disabled='sending'
                @focus='loadMissions'
            >
                <option value=''>
                    Choose…
                </option>
                <option
                    v-for='m in missions'
                    :key='m.guid'
                    :value='m.guid'
                >
                    {{ m.name }}
                </option>
            </select>

            <label class='d-flex align-items-start gap-3 mt-2 mb-0'>
                <span class='form-switch flex-shrink-0'>
                    <input
                        v-model='withObjects'
                        class='form-check-input aa-pf-switch'
                        type='checkbox'
                        :disabled='sending'
                    >
                </span>
                <span>Send the plan's map objects</span>
            </label>

            <label
                v-if='withObjects && gridCount'
                class='d-flex align-items-start gap-3 mt-2 mb-0'
            >
                <span class='form-switch flex-shrink-0'>
                    <input
                        v-model='withGrid'
                        class='form-check-input aa-pf-switch'
                        type='checkbox'
                        :disabled='sending'
                    >
                </span>
                <span>
                    Include UAS ceiling grid ({{ gridCount }} squares)
                    <span
                        v-if='gridCount > MAX_GRID'
                        class='d-block aa-pf-note'
                    >Too many for the whole range: only the flight area's squares are sent.</span>
                </span>
            </label>

            <label class='form-label mb-0 mt-2'>
                {{ status === 'ok' ? 'Pilot Note (optional)' : 'Pilot Note (required: why it is acceptable to proceed or not)' }}
            </label>
            <textarea
                v-model='note'
                class='form-control'
                rows='2'
                :disabled='sending'
            />

            <div class='d-flex gap-2 mt-2'>
                <TablerButton
                    class='btn-outline-secondary aa-pf-action flex-fill'
                    :disabled='!ready'
                    @click='togglePreview'
                >
                    {{ preview ? 'Hide Report' : 'Preview' }}
                </TablerButton>
                <TablerButton
                    class='btn-primary aa-pf-action flex-fill'
                    :disabled='!ready || sending || !guid || needsNote'
                    @click='send'
                >
                    <span
                        v-if='sending'
                        class='spinner-border spinner-border-sm me-2'
                    />
                    <IconSend
                        v-else
                        :size='18'
                        stroke='1'
                        class='me-2'
                    />
                    Send to DataSync
                </TablerButton>
            </div>
        </template>

        <div
            v-if='error'
            class='aa-pf-note text-danger'
        >
            {{ error }}
        </div>
        <div
            v-if='warning'
            class='aa-pf-note text-warning'
        >
            {{ warning }}
        </div>
        <div
            v-if='sent'
            class='aa-pf-note text-success'
        >
            {{ sent }}
        </div>

        <pre
            v-if='preview'
            class='aa-pf-report'
        >{{ preview }}</pre>
    </section>
</template>

<script setup lang='ts'>
import { computed, onMounted, ref, watch } from 'vue';
import { TablerButton } from '@tak-ps/vue-tabler';
import { IconClipboardCheck, IconSend } from '@tabler/icons-vue';
import { state } from './store.ts';
import { planGeometry } from './planner.ts';
import { circle, M_PER_FT } from './geo.ts';
import { COLORS } from './constants.ts';
import { fmtDist, fmtH, fmtRel } from './units.ts';
import { ageMin, wxChecks, wxFormat } from './weather.ts';
import { landAssessment } from './land-data.ts';
import { frat } from './risk.ts';
import { buildFeatures, buildReport, localStamp, planStatus, MAX_GRID, type PreflightFeature } from './preflight.ts';
import { activeMissionGuid, refreshMission, sendLog, sendObjects, writableMissions, type Mission } from './datasync.ts';

const missions = ref<Mission[]>([]);
const loaded = ref(false);
const listError = ref('');
const guid = ref('');
const withObjects = ref(true);
const withGrid = ref(true);
const note = ref('');
const preview = ref('');
const sending = ref(false);
const error = ref('');
const warning = ref('');
const sent = ref('');
/** Objects already delivered for a send whose log failed: a retry must not duplicate them. */
let delivered = '';
/** Objects of an unfinished send: a retry reuses their UIDs, so none appear twice. */
let pending: { key: string; features: PreflightFeature[]; folder: string } | undefined;

const gridCount = computed(() => state.plan.result?.uasGrid?.length ?? 0);

const ready = computed(() => Boolean(state.plan.result) && !state.plan.computing && !state.weather.loading && !state.land.loading);
const status = computed(() => state.plan.result ? planStatus(state.plan.result, wxChecks.value, landAssessment.value?.warnings ?? ['Land management was not checked.'], frat.value) : 'warn');
const needsNote = computed(() => status.value !== 'ok' && !note.value.trim());

// A note or preview belongs to the plan it was written for.
watch(() => [state.plan.result?.computedAt, state.plan.authNumber, JSON.stringify(state.weather.values), state.land.key, state.land.loading, frat.value?.score, frat.value?.reviewed], () => {
    preview.value = '';
    sent.value = '';
    error.value = '';
    warning.value = '';
});
watch(() => [state.plan.home?.lat, state.plan.home?.lon, state.plan.target?.lat, state.plan.target?.lon, JSON.stringify(state.plan.areaShape)], () => {
    note.value = '';
});

async function loadMissions(): Promise<void> {
    try {
        missions.value = await writableMissions();
        listError.value = '';
        if (!missions.value.some((m) => m.guid === guid.value)) {
            const active = activeMissionGuid();
            guid.value = missions.value.some((m) => m.guid === active) ? active as string : '';
        }
    } catch (err) {
        listError.value = err instanceof Error ? err.message : String(err);
    } finally {
        loaded.value = true;
    }
}
onMounted(() => { void loadMissions(); });

function report(at: Date): string {
    const { home, target, result } = state.plan;
    if (!home || (!target && !state.plan.areaShape) || !result) return '';
    const w = state.weather;
    return buildReport({
        at, home, target, result,
        settings: state.settings,
        weather: {
            checks: wxChecks.value,
            edited: w.edited,
            station: w.station?.row.icaoId,
            stationMi: w.station?.distanceMi,
            ageMin: ageMin.value,
            raw: w.station?.row.rawOb,
            error: w.error
        },
        land: landAssessment.value,
        frat: frat.value,
        authNumber: state.plan.authNumber,
        note: note.value,
        format: { ...wxFormat, dist: fmtDist, rel: fmtRel }
    });
}

function togglePreview(): void {
    preview.value = preview.value ? '' : report(new Date());
}

async function send(): Promise<void> {
    const mission = missions.value.find((m) => m.guid === guid.value);
    const geometry = planGeometry();
    const home = state.plan.home;
    if (!mission || !geometry || !home || sending.value) return;

    sending.value = true;
    error.value = '';
    warning.value = '';
    sent.value = '';
    // Everything is read before the first request, so a change mid-send cannot mix two plans.
    const at = new Date();
    const text = report(at);
    const objects = withObjects.value;
    const grid = withGrid.value ? state.plan.result?.uasGrid : undefined;
    const key = `${mission.guid} ${state.plan.result?.computedAt} ${Boolean(grid)}`;
    if (objects && delivered !== key && pending?.key !== key) {
        pending = {
            key,
            folder: `Preflight - ${localStamp(at)}:${String(at.getSeconds()).padStart(2, '0')}`,
            features: buildFeatures({
                at, geometry, grid,
                range: circle([home.lon, home.lat], state.settings.radiusFt * M_PER_FT),
                colors: { plan: COLORS.plan, target: COLORS.target },
                height: fmtH,
                altitudeFt: state.plan.result?.altitudeAgl,
                report: text
            })
        };
    }

    try {
        if (objects && delivered !== key && pending) {
            warning.value = await sendObjects(mission, pending.features, pending.folder) || '';
            delivered = key;
        }
        await sendLog(mission, text, at);
        delivered = '';
        pending = undefined;
        note.value = '';
        sent.value = `Sent to ${mission.name} at ${localStamp(at).slice(11)}.`;
        await refreshMission(mission.guid);
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const done = delivered === key
            ? 'The map objects arrived but the report did not. Send again to add the report.'
            : 'Check the mission before sending again.';
        error.value = `Send failed: ${message}. ${done}`;
    } finally {
        sending.value = false;
    }
}
</script>

<style scoped>
.aa-pf-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 700;
    margin-bottom: 6px;
}
.aa-pf-note {
    font-size: 0.8rem;
    color: var(--tblr-secondary, #9aa0ac);
    margin: 4px 0;
}
.aa-pf-report {
    font-size: 0.72rem;
    margin: 6px 0 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
.aa-pf-switch {
    width: 2.4em !important;
    height: 1.3em;
    margin: 0.1em 0 0 0 !important;
    float: none !important;
    cursor: pointer;
}
.aa-pf-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
}
@media (pointer: coarse) {
    .aa-pf-action { min-height: 44px; }
}
</style>
