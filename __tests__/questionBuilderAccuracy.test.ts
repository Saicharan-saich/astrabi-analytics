/**
 * Answers a Question Builder user acts on: the earlier period really is the
 * same period, "last N days" is N days, a large genuine order is not called
 * impossible, and no number or split that was asked for is left off.
 */
import { describe, expect, it } from 'vitest';
import { runAnalysis } from '../services/analysisEngine';
import { getDates, trailingWindowStart } from '../services/dateHelpers';
import { resolveTimeRange } from '../services/resolveTimeRange';
import { resolveDimensionVisualization } from '../utils/dimensionVisualization';
import { suspectValues } from '../utils/plausibility';
import { measureLabel, resultTableColumns } from '../utils/resultTable';
import { AnalysisType, ColumnType, TimeGrain, type Dataset } from '../types';

// One order on the first of every month, Jan 2025 – Nov 2026, in two regions.
const rows = ['2025', '2026'].flatMap(year => Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, '0')}-01`))
    .filter(date => date <= '2026-11-30')
    .flatMap(order_date => ['London', 'Wales'].map(region => ({ order_date, region, revenue: order_date < '2026' ? 10 : 15 })));
const dataset: Dataset = {
    id: 'accuracy', name: 'orders.csv', rows, totalRows: rows.length, etlLogs: [],
    columns: [
        { name: 'order_date', type: ColumnType.DATE, originalType: 'string' },
        { name: 'region', type: ColumnType.DIMENSION, originalType: 'string' },
        { name: 'revenue', type: ColumnType.METRIC, originalType: 'number' },
    ],
} as Dataset;
const ask = (over: Record<string, unknown>) => runAnalysis(dataset, {
    questionId: 'custom_builder', metric: 'revenue', dimension: 'region', aggregation: 'SUM', timeGrain: TimeGrain.RAW,
    analysisType: AnalysisType.STANDARD, filters: {}, asOfDate: '2026-11-30', comparison: 'same_period_last_n', comparisonOffset: 1, ...over,
} as any);

describe('compared with the same period earlier, split by a category', () => {
    it('compares this quarter so far with the same months a year earlier, not the whole year', async () => {
        const { data, yKey } = await ask({ timeFilter: 'this_quarter', comparisonGrain: 'year' });
        const london = data.find(row => row.region === 'London');
        expect(london[yKey]).toBe(30); // Oct + Nov 2026
        expect(london.previous_value).toBe(20); // Oct + Nov 2025, not 120 for all of 2025
        expect(london.growth_pct).toBeCloseTo(50);
    });

    it('moves back by the number of periods chosen instead of adding them together', async () => {
        const { data } = await ask({ timeFilter: 'this_month', comparisonGrain: 'month', comparisonOffset: 2 });
        expect(data.find(row => row.region === 'London').previous_value).toBe(15); // Sep alone, not Sep + Oct
    });
});

describe('rolling windows include the as-of date once', () => {
    const days = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;

    it.each([['last_7_days', 7], ['last_30_days', 30], ['last_90_days', 90], ['last_45_days', 45], ['last_2_weeks', 14]])('%s covers %i days', (filter, expected) => {
        const range = resolveTimeRange(filter, getDates('2026-11-30'))!;
        expect(range.end).toBe('2026-11-30');
        expect(days(range.start, range.end)).toBe(expected);
    });

    it('starts months and years the day after, and clamps short months', () => {
        expect(trailingWindowStart('2026-06-15', 3, 'months')).toBe('2026-03-16');
        expect(trailingWindowStart('2026-06-15', 1, 'years')).toBe('2025-06-16');
        expect(trailingWindowStart('2026-03-31', 1, 'months')).toBe('2026-03-01');
    });
});

describe('values that cannot be right', () => {
    // Mostly small baskets, with wholesale orders climbing steadily to the largest.
    const baskets = Array.from({ length: 400 }, (_, i) => 5 + (i % 40));
    const wholesale = [120, 180, 240, 310, 390, 480, 560, 640, 720, 810, 898, 994];

    it('leaves a large order alone when others lead up to it', () => {
        expect(suspectValues([...baskets, ...wholesale], 'revenue')).toEqual([]);
    });

    it('still catches typing errors that stand apart, one or several', () => {
        expect(suspectValues([...baskets, ...wholesale, 99400], 'revenue').map(v => v.value)).toEqual([99400]);
        expect(suspectValues([...baskets, 48000, 99400], 'revenue').map(v => v.value)).toEqual([48000, 99400]);
        expect(suspectValues([...baskets, -99400], 'revenue').map(v => v.value)).toEqual([-99400]);
    });
});

describe('every number and split asked for is shown', () => {
    const data = ['London', 'Wales'].flatMap(region => ['Online', 'Wholesale'].map((channel, i) => ({ region, channel, sum_revenue: 100 + i, sum_profit: 40 + i })));
    const config = { dimension: 'region', secondaryDimensions: ['channel'], secondaryMetrics: ['profit'] } as any;

    it('gives each number its own panel when a split already uses the colours', () => {
        const layout = resolveDimensionVisualization(data, 'region', 'sum_revenue', config, 'auto', ['sum_profit']);
        expect(layout.seriesKey).toBe('channel');
        expect(layout.measureKeys).toEqual(['sum_revenue', 'sum_profit']);
    });

    it('keeps one chart when there is no split, or only one number', () => {
        expect(resolveDimensionVisualization(data, 'region', 'sum_revenue', { dimension: 'region' }, 'auto', ['sum_profit']).measureKeys).toBeUndefined();
        expect(resolveDimensionVisualization(data, 'region', 'sum_revenue', config, 'auto').measureKeys).toBeUndefined();
    });

    it('lists the split, both numbers and any comparison in the Data tab', () => {
        const base = { data, xKey: 'region', yKey: 'sum_revenue', secondaryYKeys: ['sum_profit'], config };
        expect(resultTableColumns(base).map(c => c.key)).toEqual(['region', 'channel', 'sum_revenue', 'sum_profit']);
        const compared = { data: [{ region: 'London', sum_revenue: 30, previous_value: 20, growth_pct: 50 }], xKey: 'region', yKey: 'sum_revenue', config: { comparison: 'same_period_last_n' } as any };
        expect(resultTableColumns(compared).map(c => c.key)).toEqual(['region', 'sum_revenue', 'previous_value', 'growth_pct']);
        expect(measureLabel('sum_profit')).toBe('Profit');
    });
});
