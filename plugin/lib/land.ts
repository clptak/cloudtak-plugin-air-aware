/**
 * Land management at Home: the classification table and the pure logic that turns what the
 * services returned into rows and warnings. No imports with side effects and no network, so it
 * runs outside CloudTAK too.
 *
 * Source: BLM national Surface Management Agency layer (BLM_Natl_SMA_LimitedScale/1),
 * classified on ADMIN_AGENCY_CODE. Everything here is a caution, never "out of limits".
 */

export const SEEK_TEXT = 'Seek or Notify Land Management Agency.';
export const WILDERNESS_TEXT = 'A Wilderness Incursion is required by the Land Management Agency.';

export interface LandClass {
    /** How the manager is listed. */
    label: string;
    /** Raises a caution that needs the pilot note. */
    warns: boolean;
    /** Supporting note shown with a warning. */
    note?: string;
}

const TRIBAL_NOTE = 'Tribal or Native land.';
const DOD_NOTE = 'Military installation or range.';

const otherFederal = (label: string): LandClass => ({ label, warns: false });

/** The editable classification table, keyed by ADMIN_AGENCY_CODE. */
export const LAND_TABLE: Readonly<Record<string, LandClass>> = {
    BIA: { label: 'Tribal land', warns: true, note: TRIBAL_NOTE },
    NTVALL: { label: 'Native lands (NTVALL)', warns: true, note: TRIBAL_NOTE },
    NTVPIC: { label: 'Native lands (NTVPIC)', warns: true, note: TRIBAL_NOTE },
    NPS: { label: 'National Park Service', warns: true },
    FWS: { label: 'US Fish & Wildlife Service', warns: true, note: 'National Wildlife Refuge. Refuge authorization required.' },
    DOD: { label: 'Department of Defense', warns: true, note: DOD_NOTE },
    ARMY: { label: 'Department of Defense (Army)', warns: true, note: DOD_NOTE },
    NAVY: { label: 'Department of Defense (Navy)', warns: true, note: DOD_NOTE },
    USAF: { label: 'Department of Defense (Air Force)', warns: true, note: DOD_NOTE },
    USMC: { label: 'Department of Defense (Marine Corps)', warns: true, note: DOD_NOTE },
    USACE: { label: 'US Army Corps of Engineers', warns: true, note: DOD_NOTE },

    BLM: { label: 'Bureau of Land Management', warns: false },
    USFS: { label: 'US Forest Service', warns: false },
    USBR: { label: 'Bureau of Reclamation', warns: false },
    ST: { label: 'State', warns: false },
    LG: { label: 'Local government', warns: false },
    PVT: { label: 'Private', warns: false },
    UND: { label: 'Unknown', warns: false },

    USCG: otherFederal('Other Federal (USCG)'),
    NOAA: otherFederal('Other Federal (NOAA)'),
    BPA: otherFederal('Other Federal (BPA)'),
    DOE: otherFederal('Other Federal (DOE)'),
    DOI: otherFederal('Other Federal (DOI)'),
    BOP: otherFederal('Other Federal (BOP)'),
    DOT: otherFederal('Other Federal (DOT)'),
    FAA: otherFederal('Other Federal (FAA)'),
    HHS: otherFederal('Other Federal (HHS)'),
    FHA: otherFederal('Other Federal (FHA)'),
    GSA: otherFederal('Other Federal (GSA)'),
    USPS: otherFederal('Other Federal (USPS)'),
    USDA: otherFederal('Other Federal (USDA)'),
    VA: otherFederal('Other Federal (VA)'),
    OTHFE: otherFederal('Other Federal')
};

/** A code the table does not know is listed as it came, with no warning. */
export function classify(code: string | null | undefined): LandClass {
    const key = String(code ?? '').trim().toUpperCase();
    if (!key) return { label: 'Unknown', warns: false };
    return LAND_TABLE[key] ?? { label: key, warns: false };
}

export interface SmaHit {
    code: string | null;
    unit: string | null;
    state: string | null;
}

export interface WildernessHit {
    name: string;
    agency: string | null;
    state: string | null;
    url: string | null;
}

export interface RangerHit {
    forest: string | null;
    district: string | null;
}

/** Ranger districts exist only on Forest Service land: the lookup runs only when a manager there is USFS. */
export const needsRanger = (sma: SmaHit[] | undefined): boolean =>
    (sma ?? []).some((h) => String(h.code ?? '').trim().toUpperCase() === 'USFS');

export type LandService = 'manager' | 'wilderness' | 'ranger';

export const SERVICE_NAMES: Record<LandService, string> = {
    manager: 'land manager',
    wilderness: 'wilderness',
    ranger: 'ranger district'
};

/** What was read at Home. A service that failed is in `failed`, never an empty list. */
export interface LandInput {
    sma?: SmaHit[];
    wilderness?: WildernessHit[];
    ranger?: RangerHit[];
    failed: Partial<Record<LandService, string>>;
}

export interface LandRow {
    label: string;
    value: string;
    level: 'ok' | 'warn';
    note?: string;
}

export interface LandAssessment {
    rows: LandRow[];
    /** Cautions for the plan result and the report. Empty means nothing to flag. */
    warnings: string[];
    /** Short text for the report's "Land management" line. */
    summary: string;
}

const uniq = (x: string[]): string[] => [...new Set(x)];

function managerLabel(h: SmaHit, cls: LandClass): string {
    return h.unit && h.unit.trim() ? `${cls.label} (${h.unit.trim()})` : cls.label;
}

export type LandScope = 'home' | 'area';

const uniqueBy = <T>(list: T[], key: (x: T) => string): T[] => [...new Map(list.map((x) => [key(x), x])).values()];

/**
 * At Home, wilderness takes precedence and the manager warning is not repeated. Over an area the
 * wilderness may cover only part of it, so every warning manager is still raised, wilderness first.
 */
export function assess(input: LandInput, scope: LandScope = 'home'): LandAssessment {
    const where = scope === 'home' ? 'at Home' : 'in the flight area';
    const rows: LandRow[] = [];
    const warnings: string[] = [];
    const summary: string[] = [];
    const failed = (Object.keys(input.failed) as LandService[]);

    const wild = uniqueBy(input.wilderness ?? [], (w) => `${w.name}|${w.agency}`);
    for (const w of wild) {
        const name = /wilderness/i.test(w.name) ? w.name : `${w.name} Wilderness`;
        const agency = w.agency ? ` (${w.agency})` : '';
        rows.push({ label: 'Wilderness', value: `${name}${agency}`, level: 'warn', note: WILDERNESS_TEXT });
        warnings.push(`Wilderness ${where}: ${name}${agency}. ${WILDERNESS_TEXT}`);
        summary.push(`Wilderness: ${name}${agency}`);
    }

    const sma = uniqueBy(input.sma ?? [], (h) => `${h.code}|${h.unit}`)
        // Warning managers first.
        .sort((a, b) => Number(classify(b.code).warns) - Number(classify(a.code).warns));
    const covered = scope === 'home' && wild.length > 0;
    // Wilderness takes precedence at Home: the manager is still listed, but its warning is not repeated.
    for (const h of sma) {
        const cls = classify(h.code);
        const warn = cls.warns && !covered;
        rows.push({
            label: 'Land manager',
            value: managerLabel(h, cls),
            level: cls.warns ? 'warn' : 'ok',
            note: cls.warns ? [cls.note, covered ? undefined : SEEK_TEXT].filter(Boolean).join(' ') : undefined
        });
        summary.push(`Land manager: ${managerLabel(h, cls)}`);
        if (warn) warnings.push(`Land manager ${where}: ${managerLabel(h, cls)}. ${SEEK_TEXT}`);
    }
    if (input.sma && !sma.length) {
        rows.push({ label: 'Land manager', value: `No manager found ${where}`, level: 'ok' });
        summary.push('Land manager: none found');
    }

    for (const r of uniqueBy(input.ranger ?? [], (x) => `${x.district}|${x.forest}`)) {
        const name = [r.district, r.forest].filter(Boolean).join(', ');
        if (!name) continue;
        rows.push({ label: 'Ranger district', value: name, level: 'ok' });
        summary.push(`USFS ranger district: ${name}`);
    }

    for (const key of failed) {
        rows.push({ label: SERVICE_NAMES[key][0].toUpperCase() + SERVICE_NAMES[key].slice(1), value: 'Could not be read', level: 'warn', note: input.failed[key] });
    }
    // Silence must not read as clear: a manager or wilderness answer that failed is flagged.
    const unread = failed.filter((k) => k !== 'ranger').map((k) => SERVICE_NAMES[k]);
    if (unread.length) {
        warnings.push(`Land management ${where} could not be read (${uniq(unread).join(', ')}). Do not read this as clear.`);
    }
    if (failed.includes('ranger')) summary.push('USFS ranger district: could not be read');

    return { rows, warnings, summary: summary.join('; ') };
}
