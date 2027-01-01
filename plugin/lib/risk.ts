/** The planner's live FRAT: the plan, the weather and the pilot's answers, scored. */
import { computed } from 'vue';
import { state } from './store.ts';
import { now, wxChecks, wxFormat } from './weather.ts';
import { landAssessment } from './land-data.ts';
import { scoreFrat, sunElevation, type FratResult } from './frat.ts';

export const frat = computed((): FratResult | undefined => {
    const home = state.plan.home;
    if (!home) return undefined;
    return scoreFrat({
        result: state.plan.result,
        checks: wxChecks.value,
        values: state.weather.values,
        limits: state.settings.weather,
        landWarnings: landAssessment.value?.warnings,
        sunDeg: sunElevation(new Date(now.value), home.lat, home.lon),
        authNumber: state.plan.authNumber,
        radiusFt: state.settings.radiusFt,
        answers: state.plan.frat,
        thresholds: state.settings.frat,
        speed: wxFormat.speed
    });
});
