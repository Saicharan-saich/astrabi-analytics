import { periodPositions } from './timeBuckets';

export type TableCalculation =
    | 'none'
    | 'percent_of_total'
    | 'rank_asc'
    | 'rank_desc'
    | 'running_total'
    | 'moving_avg'
    | 'pct_diff_from_prev'
    | 'diff_from_prev'
    | 'percentile'
    | 'std_dev'
    | 'z_score'
    | 'variance'
    | 'linear_forecast';

export interface TableCalculationComparison {
    /**
     * Previous uses the current chart result order. Selected value applies one
     * category's value as the baseline for every visible row.
     */
    mode: 'previous' | 'selected_value';
    referenceValue?: string;
    /** Supplied by the chart so the utility can resolve the selected category. */
    dimensionKey?: string;
}

/** What a calculation needs to know beyond the rows on screen. */
export interface CalculationContext {
    /** Every group, when the rows are only the top or bottom N: shares and ranks are of all of them. */
    allRows?: any[];
    /** The time column, when the rows run over time: "previous" is the period before, whatever the sort. */
    timeKey?: string;
    /** Further splits (channel): each has its own running total and its own previous period. */
    splitKeys?: string[];
    /** Totals and counts: a split with no row in a period had 0 there. */
    additive?: boolean;
}

/** Totals and counts add up. Averages, highs, lows and different customers do not. */
export const addsUp = (aggregation?: string): boolean => ['SUM', 'COUNT', 'COUNT_ALL'].includes(String(aggregation || 'SUM').toUpperCase());

/** Why a calculation cannot be used with this kind of number, if it cannot. */
export function calculationBlockedReason(calculation: TableCalculation, aggregation?: string): string {
    return ['percent_of_total', 'running_total'].includes(calculation) && !addsUp(aggregation)
        ? 'Needs a Total or a Count: averages, highs, lows and different items do not add up' : '';
}

const numberOrNull = (value: any): number | null => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

/**
 * For each row, its split's values in time order and where the row stands among
 * them. Periods with no row are there too: 0 for a total, blank for an average.
 */
function seriesOf(data: any[], yKey: string, context?: CalculationContext): { values: (number | null)[]; at: number }[] {
    const splitKeys = context?.splitKeys || [];
    const periods = context?.timeKey ? periodPositions([...new Set(data.map(row => String(row[context.timeKey!])))]) : null;
    const series = new Map<string, (number | null)[]>();
    const places = data.map(row => {
        const split = splitKeys.map(key => String(row[key])).join('\u0001');
        if (!series.has(split)) series.set(split, periods ? new Array(periods.length).fill(context?.additive ? 0 : null) : []);
        const values = series.get(split)!;
        const at = periods ? periods.at.get(String(row[context!.timeKey!]))! : values.length;
        values[at] = numberOrNull(row[yKey]);
        return { values, at };
    });
    return places;
}

export interface CalculationResult {
    transformedData: any[];
    yLabel: string;
    suggestedNumberFormat: 'raw' | 'currency_usd' | 'currency_eur' | 'percent' | 'compact';
}

/**
 * Apply a table calculation to transform chart data
 */
export function applyTableCalculation(
    data: any[],
    yKey: string,
    calculation: TableCalculation,
    originalYLabel: string,
    originalNumberFormat: string = 'raw',
    outputKey?: string,
    movingAvgWindow: number = 3,
    comparison?: TableCalculationComparison,
    /** The query kept only the top N groups: shares are then of those N, not of everything. */
    limitedTo?: number,
    context?: CalculationContext,
): CalculationResult {

    if (!data || data.length === 0 || calculation === 'none') {
        return {
            transformedData: data,
            yLabel: originalYLabel,
            suggestedNumberFormat: originalNumberFormat as any
        };
    }

    let transformedData: any[];
    let yLabel: string;
    let suggestedNumberFormat: 'raw' | 'currency_usd' | 'currency_eur' | 'percent' | 'compact';

    const targetKey = outputKey || yKey;
    const referenceRow = comparison?.mode === 'selected_value' && comparison.dimensionKey && comparison.referenceValue !== undefined
        ? data.find(row => String(row[comparison.dimensionKey!]) === String(comparison.referenceValue))
        : undefined;
    const referenceBaseline = referenceRow ? Number(referenceRow[yKey]) || 0 : undefined;
    const hasSelectedBaseline = referenceBaseline !== undefined;
    const selectedBaselineLabel = comparison?.referenceValue || 'selected value';
    const everyValue = (context?.allRows || data).map(row => numberOrNull(row[yKey])).filter((v): v is number => v !== null);

    switch (calculation) {
        case 'percent_of_total': {
            const total = everyValue.reduce((sum, value) => sum + value, 0);
            transformedData = data.map(row => {
                const value = numberOrNull(row[yKey]);
                return { ...row, [targetKey]: value === null ? null : total === 0 ? 0 : (value / total) * 100 };
            });
            // Without the other groups, the shares add up to 100% of those N only: say so.
            yLabel = !context?.allRows && limitedTo && limitedTo > 0 && data.length >= limitedTo
                ? `% of the top ${data.length} shown (${originalYLabel})`
                : `% of Total (${originalYLabel})`;
            suggestedNumberFormat = 'percent';
            break;
        }

        case 'rank_asc': {
            // Equal values share a place, and the place is among every group, not only those listed.
            transformedData = data.map(row => {
                const value = numberOrNull(row[yKey]);
                return { ...row, [targetKey]: value === null ? null : 1 + everyValue.filter(other => other < value).length };
            });
            yLabel = `Rank (Ascending) of ${originalYLabel}`;
            suggestedNumberFormat = 'raw';
            break;
        }

        case 'rank_desc': {
            // Equal values share a place, and the place is among every group, not only those listed.
            transformedData = data.map(row => {
                const value = numberOrNull(row[yKey]);
                return { ...row, [targetKey]: value === null ? null : 1 + everyValue.filter(other => other > value).length };
            });
            yLabel = `Rank (Descending) of ${originalYLabel}`;
            suggestedNumberFormat = 'raw';
            break;
        }

        case 'running_total': {
            const places = seriesOf(data, yKey, context);
            const sums = new Map<(number | null)[], number[]>();
            transformedData = data.map((row, i) => {
                const { values, at } = places[i];
                if (!sums.has(values)) { let sum = 0; sums.set(values, values.map(value => (sum += value ?? 0))); }
                return { ...row, [targetKey]: sums.get(values)![at] };
            });
            yLabel = `Running Total of ${originalYLabel}`;
            suggestedNumberFormat = originalNumberFormat as any;
            break;
        }

        case 'moving_avg': {
            const w = Math.max(1, movingAvgWindow); // Ensure at least 1
            const places = seriesOf(data, yKey, context);
            transformedData = data.map((row, i) => {
                const { values, at } = places[i];
                const window = values.slice(Math.max(0, at - w + 1), at + 1).filter((value): value is number => value !== null);
                return { ...row, [targetKey]: window.length ? window.reduce((sum, value) => sum + value, 0) / window.length : null };
            });
            yLabel = `${w}-Period Moving Avg of ${originalYLabel}`;
            suggestedNumberFormat = originalNumberFormat as any;
            break;
        }

        case 'pct_diff_from_prev': {
            const places = hasSelectedBaseline ? [] : seriesOf(data, yKey, context);
            transformedData = data.map((row, i) => {
                const current = numberOrNull(row[yKey]);
                // The first period has nothing before it: no change, rather than a change of 0.
                const baseline = hasSelectedBaseline ? referenceBaseline! : places[i].at > 0 ? places[i].values[places[i].at - 1] : null;
                return { ...row, [targetKey]: current === null || baseline === null ? null : baseline === 0 ? null : ((current - baseline) / Math.abs(baseline)) * 100 };
            });
            yLabel = hasSelectedBaseline
                ? `% Change vs ${selectedBaselineLabel} (${originalYLabel})`
                : `% Change from Previous (${originalYLabel})`;
            suggestedNumberFormat = 'percent';
            break;
        }

        case 'diff_from_prev': {
            const places = hasSelectedBaseline ? [] : seriesOf(data, yKey, context);
            transformedData = data.map((row, i) => {
                const current = numberOrNull(row[yKey]);
                // The first period has nothing before it: no change, rather than a change of 0.
                const baseline = hasSelectedBaseline ? referenceBaseline! : places[i].at > 0 ? places[i].values[places[i].at - 1] : null;
                return { ...row, [targetKey]: current === null || baseline === null ? null : current - baseline };
            });
            yLabel = hasSelectedBaseline
                ? `Difference vs ${selectedBaselineLabel} (${originalYLabel})`
                : `Difference from Previous (${originalYLabel})`;
            suggestedNumberFormat = originalNumberFormat as any;
            break;
        }

        case 'percentile': {
            transformedData = data.map(row => {
                const value = numberOrNull(row[yKey]);
                return { ...row, [targetKey]: value === null ? null : (everyValue.filter(other => other <= value).length / everyValue.length) * 100 };
            });
            yLabel = `Percentile of ${originalYLabel}`;
            suggestedNumberFormat = 'percent';
            break;
        }

        case 'std_dev': {
            const values = data.map(row => Number(row[yKey]) || 0);
            const mean = values.reduce((s, v) => s + v, 0) / values.length;
            const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
            const stdDev = Math.sqrt(variance);
            transformedData = data.map(row => {
                const value = Number(row[yKey]) || 0;
                const deviations = (value - mean) / (stdDev || 1);
                return { ...row, [targetKey]: Number(deviations.toFixed(3)) };
            });
            yLabel = `Std Deviations from Mean (${originalYLabel})`;
            suggestedNumberFormat = 'raw';
            break;
        }

        case 'z_score': {
            const vals = data.map(row => Number(row[yKey]) || 0);
            const mu = vals.reduce((s, v) => s + v, 0) / vals.length;
            const sigma = Math.sqrt(vals.reduce((s, v) => s + (v - mu) ** 2, 0) / vals.length);
            transformedData = data.map(row => {
                const value = Number(row[yKey]) || 0;
                return { ...row, [targetKey]: sigma !== 0 ? Number(((value - mu) / sigma).toFixed(3)) : 0 };
            });
            yLabel = `Z-Score of ${originalYLabel}`;
            suggestedNumberFormat = 'raw';
            break;
        }

        case 'variance': {
            const valsV = data.map(row => Number(row[yKey]) || 0);
            const meanV = valsV.reduce((s, v) => s + v, 0) / valsV.length;
            transformedData = data.map(row => {
                const value = Number(row[yKey]) || 0;
                return { ...row, [targetKey]: Number(((value - meanV) ** 2).toFixed(2)) };
            });
            yLabel = `Variance of ${originalYLabel}`;
            suggestedNumberFormat = 'raw';
            break;
        }

        case 'linear_forecast': {
            // Linear regression: y = mx + b
            const n = data.length;
            const xs = data.map((_, i) => i);
            const ys = data.map(row => Number(row[yKey]) || 0);
            const sumX = xs.reduce((s, x) => s + x, 0);
            const sumY = ys.reduce((s, y) => s + y, 0);
            const sumXY = xs.reduce((s, x, i) => s + x * ys[i], 0);
            const sumXX = xs.reduce((s, x) => s + x * x, 0);
            const m = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX || 1);
            const b = (sumY - m * sumX) / n;

            transformedData = data.map((row, i) => ({
                ...row,
                [targetKey]: Number((m * i + b).toFixed(2)),
            }));
            yLabel = `Trend Line (${originalYLabel})`;
            suggestedNumberFormat = originalNumberFormat as any;
            break;
        }

        default:
            transformedData = data;
            yLabel = originalYLabel;
            suggestedNumberFormat = originalNumberFormat as any;
    }

    return {
        transformedData,
        yLabel,
        suggestedNumberFormat
    };
}

/**
 * Get display name for a table calculation
 */
export function getCalculationDisplayName(calculation: TableCalculation): string {
    const names: Record<TableCalculation, string> = {
        'none': 'None (Raw Values)',
        'percent_of_total': '% of Total',
        'rank_asc': 'Rank (Ascending)',
        'rank_desc': 'Rank (Descending)',
        'running_total': 'Running Total',
        'moving_avg': 'Moving Average',
        'pct_diff_from_prev': '% Difference from Previous',
        'diff_from_prev': 'Difference from Previous',
        'percentile': 'Percentile',
        'std_dev': 'Standard Deviation',
        'z_score': 'Z-Score',
        'variance': 'Variance',
        'linear_forecast': 'Trend Line (Forecast)',
    };
    return names[calculation] || 'Unknown';
}

/**
 * Get description for a table calculation
 */
export function getCalculationDescription(calculation: TableCalculation): string {
    const descriptions: Record<TableCalculation, string> = {
        'none': 'Show raw values without transformation',
        'percent_of_total': 'Show each value as % of grand total',
        'rank_asc': 'Show position from lowest to highest',
        'rank_desc': 'Show position from highest to lowest',
        'running_total': 'Show cumulative sum over time',
        'moving_avg': 'Smooth values with N-period average',
        'pct_diff_from_prev': 'Show % change from previous value',
        'diff_from_prev': 'Show absolute change from previous value',
        'percentile': 'Show statistical percentile ranking',
        'std_dev': 'Distance from mean in standard deviations',
        'z_score': 'Normalized distance from mean (µ=0, σ=1)',
        'variance': 'Squared deviation from the mean',
        'linear_forecast': 'Linear regression trend line overlay',
    };
    return descriptions[calculation] || '';
}

/**
 * Column metadata returned by applyMultipleCalculations
 */
export interface CalculatedColumn {
    key: string;           // e.g., 'calc_percent_of_total'
    label: string;         // e.g., '% of Total (Sales)'
    format: string;        // e.g., 'percent'
    calculation: TableCalculation;
}

/**
 * Apply multiple table calculations, each producing a separate output column.
 * The original yKey column is preserved untouched.
 */
export function applyMultipleCalculations(
    data: any[],
    yKey: string,
    calculations: TableCalculation[],
    originalYLabel: string,
    originalNumberFormat: string = 'raw',
    movingAvgWindow: number = 3,
    comparison?: TableCalculationComparison,
    context?: CalculationContext,
    limitedTo?: number,
): { transformedData: any[]; columns: CalculatedColumn[] } {
    // Filter out 'none'
    const activeCalcs = calculations.filter(c => c !== 'none');

    if (!data || data.length === 0 || activeCalcs.length === 0) {
        return { transformedData: data, columns: [] };
    }

    let mergedData = data.map(row => ({ ...row }));
    const columns: CalculatedColumn[] = [];

    for (const calc of activeCalcs) {
        const outputKey = `calc_${calc}`;
        const { transformedData: calcData, yLabel, suggestedNumberFormat } = applyTableCalculation(
            mergedData,
            yKey,
            calc,
            originalYLabel,
            originalNumberFormat,
            outputKey,
            movingAvgWindow,
            comparison,
            limitedTo,
            context,
        );

        // Merge the calculated column into mergedData
        mergedData = calcData;

        columns.push({
            key: outputKey,
            label: yLabel,
            format: suggestedNumberFormat,
            calculation: calc,
        });
    }

    return { transformedData: mergedData, columns };
}


const TIME_KEY = /^time_(day|week|month|quarter|year)$/;

/** The calculation context of a Question Builder answer. */
export function calculationContext(result: { xKey: string; allGroups?: any[]; config?: any }): CalculationContext {
    const timeKey = TIME_KEY.test(result.xKey) ? result.xKey : undefined;
    return {
        allRows: result.allGroups, timeKey,
        splitKeys: timeKey ? result.config?.secondaryDimensions || [] : [],
        additive: [...['SUM', 'COUNT', 'COUNT_ALL'], 'COUNT_DISTINCT'].includes(String(result.config?.aggregation || 'SUM').toUpperCase()),
    };
}
