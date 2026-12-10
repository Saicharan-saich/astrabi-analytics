/**
 * Thousands of Question Builder questions, each answered by the app and by an
 * independent calculation from the rows (helpers/builderOracle). Any figure,
 * group, comparison or total that differs fails.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runAnalysis } from '../services/analysisEngine';
import { generateDimDate } from '../services/dimDateGenerator';
import { buildSemanticModel } from '../services/semanticModel';
import { ColumnType, type Dataset } from '../types';
import { aggregate, AS_OF, bucket, expected, GRAINS, keyOf, type Config } from './helpers/builderOracle';
import { seeded, shopRows } from './helpers/builderData';
import { createDuck, type DuckHandle } from './helpers/duckdbNode';
import { calculatedResult } from '../utils/calculatedCard';
import { resolveTargets, rowMatchesTargets, rowsForBuilderConfig } from '../utils/explore';
import { rebuildDashboardItem } from '../services/dashboardRestore';
import { checkAnswer } from '../services/answerCheck/answerCheck';

let duck: DuckHandle;

const rows = shopRows();
const type: Record<string, ColumnType> = { order_id: ColumnType.ID, order_date: ColumnType.DATE, region: ColumnType.DIMENSION, channel: ColumnType.DIMENSION, product: ColumnType.DIMENSION, customer: ColumnType.DIMENSION, is_gift: ColumnType.DIMENSION, quantity: ColumnType.METRIC, revenue: ColumnType.METRIC, profit: ColumnType.METRIC };
const dataset = { id: 'oracle', name: 'orders.csv', rows, totalRows: rows.length, etlLogs: [], columns: Object.entries(type).map(([name, t]) => ({ name, type: t, originalType: 'string' })), dimDate: generateDimDate('2024-11-20', AS_OF) } as unknown as Dataset;
dataset.semanticModel = buildSemanticModel(dataset);

export function question(r: ReturnType<typeof seeded>): Config {
    const r0 = r.next();
    const dimension = r0 < 0.4 ? r.pick(GRAINS) : r0 < 0.94 ? r.pick(['region', 'channel', 'product', 'customer', 'is_gift']) : '';
    const time = GRAINS.includes(dimension);
    const aggregation = r.pick(['SUM', 'SUM', 'SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNT_DISTINCT']);
    const metric = aggregation === 'COUNT_DISTINCT' ? r.pick(['customer', 'product']) : r.pick(['revenue', 'profit', 'quantity']);
    const secondaryDimensions = dimension && r.next() < 0.3 ? [r.pick(['region', 'channel', 'product'].filter(d => d !== dimension))] : [];
    const secondaryMetrics = r.next() < 0.2 ? [r.pick(['revenue', 'profit', 'quantity'].filter(m => m !== metric))] : [];
    const timeFilter = r.pick(['all_time', 'all_time', 'today', 'yesterday', 'this_week', 'this_month', 'this_quarter', 'this_year', 'last_30_days', 'last_90_days', 'last_7_days', 'last_3_weeks', 'last_3_months', 'last_1_years']);
    const filters: Config['filters'] = r.next() < 0.3 ? r.pick([{ channel: ['Online'] }, { product: ['Tea', 'Cake'] }, { is_gift: ['0'] }, { product: ['Salt | Pepper'] }, { region: ['Wales'], channel: ['Wholesale', 'Online'] }]) : {};
    const comparison = timeFilter !== 'all_time' && r.next() < 0.5 ? r.pick(['previous_period', 'same_period_last_n']) : '';
    const own: Record<string, string> = { today: 'day', yesterday: 'day', this_week: 'week', this_month: 'month', this_quarter: 'quarter', this_year: 'year' };
    const unit = timeFilter.split('_')[2];
    return {
        metric, aggregation, dimension, secondaryDimensions, secondaryMetrics, secondaryMetricAggregations: Object.fromEntries(secondaryMetrics.map(m => [m, r.pick(['SUM', 'AVG'])])), timeFilter, filters,
        measureFilters: r.next() < 0.15 && aggregation !== 'COUNT_DISTINCT' ? [{ column: r.pick(['revenue', 'profit', 'quantity']), operator: r.pick(['>', '<', '>=', '<=', '!=']), value: r.pick([0, 50, 400]) }] : [],
        sort: time ? 'oldest' : r.pick(['desc', 'asc']), limit: !time && r.next() < 0.25 ? r.pick([3, 5]) : 0,
        // What the controls send: the grain follows the time range until the user picks another.
        comparison, ...(comparison ? { comparisonGrain: comparison === 'previous_period' ? own[timeFilter] || ({ days: 'day', weeks: 'week', months: 'month', years: 'year' } as Record<string, string>)[unit] : r.pick(['week', 'month', 'quarter', 'year']), comparisonOffset: comparison === 'previous_period' ? 1 : r.pick([1, 1, 2]) } : {}),
    };
}
const close = (a: any, b: any) => (a === null || a === undefined || b === null || b === undefined ? (a ?? null) === (b ?? null) : Math.abs(Number(a) - Number(b)) <= Math.max(1e-6, Math.abs(Number(b)) * 1e-9));

export async function differences(c: Config): Promise<string[]> {
    const result = await runAnalysis(dataset, { questionId: 'custom_builder', timeGrain: 'Raw Date', analysisType: 'Standard', asOfDate: AS_OF, ...c } as any);
    const want = expected(rows, c);
    const dims = [c.dimension, ...(c.secondaryDimensions || [])].filter(Boolean) as string[];
    const out: string[] = [];
    if (result.error) return [`error: ${result.error}`];
    const seen = new Set<string>();
    for (const row of result.data) {
        const key = keyOf(row, dims);
        const w = want.groups.get(key);
        if (seen.has(key)) out.push('group listed twice');
        seen.add(key);
        if (!w) {
            // A day or month with nothing in it may be drawn as 0, but only for totals and counts.
            if (GRAINS.includes(c.dimension!) && row[result.yKey] === 0 && ['SUM', 'COUNT', 'COUNT_DISTINCT'].includes(c.aggregation) && !key.startsWith('1970') && !key.endsWith('\u0001')) continue;
            out.push(key.startsWith('1970') ? 'invented date 1970' : key.endsWith('\u0001') ? 'blank group from date filling' : c.measureFilters?.length ? 'amount filter let a group through' : 'group that should not exist'); continue;
        }
        if (!close(row[result.yKey], w.value)) out.push(w.value === null ? 'no values shown as 0' : 'wrong figure');
        (result.secondaryYKeys || []).forEach((k, i) => { if (!close(row[k], w.extra[i])) out.push(w.extra[i] === null ? 'no values shown as 0 (second number)' : 'wrong second figure'); });
        if (c.comparison && want.hasEarlier) {
            if (!close(row.previous_value, w.previous)) out.push(`earlier period wrong${dims.length > 1 ? ' (with a second split)' : ''}${c.limit ? ' (top N)' : ''}${GRAINS.includes(dims[0]) ? ' (over time)' : ''}`);
            else if (w.previous && w.value !== null && !close(row.growth_pct, (w.value - w.previous) / Math.abs(w.previous) * 100)) out.push('wrong % change');
            else if (w.previous === 0 && row.growth_pct !== undefined && row.growth_pct !== null) out.push('% change from nothing');
        }
        if (c.comparison && !want.hasEarlier && row.previous_value !== undefined && row.previous_value !== null) out.push('earlier period invented');
    }
    const missing = [...want.groups.keys()].filter(k => !seen.has(k));
    if (c.limit ? result.data.length !== Math.min(c.limit, want.groups.size) : missing.length) out.push(c.measureFilters?.length ? 'amount filter removed a group' : 'group missing');
    if (c.limit && !out.length) {
        const order = [...want.groups.values()].map(g => g.value).filter((v): v is number => v !== null).sort((a, b) => (c.sort === 'asc' ? a - b : b - a)).slice(0, c.limit);
        if (result.data.some((row, i) => !close(row[result.yKey], order[i]))) out.push('wrong top N');
    }
    if (c.comparison && want.hasEarlier && result.data.length) {
        const totals = (result as any).comparisonTotals;
        if (!totals || !close(totals.now, want.totals!.now) || !close(totals.before, want.totals!.before)) out.push('headline total wrong');
    }
    if (!result.data.length) return [...new Set(out)];
    // The SQL shown next to the answer gives the same rows in DuckDB.
    let sqlRows: any[] = [];
    try { sqlRows = duck.query(result.sql); } catch (e: any) { out.push(`SQL fails: ${String(e.message).split('\n')[0].slice(0, 90)}`); return [...new Set(out)]; }
    const bySql = new Map(sqlRows.map(row => [keyOf(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v === null && dims.includes(k) ? 'Unknown' : v])), dims), row]));
    const filled = (row: any) => GRAINS.includes(c.dimension!) && row[result.yKey] === 0;
    const same = (a: any, b: any) => close(a, b === null || b === undefined ? b : Number(b)) || (a === 0 && (b === null || b === undefined));
    // Ties at a top-N cut may be broken either way.
    if (c.limit ? sqlRows.length !== result.data.length : result.data.some(row => !bySql.has(keyOf(row, dims)) && !filled(row)) || sqlRows.length > result.data.length) out.push('SQL gives other groups');
    for (const row of result.data) {
        const other = bySql.get(keyOf(row, dims));
        if (!other) continue;
        if (!same(row[result.yKey], other[result.yKey])) out.push('SQL gives another figure');
        if (c.comparison && want.hasEarlier && 'previous_value' in other && !same(row.previous_value, other.previous_value)) out.push(`SQL gives another earlier figure${GRAINS.includes(dims[0]) ? ` (${dims[0]})` : ''}`);
    }
    if (c.comparison && want.hasEarlier && !result.sql.includes('previous_value')) out.push('SQL has no comparison');
    // The app's own figures check must not cry wolf.
    const check = checkAnswer({ sql: result.sql, rows: result.data, data: rows, matchByName: true });
    if (check.status === 'mismatch') out.push(`figures check fails a right answer: ${check.headline.replace(/\d+/g, 'N')}`);
    if (check.status === 'partial') out.push(`figures check cannot read the query: ${check.reason}`);
    return [...new Set(out)];
}

/** Calculations worked out from the independent groups, period by period. */
async function calculationDifferences(c: Config, calculation: string): Promise<string[]> {
    const result = await runAnalysis(dataset, { questionId: 'custom_builder', timeGrain: 'Raw Date', analysisType: 'Standard', asOfDate: AS_OF, tableCalculations: [calculation], ...c } as any);
    if (result.error || !result.data.length) return [];
    const shown = calculatedResult(result, calculation as any);
    const want = expected(rows, c).groups;
    const dims = [c.dimension, ...(c.secondaryDimensions || [])].filter(Boolean) as string[];
    // Empty periods drawn as 0 take part in a ranking (SQL has no rows for them).
    const empty = result.data.filter(row => !want.has(keyOf(row, dims))).length;
    const everything = [...[...want.values()].map(g => g.value).filter((v): v is number => v !== null), ...new Array(empty).fill(0)];
    const total = everything.reduce((a, b) => a + b, 0);
    const additive = ['SUM', 'COUNT', 'COUNT_DISTINCT'].includes(c.aggregation);
    const time = GRAINS.includes(c.dimension!);
    const periods: string[] = [];
    if (time) {
        const labels = result.data.map(row => String(row[result.xKey])).sort();
        for (let t = Date.parse('2024-11-01'); t <= Date.parse(AS_OF); t += 86_400_000) {
            const b = bucket(new Date(t).toISOString().slice(0, 10), c.dimension!);
            if (b >= labels[0] && b <= labels[labels.length - 1] && periods[periods.length - 1] !== b) periods.push(b);
        }
    }
    const out: string[] = [];
    const sql = result.calculatedSql ? new Map(duck.query(result.calculatedSql).map((row: any) => [keyOf(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v === null && dims.includes(k) ? 'Unknown' : v])), dims), row])) : null;
    const sqlName: Record<string, string> = { percent_of_total: 'pct_of_total', rank_desc: 'rank', rank_asc: 'rank_low_to_high', running_total: 'running_total', moving_avg: 'moving_avg_3', pct_diff_from_prev: 'pct_change', diff_from_prev: 'difference' };
    shown.data.forEach((row: any, index: number) => {
        const key = keyOf(result.data[index], dims);
        const value = want.get(key)?.value ?? (additive ? 0 : null);
        const split = key.split('\u0001').slice(1);
        const at = (i: number) => (i < 0 ? null : want.get([periods[i], ...split].join('\u0001'))?.value ?? (additive ? 0 : null));
        const i = periods.indexOf(key.split('\u0001')[0]);
        const recent = [at(i - 2), at(i - 1), at(i)].slice(Math.max(0, 2 - i)).filter((v): v is number => v !== null);
        const before = i > 0 ? at(i - 1) : null;
        const right: Record<string, number | null> = {
            percent_of_total: value === null ? null : total ? value / total * 100 : 0,
            rank_desc: value === null ? null : 1 + everything.filter(v => v > value).length, rank_asc: value === null ? null : 1 + everything.filter(v => v < value).length,
            running_total: periods.slice(0, i + 1).reduce((sum, _, n) => sum + (at(n) ?? 0), 0),
            moving_avg: recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : null,
            diff_from_prev: value === null || before === null ? null : value - before,
            pct_diff_from_prev: value === null || !before ? null : (value - before) / Math.abs(before) * 100,
        };
        if (!close(row[`calc_${calculation}`], right[calculation])) out.push(`${calculation} wrong${split.length ? ' (with a split)' : ''}${c.limit ? ' (top N)' : ''}`);
        const other = sql?.get(key);
        // SQL has no row for an empty period; where it has one it must agree. A total of blanks is NULL there.
        if (other && other[result.yKey] !== null && !(empty && calculation.startsWith('rank')) && !close(row[`calc_${calculation}`], other[sqlName[calculation]] === null ? null : Number(other[sqlName[calculation]]))) out.push(`${calculation}: SQL differs`);
    });
    return [...new Set(out)];
}

describe('Question Builder against an independent calculation', () => {
    const log = console.log, warn = console.warn;
    beforeAll(async () => { duck = await createDuck(); duck.loadTableLikeApp('orders.csv', rows); });
    afterAll(() => duck?.close());
    beforeAll(() => { console.log = vi.fn(); console.warn = vi.fn(); });
    afterAll(() => { console.log = log; console.warn = warn; });

    const total = Number(process.env.ORACLE_QUESTIONS || 1500);
    it(`agrees on ${total} generated questions`, async () => {
        const r = seeded(Number(process.env.ORACLE_SEED || 1));
        const found = new Map<string, { n: number; example: Config }>();
        let wrong = 0;
        for (let i = 0; i < total; i++) {
            const c = question(r);
            const list = await differences(c);
            if (list.length) wrong++;
            for (const d of list) { const f = found.get(d); if (f) f.n++; else found.set(d, { n: 1, example: c }); }
        }
        const report = [...found].sort((a, b) => b[1].n - a[1].n).map(([what, f]) => `${f.n} × ${what}   e.g. ${JSON.stringify(f.example)}`);
        if (process.env.ORACLE_REPORT) (await import('fs')).writeFileSync(process.env.ORACLE_REPORT, [`${wrong} of ${total} questions`, ...report].join('\n'));
        expect(report).toEqual([]);
    }, 300_000);

    it('agrees on shares, ranks, running totals, moving averages and changes', async () => {
        const r = seeded(Number(process.env.ORACLE_SEED || 1) + 100);
        const found = new Map<string, { n: number; example: unknown }>();
        for (let i = 0; i < total / 3; i++) {
            const c = { ...question(r), comparison: '', secondaryMetrics: [], measureFilters: [] } as Config;
            const time = GRAINS.includes(c.dimension!);
            if (!c.dimension) continue;
            const adds = ['SUM', 'COUNT'].includes(c.aggregation);
            const calculation = r.pick([...(adds ? ['percent_of_total'] : []), 'rank_desc', 'rank_asc', ...(time ? ['moving_avg', 'diff_from_prev', 'pct_diff_from_prev', ...(adds ? ['running_total'] : [])] : [])]);
            for (const d of await calculationDifferences(c, calculation)) { const f = found.get(d); if (f) f.n++; else found.set(d, { n: 1, example: c }); }
        }
        expect([...found].map(([what, f]) => `${f.n} × ${what}   e.g. ${JSON.stringify(f.example)}`)).toEqual([]);
    }, 300_000);

    it('lists rows behind a figure that add up to it', () => {
        const r = seeded(Number(process.env.ORACLE_SEED || 1) + 300);
        const found: string[] = [];
        for (let i = 0; i < 400; i++) {
            const c = { ...question(r), limit: 0 } as Config;
            if (!c.dimension) continue;
            const dims = [c.dimension, ...(c.secondaryDimensions || [])];
            const behind = rowsForBuilderConfig({ ...dataset, timeContext: { anchorDateColumn: 'order_date' } } as any, { ...c, asOfDate: AS_OF });
            for (const [key, group] of [...expected(rows, { ...c, comparison: '' }).groups].slice(0, 4)) {
                const [value, second] = key.split('\u0001');
                const targets = resolveTargets(dataset, dims[0], { value, label: value, ...(dims[1] ? { seriesKey: dims[1], seriesValue: second } : {}) });
                if (!close(aggregate(behind.filter(row => rowMatchesTargets(row, targets)), c.metric, c.aggregation), group.value)) { found.push(`${key} ${JSON.stringify(c)}`); break; }
            }
        }
        expect(found).toEqual([]);
    });

    it('gives a filtered or refreshed dashboard card the answer to its own question', async () => {
        const r = seeded(Number(process.env.ORACLE_SEED || 1) + 200);
        const found: string[] = [];
        for (let i = 0; i < 120; i++) {
            const c = { ...question(r), measureFilters: [] } as Config;
            // Exactly what the builder saved until now: no questionId.
            const { secondaryMetricAggregations, ...saved } = c;
            const card: any = { id: 'c', title: 'Card', width: 'half', result: { data: [], xKey: '', yKey: '', yLabel: '', insight: '', sql: '', config: saved, queryConfig: { ...saved, secondaryMetricAggregations } } };
            const wales = rows.filter(row => row.region === 'Wales');
            const rebuilt = await rebuildDashboardItem(card, { ...dataset, timeContext: { defaultAnchorDate: AS_OF } } as any, wales);
            const want = expected(wales, c);
            const dims = [c.dimension, ...(c.secondaryDimensions || [])].filter(Boolean) as string[];
            if (rebuilt.result.data.some((row: any) => !close(row[rebuilt.result.yKey] || 0, want.groups.get(keyOf(row, dims))?.value || 0))) found.push(JSON.stringify(c));
        }
        expect(found).toEqual([]);
    }, 120_000);
});
