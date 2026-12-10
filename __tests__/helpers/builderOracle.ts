/**
 * An independent answer to any Question Builder question, worked out straight
 * from the rows. It shares no code with the app (no query plan, no date
 * helpers, no SQL), so a wrong assumption in the engine cannot hide here.
 */
export type Row = Record<string, any>;
export interface Config {
    metric: string; aggregation: string; dimension?: string; secondaryDimensions?: string[];
    secondaryMetrics?: string[]; secondaryMetricAggregations?: Record<string, string>;
    timeFilter: string; filters?: Record<string, string[]>; measureFilters?: { column: string; operator: string; value: number }[];
    sort: string; limit: number; comparison?: string; comparisonGrain?: string; comparisonOffset?: number;
}
export const AS_OF = '2026-11-30';
const DAY = 86_400_000;
const GRAINS = ['day', 'week', 'month', 'quarter', 'year'];
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => iso(ms(d) + n * DAY);
const ymd = (d: string) => d.split('-').map(Number);
const monthEnd = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const two = (n: number) => String(n).padStart(2, '0');
/** d moved back by whole months; short months use their last day. */
export function backMonths(d: string, n: number): string {
    const [y, m, day] = ymd(d);
    const index = y * 12 + (m - 1) - n;
    const ty = Math.floor(index / 12), tm = (index % 12) + 1;
    return `${ty}-${two(tm)}-${two(Math.min(day, monthEnd(ty, tm)))}`;
}
export function bucket(d: string, grain: string): string {
    const [y, m] = ymd(d);
    if (grain === 'day') return d;
    if (grain === 'month') return d.slice(0, 7);
    if (grain === 'quarter') return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
    if (grain === 'year') return String(y);
    const thursday = ms(d) + (3 - ((new Date(ms(d)).getUTCDay() + 6) % 7)) * DAY;
    const year = new Date(thursday).getUTCFullYear();
    return `${year}-W${two(1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY)))}`;
}
export function window_(filter: string): [string, string] | null {
    const [y, m] = ymd(AS_OF);
    const weekday = (new Date(ms(AS_OF)).getUTCDay() + 6) % 7;
    const starts: Record<string, string> = {
        today: AS_OF, this_week: addDays(AS_OF, -weekday), this_month: `${y}-${two(m)}-01`,
        this_quarter: `${y}-${two(Math.floor((m - 1) / 3) * 3 + 1)}-01`, this_year: `${y}-01-01`,
    };
    if (filter === 'all_time' || !filter) return null;
    if (filter === 'yesterday') return [addDays(AS_OF, -1), addDays(AS_OF, -1)];
    if (starts[filter]) return [starts[filter], AS_OF];
    const [, n, unit] = filter.match(/^last_(\d+)_(days|weeks|months|years)$/)!;
    const back = unit === 'days' ? addDays(AS_OF, -n) : unit === 'weeks' ? addDays(AS_OF, -7 * Number(n)) : backMonths(AS_OF, Number(n) * (unit === 'years' ? 12 : 1));
    return [addDays(back, 1), AS_OF];
}
/** The window to compare with: how far back, in months or days. */
export function earlier(c: Config, [start, end]: [string, string]): { start: string; end: string; months: number; days: number } {
    const length = Math.round((ms(end) - ms(start)) / DAY) + 1;
    let months = 0, days = 0;
    const monthsIn: Record<string, number> = { month: 1, quarter: 3, year: 12 };
    if (c.comparison === 'previous_period') {
        const rolling = c.timeFilter.match(/^last_(\d+)_(\w+)$/);
        if (rolling?.[2] === 'months') months = Number(rolling[1]);
        else if (rolling?.[2] === 'years') months = Number(rolling[1]) * 12;
        else if (c.timeFilter === 'this_month') months = 1;
        else if (c.timeFilter === 'this_quarter') months = 3;
        else if (c.timeFilter === 'this_year') months = 12;
        else days = c.timeFilter === 'this_week' ? 7 : length;
    } else {
        const n = c.comparisonOffset || 1;
        if (monthsIn[c.comparisonGrain!]) months = monthsIn[c.comparisonGrain!] * n;
        else days = (c.comparisonGrain === 'week' ? 7 : 1) * n;
    }
    if (days) return { start: addDays(start, -days), end: addDays(end, -days), months, days };
    const [ey, em, ed] = ymd(end);
    // Whole months are compared with whole months (November with all of October).
    const whole = start.endsWith('-01') && ed === monthEnd(ey, em);
    let prevEnd = backMonths(end, months);
    if (whole) { const [py, pm] = ymd(prevEnd); prevEnd = `${py}-${two(pm)}-${two(monthEnd(py, pm))}`; }
    // A rolling "last 3 months" starts the day after; its predecessor ends the day before it starts.
    if (c.comparison === 'previous_period' && /^last_/.test(c.timeFilter)) return { start: addDays(backMonths(AS_OF, months * 2), 1), end: addDays(start, -1), months, days };
    return { start: backMonths(start, months), end: prevEnd, months, days };
}
const blank = (v: any) => v === null || v === undefined || v === '';
export function aggregate(rows: Row[], column: string, how: string): number | null {
    if (how === 'COUNT') return rows.length;
    const values = rows.map(r => r[column]).filter(v => !blank(v));
    if (how === 'COUNT_DISTINCT') return new Set(values.map(String)).size;
    const nums = values.map(Number).filter(Number.isFinite);
    if (how === 'SUM') return nums.reduce((a, b) => a + b, 0);
    if (!nums.length) return null;
    if (how === 'AVG') return nums.reduce((a, b) => a + b, 0) / nums.length;
    return how === 'MIN' ? nums.reduce((a, b) => Math.min(a, b)) : nums.reduce((a, b) => Math.max(a, b));
}
export interface Expected { groups: Map<string, { value: number | null; extra: (number | null)[]; previous?: number | null }>; totals?: { now: number | null; before: number | null }; hasEarlier?: boolean }
const SEP = '\u0001';
export function expected(all: Row[], c: Config): Expected {
    const dims = [c.dimension, ...(c.secondaryDimensions || [])].filter(Boolean) as string[];
    const time = dims.length > 0 && GRAINS.includes(dims[0]);
    const base = all.filter(r => Object.entries(c.filters || {}).every(([col, values]) => values.some(v => String(v).toLowerCase() === (blank(r[col]) ? 'unknown' : String(r[col])).toLowerCase())));
    const range = window_(c.timeFilter);
    const inside = (rows: Row[], s: string, e: string) => rows.filter(r => !blank(r.order_date) && r.order_date >= s && r.order_date <= e);
    const now = range ? inside(base, ...range) : base;
    const label = (r: Row, d: string) => (GRAINS.includes(d) ? bucket(r.order_date, d) : blank(r[d]) ? 'Unknown' : String(r[d]));
    const groupBy = (rows: Row[]) => {
        const out = new Map<string, Row[]>();
        for (const r of rows) {
            if (time && blank(r.order_date)) continue;
            const key = dims.map(d => label(r, d)).join(SEP);
            (out.get(key) || out.set(key, []).get(key)!).push(r);
        }
        return out;
    };
    const groups: Expected['groups'] = new Map();
    const raw = groupBy(now);
    const aggOf = (col: string) => (col === c.metric ? c.aggregation : c.secondaryMetrics?.includes(col) ? c.secondaryMetricAggregations?.[col] || 'SUM' : 'SUM');
    const ops: Record<string, (a: number, b: number) => boolean> = { '>': (a, b) => a > b, '<': (a, b) => a < b, '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '=': (a, b) => Math.abs(a - b) < 1e-9, '!=': (a, b) => Math.abs(a - b) >= 1e-9 };
    for (const [key, rows] of raw) {
        const passes = (c.measureFilters || []).every(f => { const v = aggregate(rows, f.column, aggOf(f.column)); return v !== null && ops[f.operator](v, f.value); });
        if (passes) groups.set(key, { value: aggregate(rows, c.metric, c.aggregation), extra: (c.secondaryMetrics || []).map(m => aggregate(rows, m, c.secondaryMetricAggregations?.[m] || 'SUM')) });
    }
    if (!c.comparison || !range) return { groups };
    const e = earlier(c, range);
    const before = inside(base, e.start, e.end);
    // Nothing sold is a real 0; no data at all for those dates is not.
    const covered = all.some(r => !blank(r.order_date) && r.order_date <= e.end);
    const additive = ['SUM', 'COUNT', 'COUNT_DISTINCT'].includes(c.aggregation);
    const beforeGroups = groupBy(before);
    // Bucket n of this window is compared with bucket n of the earlier one.
    const order = (s: string, f: string) => { const out: string[] = []; for (let d = s; d <= f; d = addDays(d, 1)) { const b = bucket(d, dims[0]); if (out[out.length - 1] !== b) out.push(b); } return out; };
    const nowOrder = time ? order(...range) : [], beforeOrder = time ? order(e.start, e.end) : [];
    for (const [key, g] of groups) {
        const parts = key.split(SEP);
        if (time) {
            let partner: string | undefined = beforeOrder[nowOrder.indexOf(parts[0])];
            if (dims[0] === 'day' && e.months) { partner = backMonths(parts[0], e.months); if (partner.slice(8) !== parts[0].slice(8)) partner = undefined; }
            if (!partner) { g.previous = undefined; continue; }
            parts[0] = partner;
        }
        const rows = beforeGroups.get(parts.join(SEP));
        g.previous = rows ? aggregate(rows, c.metric, c.aggregation) : additive && covered ? 0 : null;
    }
    return { groups, hasEarlier: covered, totals: { now: aggregate(now, c.metric, c.aggregation), before: covered ? aggregate(before, c.metric, c.aggregation) : null } };
}
export const keyOf = (row: Row, dims: string[]) => dims.map(d => String(row[GRAINS.includes(d) ? `time_${d}` : d] ?? '')).join(SEP);
export { GRAINS };
