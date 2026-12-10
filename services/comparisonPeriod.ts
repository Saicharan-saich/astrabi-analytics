export type ComparisonPeriodGrain = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface ComparisonPeriodRange {
    start: string;
    end: string;
}

/** The earlier window, and how far back it is (whole months, or days). */
export interface ComparisonWindow extends ComparisonPeriodRange {
    months: number;
    days: number;
}

const DAY_MS = 86_400_000;
const MONTHS: Record<string, number> = { month: 1, quarter: 3, year: 12 };

const parseISO = (value: string): Date => new Date(`${value}T00:00:00Z`);
const formatISO = (value: Date): string => value.toISOString().slice(0, 10);
const addDays = (value: string, days: number): string => formatISO(new Date(parseISO(value).getTime() + days * DAY_MS));
const lastDayOfMonth = (date: Date): number => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();

/** Move a date by calendar months; a short month uses its last day (31 March − 1 month = 28 February). */
export function shiftMonths(value: string, months: number): string {
    const date = parseISO(value);
    const day = date.getUTCDate();
    const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
    target.setUTCDate(Math.min(day, lastDayOfMonth(target)));
    return formatISO(target);
}

const isWholeMonths = (start: string, end: string): boolean =>
    start.endsWith('-01') && parseISO(end).getUTCDate() === lastDayOfMonth(parseISO(end));

/** The same window moved back by months. Whole months stay whole: 1–30 November becomes 1–31 October. */
function backByMonths(start: string, end: string, months: number): ComparisonWindow {
    let previousEnd = shiftMonths(end, -months);
    if (isWholeMonths(start, end)) previousEnd = `${previousEnd.slice(0, 8)}${lastDayOfMonth(parseISO(previousEnd))}`;
    return { start: shiftMonths(start, -months), end: previousEnd, months, days: 0 };
}
const backByDays = (start: string, end: string, days: number): ComparisonWindow =>
    ({ start: addDays(start, -days), end: addDays(end, -days), months: 0, days });

/**
 * Resolve the previous comparison window without restricting the source rows to
 * the current filter first.
 *
 * Calendar filters retain their calendar meaning (month-to-date compares with
 * the same days of the prior month, quarter-to-date with the prior quarter,
 * etc.); a complete month, quarter or year is compared with a complete one.
 * Rolling/custom day windows use the immediately preceding equally sized
 * range. This makes the helper valid for both Question Builder and AI SQL.
 */
export function previousComparisonPeriod(
    start: string,
    end: string,
    grain?: string,
    offset = 1,
): ComparisonPeriodRange {
    if (Number.isNaN(parseISO(start).getTime()) || Number.isNaN(parseISO(end).getTime())) return { start, end };
    const n = Math.max(1, Math.floor(offset || 1));
    const unit = String(grain || '').toLowerCase();
    const days = unit === 'day' ? 1 : unit === 'week' ? 7 : Math.round((parseISO(end).getTime() - parseISO(start).getTime()) / DAY_MS) + 1;
    const window = MONTHS[unit] ? backByMonths(start, end, MONTHS[unit] * n) : backByDays(start, end, days * n);
    return { start: window.start, end: window.end };
}

/**
 * The window a Question Builder comparison uses. One place, read by the engine
 * and the SQL, so the two can never compare with different dates.
 *
 * "The period before" follows the time range, not the grain control: the 90
 * days before the last 90 days, the 3 months before the last 3 months. (The
 * grain control follows a rolling range as "day", which moved it one day.)
 */
export function comparisonWindow(input: {
    comparison: string;
    start: string;
    end: string;
    timeFilter?: string;
    grain?: string;
    offset?: number;
}): ComparisonWindow {
    const { comparison, start, end, timeFilter = '' } = input;
    const n = Math.max(1, Math.floor(input.offset || 1));
    if (comparison === 'same_period_last_year') return backByMonths(start, end, 12);
    if (comparison === 'same_period_last_n') {
        const grain = input.grain || 'month';
        return MONTHS[grain] ? backByMonths(start, end, MONTHS[grain] * n) : backByDays(start, end, (grain === 'week' ? 7 : 1) * n);
    }
    const length = Math.round((parseISO(end).getTime() - parseISO(start).getTime()) / DAY_MS) + 1;
    const rolling = timeFilter.match(/^last_(\d+)_(months|quarters|years)$/);
    if (rolling) {
        const months = Number(rolling[1]) * ({ months: 1, quarters: 3, years: 12 } as Record<string, number>)[rolling[2]];
        const previousEnd = addDays(start, -1);
        return { start: addDays(shiftMonths(end, -months * 2), 1), end: previousEnd, months, days: 0 };
    }
    // Without a grain, the window is followed straight back (January–June after July–December).
    const calendar = !input.grain ? 0 : ({ this_month: 1, this_quarter: 3, this_year: 12, last_year: 12 } as Record<string, number>)[timeFilter];
    if (calendar) return backByMonths(start, end, calendar);
    if (timeFilter === 'this_week') return backByDays(start, end, 7);
    // A picked date range of whole months is compared with as many whole months.
    if (!/^(last_\d+_(days|weeks)|today|yesterday|this_week)$/.test(timeFilter) && isWholeMonths(start, end)) {
        const months = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7)) + 1;
        return backByMonths(start, end, months);
    }
    return backByDays(start, end, length);
}
