/**
 * Time labels as the app writes them: "2026", "2026-Q3", "2026-11", "2026-W48",
 * "2026-11-30". Lists every period between two labels, including the ones with
 * no rows, so "the period before" is the period before and not the last one
 * that happened to have sales.
 */
const DAY_MS = 86_400_000;

type Grain = 'year' | 'quarter' | 'month' | 'week' | 'day';
export function labelGrain(label: string): Grain | null {
    if (/^\d{4}$/.test(label)) return 'year';
    if (/^\d{4}-Q[1-4]$/.test(label)) return 'quarter';
    if (/^\d{4}-W\d{2}$/.test(label)) return 'week';
    if (/^\d{4}-\d{2}$/.test(label)) return 'month';
    return /^\d{4}-\d{2}-\d{2}$/.test(label) ? 'day' : null;
}

/** A whole number per period that goes up by one from each to the next. */
function position(label: string, grain: Grain): number {
    const year = Number(label.slice(0, 4));
    if (grain === 'year') return year;
    if (grain === 'quarter') return year * 4 + Number(label[6]) - 1;
    if (grain === 'month') return year * 12 + Number(label.slice(5, 7)) - 1;
    if (grain === 'day') return Math.round(Date.parse(`${label}T00:00:00Z`) / DAY_MS);
    // ISO week 1 is the week with 4 January in it.
    const jan4 = Date.UTC(year, 0, 4);
    const monday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS;
    return Math.round(monday / (7 * DAY_MS) - 0.5) + Number(label.slice(6)) - 1;
}

/** Positions of each label counted from the earliest, and how many periods there are in between. Null when a label is not a period. */
export function periodPositions(labels: string[]): { at: Map<string, number>; length: number } | null {
    const grain = labels.length ? labelGrain(labels[0]) : null;
    if (!grain || labels.some(label => labelGrain(label) !== grain)) return null;
    const raw = new Map(labels.map(label => [label, position(label, grain)]));
    const first = Math.min(...raw.values());
    return { at: new Map([...raw].map(([label, p]) => [label, p - first])), length: Math.max(...raw.values()) - first + 1 };
}
