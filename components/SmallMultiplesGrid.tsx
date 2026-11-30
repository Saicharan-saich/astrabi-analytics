import React, { useMemo, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { ChartVisualization } from './ChartVisualization';
import { ChartFocus, FocusTable, FocusViewSwitch } from './ChartFocus';
import { FormattingConfig } from '../types';
import type { ChartPointSelection } from '../utils/explore';

interface SmallMultiplesGridProps {
    data: any[];
    xKey: string;
    yKey: string;
    yLabel: string;
    splitKey: string;        // dimension column to facet by
    seriesKey?: string;
    chartType: string;
    formatting?: FormattingConfig;
    config?: any;
    /** Click-to-explore; the panel's value is passed as the facet. */
    onPointSelect?: (selection: ChartPointSelection) => void;
}

/**
 * Small Multiples Grid — renders one mini chart per unique value of `splitKey`.
 * All facets share the same Y-axis range for fair visual comparison.
 * Works generically with any dimension + any measure + any time grain.
 */
export const SmallMultiplesGrid: React.FC<SmallMultiplesGridProps> = ({
    data, xKey, yKey, yLabel, splitKey, seriesKey, chartType, formatting, config, onPointSelect
}) => {
    // 1) Group data by the split dimension
    const { groups, globalMin, globalMax, sortedKeys } = useMemo(() => {
        const map = new Map<string, any[]>();
        let min = Infinity;
        let max = -Infinity;

        for (const row of data) {
            const key = String(row[splitKey] ?? 'Unknown');
            if (!map.has(key)) map.set(key, []);
            map.get(key)!.push(row);

            const val = Number(row[yKey]) || 0;
            if (val < min) min = val;
            if (val > max) max = val;
        }

        // Keep time facets chronological; rank other facets by measure size.
        const isTimeFacet = /period|date|year|month|quarter/i.test(splitKey);
        const chronological = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
        const sorted = Array.from(map.entries())
            .sort((a, b) => {
                if (isTimeFacet) return chronological.compare(a[0], b[0]);
                const totalA = a[1].reduce((s: number, r: any) => s + (Number(r[yKey]) || 0), 0);
                const totalB = b[1].reduce((s: number, r: any) => s + (Number(r[yKey]) || 0), 0);
                return totalB - totalA;
            })
            .map(([key]) => key);

        return {
            groups: map,
            globalMin: min === Infinity ? 0 : Math.min(0, min * 1.1),
            globalMax: max === -Infinity || max <= 0 ? 1 : max * 1.1,
            sortedKeys: sorted
        };
    }, [data, splitKey, yKey]);

    // 2) Compute total for each group (for the header badge)
    const groupTotals = useMemo(() => {
        const totals: Record<string, number> = {};
        for (const [key, rows] of groups) {
            totals[key] = rows.reduce((s: number, r: any) => s + (Number(r[yKey]) || 0), 0);
        }
        return totals;
    }, [groups, yKey]);

    // Effective chart type for facets (force line/area for time-series small multiples)
    const facetChartType = ['line', 'area', 'stackedArea', 'steppedLine', 'curvedLine'].includes(chartType) ? 'line' : 'bar';

    // Strip comparison from config for facets
    const facetConfig = config ? { ...config, comparison: 'none' as const } : undefined;

    // Honor an explicit label setting in every panel; a compact view must not
    // silently ignore the user's Labels control.
    const facetFormatting: FormattingConfig = {
        ...formatting,
        showDataLabels: formatting?.showDataLabels ?? false,
        tableCalculations: [],
    } as FormattingConfig;

    // One panel opened full screen, to look at it properly.
    const [focused, setFocused] = useState<string | null>(null);
    const [focusView, setFocusView] = useState<'chart' | 'table'>('chart');
    const [sameScale, setSameScale] = useState(false);
    const focusIndex = focused === null ? -1 : sortedKeys.indexOf(focused);
    const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 });

    return (
        <div className="w-full h-full overflow-auto p-2">
            {/* Header */}
            <div className="flex items-center gap-3 mb-3 px-2">
                <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                        Small Multiples
                    </span>
                </div>
                <span className="text-xs text-slate-400">
                    {yLabel} by {xKey.replace(/_/g, ' ')} — split by <strong className="text-slate-600">{splitKey.replace(/_/g, ' ')}</strong>
                </span>
                <span className="text-[11px] bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full font-bold">
                    {sortedKeys.length} panels
                </span>
            </div>

            {/* Grid of mini charts */}
            <div
                className="grid gap-3"
                style={{
                    gridTemplateColumns: sortedKeys.length === 1
                        ? '1fr'
                        : sortedKeys.length <= 2
                        ? 'repeat(2, 1fr)'
                        : sortedKeys.length <= 6
                            ? 'repeat(3, 1fr)'
                            : 'repeat(4, 1fr)'
                }}
            >
                {sortedKeys.map(dimensionValue => {
                    const rows = groups.get(dimensionValue) || [];
                    const total = groupTotals[dimensionValue] || 0;

                    return (
                        <div
                            key={dimensionValue}
                            className="qi-facet-card overflow-hidden flex flex-col"
                        >
                            {/* Facet Header */}
                            <div className="qi-facet-head">
                                <button type="button" className="qi-facet-name" title={dimensionValue} onClick={() => { setFocused(dimensionValue); setFocusView('chart'); }}>
                                    {dimensionValue}
                                </button>
                                <span className="qi-facet-total">{fmt(total)}</span>
                                <button
                                    type="button"
                                    className="qi-facet-expand"
                                    aria-label={`Expand ${dimensionValue}`}
                                    title="Full screen"
                                    onClick={() => { setFocused(dimensionValue); setFocusView('chart'); }}
                                >
                                    <Maximize2 className="h-3.5 w-3.5" aria-hidden />
                                </button>
                            </div>

                            {/* Mini Chart */}
                            <div className="h-[200px] p-1">
                                <ChartVisualization
                                    data={rows}
                                    config={facetConfig}
                                    xKey={xKey}
                                    yKey={yKey}
                                    yLabel={yLabel}
                                    chartType={facetChartType as any}
                                    seriesKey={seriesKey}
                                    axisRange={{ min: globalMin, max: globalMax }}
                                    disableAutoSeries={!seriesKey}
                                    onChartTypeChange={() => { }}
                                    formatting={facetFormatting}
                                    hideControls={true}
                                    compact={true}
                                    onPointSelect={onPointSelect ? (selection) => onPointSelect({ ...selection, facetKey: splitKey, facetValue: dimensionValue }) : undefined}
                                />
                            </div>
                        </div>
                    );
                })}
            </div>

            {focused !== null && focusIndex >= 0 && (
                <ChartFocus
                    title={focused}
                    badge={fmt(groupTotals[focused] || 0)}
                    subtitle={<>{yLabel} by {xKey.replace(/_/g, ' ')} · {splitKey.replace(/_/g, ' ')}: <strong>{focused}</strong></>}
                    position={`${focusIndex + 1} of ${sortedKeys.length}`}
                    onPrevious={focusIndex > 0 ? () => setFocused(sortedKeys[focusIndex - 1]) : undefined}
                    onNext={focusIndex < sortedKeys.length - 1 ? () => setFocused(sortedKeys[focusIndex + 1]) : undefined}
                    onClose={() => setFocused(null)}
                    tools={<>
                        {focusView === 'chart' && (
                            <label className="qi-focus-check">
                                <input type="checkbox" checked={sameScale} onChange={e => setSameScale(e.target.checked)} />
                                Same scale as the grid
                            </label>
                        )}
                        <FocusViewSwitch view={focusView} onChange={setFocusView} />
                    </>}
                >
                    {focusView === 'chart' ? (
                        <div className="qi-focus-chart">
                            <ChartVisualization
                                key={focused}
                                data={groups.get(focused) || []}
                                config={facetConfig}
                                xKey={xKey}
                                yKey={yKey}
                                yLabel={yLabel}
                                chartType={facetChartType as any}
                                seriesKey={seriesKey}
                                axisRange={sameScale ? { min: globalMin, max: globalMax } : undefined}
                                disableAutoSeries={!seriesKey}
                                onChartTypeChange={() => { }}
                                formatting={{ ...facetFormatting, showXAxis: true, showYAxis: true }}
                                hideControls={true}
                                onPointSelect={onPointSelect ? (selection) => { setFocused(null); onPointSelect({ ...selection, facetKey: splitKey, facetValue: focused }); } : undefined}
                            />
                        </div>
                    ) : (
                        <FocusTable
                            rows={groups.get(focused) || []}
                            columns={[
                                { key: xKey, label: xKey.replace(/_/g, ' ') },
                                ...(seriesKey ? [{ key: seriesKey, label: seriesKey.replace(/_/g, ' ') }] : []),
                                { key: yKey, label: yLabel, numeric: true },
                            ]}
                        />
                    )}
                </ChartFocus>
            )}
        </div>
    );
};
