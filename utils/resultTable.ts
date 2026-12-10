/**
 * The columns of a Question Builder answer, for the Data tab: everything the
 * question asked for, so rows that differ only by a second split (London ·
 * Online, London · Wholesale) can be told apart and no number is left out.
 */
import type { AnalysisResult } from '../types';
import { columnLabel } from './columnLabel';

export interface ResultColumn { key: string; label: string; kind: 'group' | 'number' | 'percent' }

/** "sum_profit" → "Profit", "avg_price" → "Average price". */
export function measureLabel(key: string): string {
    const match = key.match(/^(sum|avg|min|max|count_distinct|count)_(.+)$/i);
    if (!match) return columnLabel(key);
    const name = columnLabel(match[2]);
    const lead = { sum: '', avg: 'Average', min: 'Lowest', max: 'Highest', count: 'Count of', count_distinct: 'Number of different' }[match[1].toLowerCase()];
    return lead ? `${lead} ${name.charAt(0).toLowerCase()}${name.slice(1)}` : name;
}

export function resultTableColumns(result: Pick<AnalysisResult, 'data' | 'xKey' | 'yKey' | 'secondaryYKeys' | 'config'>): ResultColumn[] {
    const rows = result.data || [];
    const has = (key: string) => rows.some((row: any) => row[key] !== undefined && row[key] !== null);
    const heading = (key: string) => key.replace(/_/g, ' ');
    const groups = [...new Set([result.xKey, ...((result.config as any)?.secondaryDimensions || [])])].filter(key => key === result.xKey || has(key));
    const numbers = [...new Set([result.yKey, ...(result.secondaryYKeys || [])])].filter(key => !groups.includes(key) && (key === result.yKey || has(key)));
    const comparison = (result.config as any)?.comparison;
    const compared = Boolean(comparison && comparison !== 'none') && has('previous_value');
    return [
        ...groups.map(key => ({ key, label: heading(key), kind: 'group' as const })),
        ...numbers.map(key => ({ key, label: heading(key), kind: 'number' as const })),
        ...(compared ? [
            { key: 'previous_value', label: 'Earlier period', kind: 'number' as const },
            { key: 'growth_pct', label: '% change', kind: 'percent' as const },
        ] : []),
    ];
}
