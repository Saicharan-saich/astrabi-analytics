// ═══════════════════════════════════════════════════════════════════
// Comparison Engine — this period against an earlier one
//
// The earlier period is the same question asked of earlier dates: the same
// filters and splits, but never the "top 5" cut or the amount filter, which
// choose what to list now and say nothing about what happened then.
//
// Over time, buckets are paired by position in the two windows (day 3 with
// day 3), counting days with no rows. Pairing by row order put every day
// after a closed Sunday next to the wrong one.
// ═══════════════════════════════════════════════════════════════════

import type { DateFilter, QueryPlan, TimeGrain } from '../queryPlan/types';
import { dimensionId } from '../queryPlan/types';
import { executeQueryPlan, formatTimeBucket } from '../queryPlan/executeQueryPlan';
import { comparisonWindow, shiftMonths, type ComparisonWindow } from '../comparisonPeriod';

interface ComparisonParams {
    data: any[];
    plan: QueryPlan;
    planMetricKey: string;
    comparison: string;
    comparisonGrain?: string;
    comparisonOffset?: number;
    timeFilter?: string;
    dateColKey: string;
    /** The date of a row as YYYY-MM-DD, '1970-01-01' when it has none. */
    dateExtractor: (r: any) => string;
    allRows: any[];
}

export interface ComparisonOutcome {
    /** Both periods worked out as a whole, not added up from the groups on screen. */
    totals?: { now: number | null; before: number | null };
    window?: ComparisonWindow;
    notices: string[];
}

const DAY_MS = 86_400_000;
const NO_DATE = '1970-01-01';
const KEY = '\u0001';
const ADDITIVE = new Set(['SUM', 'COUNT', 'COUNT_ALL', 'COUNT_DISTINCT']);
const norm = (name: string) => name.toLowerCase().replace(/[_\s]+/g, '');
const addDays = (value: string, days: number) => new Date(Date.parse(`${value}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const longDate = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The dates a picked year, quarter, month or day covers. */
function datesOf(value: string, grain: TimeGrain): { start: string; end: string } | null {
    const months = grain === 'year' ? 12 : grain === 'quarter' ? 3 : grain === 'month' ? 1 : 0;
    if (grain === 'day') return { start: value, end: value };
    if (!months) return null;
    const quarter = value.match(/^(\d{4})-Q([1-4])$/);
    const start = quarter ? `${quarter[1]}-${String(Number(quarter[2]) * 3 - 2).padStart(2, '0')}-01` : grain === 'year' ? `${value}-01-01` : `${value}-01`;
    return /^\d{4}-\d{2}-\d{2}$/.test(start) ? { start, end: addDays(shiftMonths(start, months), -1) } : null;
}

/** One unbroken run of dates, or null when the picked values leave gaps. */
function continuousRange(filter: DateFilter): { start: string; end: string } | null {
    const ranges = filter.values.map(v => datesOf(v, filter.timeGrain)).sort((a, b) => (a?.start || '').localeCompare(b?.start || ''));
    if (!ranges.length || ranges.some(r => !r)) return null;
    for (let i = 1; i < ranges.length; i++) if (ranges[i]!.start > addDays(ranges[i - 1]!.end, 1)) return null;
    return { start: ranges[0]!.start, end: ranges[ranges.length - 1]!.end };
}

/** The dates the question covers, from the time range and any date filters on the same column. */
export function currentWindow(plan: QueryPlan, dateColKey: string): { start: string; end: string } | null | 'gaps' {
    const onDate = (column: string) => norm(column) === norm(dateColKey);
    let start = '', end = '';
    const narrow = (r: { start?: string; end?: string }) => {
        if (r.start && r.start > start) start = r.start;
        if (r.end && (!end || r.end < end)) end = r.end;
    };
    for (const f of plan.filters.range) if (f._isTimeFilter || onDate(f.column)) narrow(f);
    for (const f of plan.filters.date) {
        if (!onDate(f.column)) continue;
        const range = continuousRange(f);
        if (!range) return 'gaps';
        narrow(range);
    }
    return start && end && start <= end ? { start, end } : null;
}

/** The same question without dates, cut-offs or ordering: what both periods are worked out from. */
export function periodPlan(plan: QueryPlan, dateColKey: string): QueryPlan {
    const other = (column: string) => norm(column) !== norm(dateColKey);
    return {
        ...plan, metrics: [plan.metrics[0]], limit: undefined, orderBy: [], _emptyBucketMode: 'exclude',
        filters: { row: plan.filters.row, range: plan.filters.range.filter(f => !f._isTimeFilter && other(f.column)), date: plan.filters.date.filter(f => other(f.column)), group: [] },
    };
}

/** Every bucket between two dates, in order, whether or not it has rows. */
function bucketsBetween(start: string, end: string, grain: TimeGrain): string[] {
    const out: string[] = [];
    for (let day = start; day <= end; day = addDays(day, 1)) {
        const label = formatTimeBucket(day, grain);
        if (out[out.length - 1] !== label) out.push(label);
    }
    return out;
}

/**
 * Add `previous_value` and `growth_pct` to each row.
 * A group with nothing in the earlier period gets 0 for totals and counts; a
 * change from 0 has no percentage, so none is given.
 */
export function applyComparison(params: ComparisonParams): ComparisonOutcome {
    const { data, plan, planMetricKey, comparison, comparisonGrain, comparisonOffset, timeFilter, dateColKey, dateExtractor, allRows } = params;
    const notices: string[] = [];
    const ids = plan.dimensions.map(dimensionId);
    const time = plan.dimensions[0]?.type === 'time_bucket' ? plan.dimensions[0] : null;
    const clockGrain = time?.grain === 'hour' || time?.grain === 'minute';
    const additive = ADDITIVE.has(plan.metrics[0].aggregation);
    const base = periodPlan(plan, dateColKey);

    const dated: { row: any; date: string }[] = [];
    let firstDate = '', lastDate = '';
    for (const row of allRows) {
        const date = dateExtractor(row);
        if (date === NO_DATE) continue;
        dated.push({ row, date });
        if (!firstDate || date < firstDate) firstDate = date;
        if (date > lastDate) lastDate = date;
    }
    const between = (start: string, end: string) => dated.filter(d => d.date >= start && d.date <= end).map(d => d.row);
    const byGroup = (rows: any[]) => new Map(executeQueryPlan(base, rows).data.map(row => [ids.map(id => String(row[id])).join(KEY), row[planMetricKey] as number | null]));
    const overall = (rows: any[]) => executeQueryPlan({ ...base, dimensions: [] }, rows).data[0]?.[planMetricKey] ?? (additive ? 0 : null);
    const pair = (row: any, previous: number | null | undefined) => {
        row.previous_value = previous ?? undefined;
        const now = row[planMetricKey];
        row.growth_pct = previous && now !== null && now !== undefined ? ((Number(now) - previous) / Math.abs(previous)) * 100 : undefined;
    };
    // Compared lines read left to right in time order, whatever the sort was.
    if (time && !clockGrain) data.sort((a, b) => String(a[ids[0]]).localeCompare(String(b[ids[0]])));

    const range = currentWindow(plan, dateColKey);
    if (range === 'gaps') {
        notices.push('Nothing to compare with: the dates you picked are not one continuous period.');
        return { notices };
    }
    if (!range) {
        if (!time || clockGrain || !firstDate) {
            notices.push('Pick a time range (for example This month) to compare it with an earlier one.');
            return { notices };
        }
        // No time range: each bucket against the one before it, or N periods earlier.
        const all = byGroup(dated.map(d => d.row));
        const order = bucketsBetween(firstDate, lastDate, time.grain);
        const position = new Map(order.map((label, i) => [label, i]));
        const earlierBucket = new Map<string, string>();
        if (comparison === 'previous_period') order.forEach((label, i) => { if (i) earlierBucket.set(label, order[i - 1]); });
        else {
            for (let day = firstDate; day <= lastDate; day = addDays(day, 1)) {
                const label = formatTimeBucket(day, time.grain);
                if (earlierBucket.has(label)) continue;
                const moved = comparisonWindow({ comparison, start: day, end: day, grain: comparisonGrain, offset: comparisonOffset });
                // A shift shorter than the bucket would compare a month with itself.
                const target = formatTimeBucket(moved.start, time.grain);
                earlierBucket.set(label, target === label ? order[position.get(label)! - 1] : target);
            }
        }
        for (const row of data) {
            const target = earlierBucket.get(String(row[ids[0]]));
            if (!target || !position.has(target)) { pair(row, undefined); continue; }
            const found = all.get([target, ...ids.slice(1).map(id => String(row[id]))].join(KEY));
            pair(row, found ?? (additive ? 0 : undefined));
        }
        return { notices };
    }

    const window = comparisonWindow({ comparison, start: range.start, end: range.end, timeFilter, grain: comparisonGrain, offset: comparisonOffset });
    const earlierRows = between(window.start, window.end);
    // A closed day inside the data is a real 0; dates before the data starts are not.
    if (!firstDate || window.end < firstDate || window.start > lastDate) {
        for (const row of data) pair(row, undefined);
        notices.push(`Nothing to compare with: your data has no rows from ${longDate(window.start)} to ${longDate(window.end)}.`);
        return { window, notices };
    }
    if (firstDate > window.start) notices.push(`Your data starts on ${longDate(firstDate)}, so the earlier period (${longDate(window.start)} to ${longDate(window.end)}) is not complete.`);

    const before = byGroup(earlierRows);
    const nowOrder = time && !clockGrain ? bucketsBetween(range.start, range.end, time.grain) : [];
    const beforeOrder = time && !clockGrain ? bucketsBetween(window.start, window.end, time.grain) : [];
    const position = new Map(nowOrder.map((label, i) => [label, i]));
    const partner = (label: string): string | undefined => {
        if (!time || clockGrain) return label;
        if (time.grain === 'day' && window.months) {
            // 15 March with 15 February; 31 March has no partner in February.
            const day = shiftMonths(label, -window.months);
            return day.slice(8) === label.slice(8) ? day : undefined;
        }
        return beforeOrder[position.get(label) ?? -1];
    };
    for (const row of data) {
        const labels = ids.map(id => String(row[id]));
        if (time) {
            const earlier = partner(labels[0]);
            if (!earlier) { pair(row, undefined); continue; }
            labels[0] = earlier;
        }
        const found = before.has(labels.join(KEY)) ? before.get(labels.join(KEY)) : additive ? 0 : undefined;
        pair(row, found);
    }
    return { window, notices, totals: { now: overall(between(range.start, range.end)), before: overall(earlierRows) } };
}
