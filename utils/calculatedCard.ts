import type { AnalysisResult, FormattingConfig } from '../types';
import { applyMultipleCalculations, calculationContext, type TableCalculation } from './tableCalculations';

/** The calculation a saved card shows ("calc_percent_of_total"), or null for a plain one. */
export const cardCalculation = (yKey: string): TableCalculation | null =>
    (yKey?.startsWith('calc_') ? yKey.slice(5) as TableCalculation : null);

/**
 * Turn an answer into its calculated view (share of the total, running total…).
 * Pinning and refreshing both use this, so a refreshed card is still the
 * calculation it was pinned as and never the plain figures under a % label.
 */
export function calculatedResult(result: AnalysisResult, calculation: TableCalculation, formatting?: FormattingConfig): AnalysisResult {
    const { transformedData, columns } = applyMultipleCalculations(
        (result.data || []).map(({ previous_value, growth_pct, ...row }: any) => row), result.yKey, [calculation], result.yLabel,
        'raw', formatting?.movingAvgWindow || 3,
        formatting?.tableCalculationComparison ? { ...formatting.tableCalculationComparison, dimensionKey: result.xKey } : undefined,
        calculationContext(result), result.config?.limit,
    );
    const column = columns[0];
    if (!column) return result;
    return {
        ...result, yKey: column.key, yLabel: column.label, comparisonTotals: undefined, overall: undefined, allGroups: undefined, secondaryYKeys: undefined,
        data: transformedData.map(row => Object.fromEntries(Object.entries(row).filter(([key, value]) => key === result.xKey || key === column.key || typeof value !== 'number'))),
    };
}
