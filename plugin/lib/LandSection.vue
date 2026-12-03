<template>
    <section>
        <div class='aa-land-head'>
            <IconTrees
                :size='18'
                stroke='1.5'
            />
            Land Management at Home
            <span
                v-if='l.loading'
                class='spinner-border spinner-border-sm'
            />
            <span
                v-if='a'
                class='aa-land-badge ms-auto'
                :class='a.warnings.length ? "aa-land-warn" : "aa-land-ok"'
            >{{ a.warnings.length ? 'Caution' : 'Listed' }}</span>
        </div>

        <div
            v-for='(row, i) in a?.rows ?? []'
            :key='i'
            class='aa-land-row'
            :class='`aa-land-row-${row.level}`'
        >
            <component
                :is='row.level === "warn" ? IconAlertTriangle : IconCircleCheck'
                :size='16'
                class='flex-shrink-0 aa-land-icon'
            />
            <span class='aa-land-label'>{{ row.label }}</span>
            <span class='aa-land-value'>
                <b>{{ row.value }}</b>
                <span
                    v-if='row.note'
                    class='d-block'
                >{{ row.note }}</span>
            </span>
        </div>

        <div
            v-for='(w, i) in a?.warnings ?? []'
            :key='`w${i}`'
            class='aa-land-note text-warning'
        >
            {{ w }}
        </div>

        <TablerButton
            class='btn-outline-primary aa-land-action w-100 mt-2'
            title='Read the land manager at Home again'
            :disabled='l.loading'
            @click='loadLand(true)'
        >
            <IconRefresh
                :size='18'
                stroke='1'
                class='me-2'
            />
            Refresh
        </TablerButton>

        <div class='aa-land-note'>
            The land manager is who manages the land, not who owns it. Boundaries are 1:24,000 and can be off by tens of meters. This is operational guidance, not a legal determination. This section covers Home; land over the flight area is listed under Flight Area Check.
        </div>
    </section>
</template>

<script setup lang='ts'>
import { computed, onMounted, watch } from 'vue';
import { TablerButton } from '@tak-ps/vue-tabler';
import { IconAlertTriangle, IconCircleCheck, IconRefresh, IconTrees } from '@tabler/icons-vue';
import { state } from './store.ts';
import { landAssessment, loadLand } from './land-data.ts';

const l = computed(() => state.land);
const a = landAssessment;

watch(() => [state.plan.home?.lat, state.plan.home?.lon], () => { void loadLand(); });
onMounted(() => { void loadLand(); });
</script>

<style scoped>
.aa-land-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 700;
    margin-bottom: 6px;
}
.aa-land-badge {
    padding: 2px 8px;
    border-radius: 4px;
    font-size: 0.75rem;
    text-transform: uppercase;
}
.aa-land-ok { background: #2f9e44; color: #fff; }
.aa-land-warn { background: #ffb300; color: #000; }
.aa-land-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 4px 6px;
    font-size: 0.8rem;
    border-bottom: 1px solid rgba(127, 127, 127, 0.15);
}
.aa-land-row-ok .aa-land-icon { color: #2f9e44; }
.aa-land-row-warn { background: rgba(255, 179, 0, 0.15); }
.aa-land-row-warn .aa-land-icon { color: #ffb300; }
.aa-land-label {
    flex: 0 0 7.5em;
    color: var(--tblr-secondary, #9aa0ac);
}
.aa-land-value {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
}
.aa-land-note {
    font-size: 0.8rem;
    color: var(--tblr-secondary, #9aa0ac);
    margin: 4px 0;
}
.aa-land-note.text-warning { color: #ffb300; }
.aa-land-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
}
@media (pointer: coarse) {
    .aa-land-action { min-height: 44px; }
}
</style>
