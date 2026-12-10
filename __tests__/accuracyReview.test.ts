/** Figures outside the builder that people act on: alerts, imports, reports, cards. */
import { describe, expect, it } from 'vitest';
import { evaluateAlertRule } from '../services/alertEngine';
import { comparisonWindow } from '../services/comparisonPeriod';
import { buildDataStory } from '../services/dataStory';
import { runETLPipeline } from '../services/etlPipeline';
import { capCategoriesForRender } from '../utils/chartCategoryCap';
import { calculatedResult } from '../utils/calculatedCard';
import { arcLegendMode } from '../utils/answerGuard';
import { describeComparison } from '../utils/builderAnswer';
import { rebuildDashboardItem } from '../services/dashboardRestore';
import { ColumnType } from '../types';

const day = (i: number, from = '2026-01-01') => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);

describe('alerts', () => {
    // 10 a day, every day, up to 5 November.
    const rows = Array.from({ length: 309 }, (_, i) => ({ order_date: day(i), region: i % 2 ? 'Wales' : 'London', sales: 10 })).filter(r => r.order_date <= '2026-11-05');
    const dataset: any = {
        id: 'd', name: 'sales', rows, totalRows: rows.length, etlLogs: [], timeContext: { anchorDateColumn: 'order_date', defaultAnchorDate: '2026-11-05', maxDate: '2026-11-05' },
        columns: [{ name: 'order_date', type: ColumnType.DATE }, { name: 'region', type: ColumnType.DIMENSION }, { name: 'sales', type: ColumnType.METRIC }],
    };
    const rule = (over: any): any => ({ id: 'r', name: 'Sales', datasetId: 'd', metric: 'sales', aggregation: 'SUM', status: 'active', severity: 'warning', timeRange: { type: 'this_month' }, ...over });
    const drop = { type: 'trend', direction: 'decreases', changePercent: 10, comparisonPeriod: 'previous_month' };

    it('does not report a drop early in a month that is level with the last', async () => {
        expect((await evaluateAlertRule(rule({ condition: drop }), dataset)).event).toBeNull();
        expect((await evaluateAlertRule(rule({ condition: drop, timeRange: { type: 'all_time' } }), dataset)).event).toBeNull();
    });
    it('compares with the same days of the month before when there is a drop', async () => {
        const halved = { ...dataset, rows: rows.map(r => (r.order_date >= '2026-11-01' ? { ...r, sales: 5 } : r)) };
        const { event } = await evaluateAlertRule(rule({ condition: drop }), halved);
        expect(event).toMatchObject({ currentValue: 25, previousValue: 50, changePercent: -50 });
    });
    it('fires a "fell below" alert when there are no sales at all', async () => {
        const { event } = await evaluateAlertRule(rule({ timeRange: { type: 'today' }, filters: [{ column: 'region', value: 'Scotland' }], condition: { type: 'threshold', operator: '<', value: 100 } }), dataset);
        expect(event?.currentValue).toBe(0);
    });
});

describe('the earlier period', () => {
    const window = (timeFilter: string, start: string, end: string, grain: string, comparison = 'previous_period') => {
        const w = comparisonWindow({ comparison, timeFilter, start, end, grain });
        return `${w.start} ${w.end}`;
    };
    it('is the one before the range picked', () => {
        expect(window('last_90_days', '2026-09-02', '2026-11-30', 'day')).toBe('2026-06-04 2026-09-01');
        expect(window('this_month', '2026-11-01', '2026-11-12', 'month')).toBe('2026-10-01 2026-10-12');
        expect(window('last_3_months', '2026-08-16', '2026-11-15', 'month')).toBe('2026-05-16 2026-08-15');
    });
    it('compares whole months with whole months', () => {
        expect(window('this_month', '2026-11-01', '2026-11-30', 'month')).toBe('2026-10-01 2026-10-31');
        expect(window('this_month', '2025-02-01', '2025-02-28', 'year', 'same_period_last_n')).toBe('2024-02-01 2024-02-29');
    });
});

describe('import', () => {
    const load = (rows: any[]) => runETLPipeline(rows, 'file.csv').rows;
    it('keeps the region NA among other codes, and still reads NA as blank elsewhere', () => {
        expect(load(Array.from({ length: 30 }, (_, i) => ({ date: day(i), region: ['NA', 'EU', 'APAC'][i % 3], sales: '1' })))[0].region).toBe('NA');
        expect(load(Array.from({ length: 30 }, (_, i) => ({ date: day(i), city: ['NA', 'London', 'Leeds'][i % 3], sales: '1' })))[0].city).not.toBe('NA');
    });
    it('keeps products whose name starts with Total, and removes real total lines', () => {
        const products = Array.from({ length: 40 }, (_, i) => ({ date: day(i), product: ['Total Gym', 'Total Care', 'Grand Total Cereal', 'Soap'][i % 4], sales: String(i + 1) }));
        expect(load(products)).toHaveLength(40);
        expect(load([...products.map(p => ({ ...p, product: 'Soap' })), { date: '', product: 'Total', sales: '820' }])).toHaveLength(40);
    });
});

describe('reports', () => {
    it('does not call a part-covered first month a collapse', () => {
        const rows = Array.from({ length: 400 }, (_, i) => ({ order_date: day(i, '2025-10-25'), product: ['Tea', 'Coffee', 'Cake'][i % 3], revenue: 100 + (i % 7) })).filter(r => r.order_date <= '2026-11-28');
        const dataset: any = { id: 's', name: 'orders.csv', rows, totalRows: rows.length, etlLogs: [], timeContext: { anchorDateColumn: 'order_date' }, columns: [{ name: 'order_date', type: ColumnType.DATE, originalType: 'string' }, { name: 'product', type: ColumnType.DIMENSION, originalType: 'string' }, { name: 'revenue', type: ColumnType.METRIC, originalType: 'number' }] };
        expect(JSON.stringify(buildDataStory(dataset, '').findings.filter(f => f.kind === 'anomaly'))).not.toContain('Oct 2025');
    });
});

describe('charts and cards', () => {
    it('never drops or reorders days, and cuts categories rather than rows', () => {
        const days = Array.from({ length: 150 }, (_, i) => ({ time_day: day(i), sum_sales: i % 50 }));
        expect(capCategoriesForRender(days, 'bar', 'time_day', 'sum_sales').rows).toEqual(days);
        const split = Array.from({ length: 60 }, (_, i) => ['Online', 'Shop'].map(channel => ({ customer: `C${i}`, channel, sum_sales: i }))).flat();
        expect(capCategoriesForRender(split, 'bar', 'customer', 'sum_sales').rows).toHaveLength(120);
    });
    it('does not turn averages into shares of a whole', () => {
        expect(arcLegendMode('avg_revenue', [10, 20]).labels).toBe('own-value');
        expect(arcLegendMode('sum_revenue', [10, 20]).labels).toBe('share');
    });
    it('keeps a share-of-total card a share when it is refreshed', async () => {
        const rows = [{ product: 'Tea', sales: 30 }, { product: 'Cake', sales: 70 }];
        const dataset: any = { id: 'd', name: 'x', rows, totalRows: 2, etlLogs: [], columns: [{ name: 'product', type: ColumnType.DIMENSION }, { name: 'sales', type: ColumnType.METRIC }] };
        const card: any = { id: 'c', title: 'Share', width: 'half', result: { data: [], xKey: 'product', yKey: 'calc_percent_of_total', yLabel: '% of total', insight: '', sql: '', queryConfig: { metric: 'sales', aggregation: 'SUM', dimension: 'product', sort: 'desc' } } };
        const { result } = await rebuildDashboardItem(card, dataset);
        expect(result.yKey).toBe('calc_percent_of_total');
        expect(result.data.map((r: any) => [r.product, r.calc_percent_of_total])).toEqual([['Cake', 70], ['Tea', 30]]);
    });
    it('refreshes a card that is one overall figure', async () => {
        const dataset: any = { id: 'd', name: 'x', rows: [{ sales: 20 }, { sales: 30 }], totalRows: 2, etlLogs: [], columns: [{ name: 'sales', type: ColumnType.METRIC }] };
        const card: any = { id: 'c', title: 'Total', width: 'half', result: { data: [], xKey: 'dim', yKey: 'metric', yLabel: '', insight: '', sql: '', vis: 'kpiCard', queryConfig: { metric: 'sales', aggregation: 'SUM', dimension: '' } } };
        const { result } = await rebuildDashboardItem(card, dataset);
        expect(result.data[0][result.yKey]).toBe(50);
    });
    it('takes a top-N share from everything, not from those listed', () => {
        const result: any = { xKey: 'product', yKey: 'sum_sales', yLabel: 'Sales', data: [{ product: 'A', sum_sales: 50 }], allGroups: [{ product: 'A', sum_sales: 50 }, { product: 'B', sum_sales: 50 }], config: { aggregation: 'SUM', limit: 1 } };
        expect(calculatedResult(result, 'percent_of_total').data[0].calc_percent_of_total).toBe(50);
    });
    it('names the dates it compares with and uses whole-period figures', () => {
        const sentence = describeComparison({ data: [{ sum_sales: 1, previous_value: 1 }], yKey: 'sum_sales', comparisonTotals: { now: 150, before: 100 }, comparisonDates: { start: '2026-10-01', end: '2026-10-31' }, config: { comparison: 'previous_period', timeFilter: 'this_month', aggregation: 'SUM' } } as any);
        expect(sentence).toBe('In total: 150 against 100 in the month before, 1 Oct to 31 Oct 2026 (+50.0%).');
    });
});
