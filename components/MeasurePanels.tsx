import React from 'react';
import { ChartVisualization } from './ChartVisualization';
import { SmallMultiplesGrid } from './SmallMultiplesGrid';
import type { FormattingConfig } from '../types';
import type { ChartPointSelection } from '../utils/explore';
import { measureLabel } from '../utils/resultTable';

interface MeasurePanelsProps {
    measureKeys: string[];
    /** Also split into small multiples by this column, within each number. */
    facetKey?: string;
    data: Record<string, any>[];
    config?: any;
    xKey: string;
    seriesKey?: string;
    chartType: string;
    formatting?: FormattingConfig;
    onPointSelect?: (selection: ChartPointSelection) => void;
    /** Chart controls (type, style, labels…), shown once on the first panel; they apply to every panel. */
    controls?: Partial<React.ComponentProps<typeof ChartVisualization>>;
}

/**
 * One chart per number (Revenue, then Profit), each with the same split and the
 * same order along the bottom. Every number keeps its own scale and units.
 */
export const MeasurePanels: React.FC<MeasurePanelsProps> = ({
    measureKeys, facetKey, data, config, xKey, seriesKey, chartType, formatting, onPointSelect, controls,
}) => {
    // Each panel draws a single number; the others have panels of their own.
    const panelConfig = config ? { ...config, secondaryMetrics: [], comparison: 'none' as const } : undefined;
    return (
        <div className="qi-measure-panels flex h-full w-full flex-col gap-3 overflow-auto">
            {measureKeys.map((key, index) => (
                <section key={key} className="qi-facet-card flex flex-1 flex-col" style={{ minHeight: !controls ? 200 : index === 0 && !facetKey ? 320 : 240 }} aria-label={measureLabel(key)}>
                    <div className="qi-facet-head"><span className="qi-facet-name">{measureLabel(key)}</span></div>
                    <div className="min-h-0 flex-1 p-1">
                        {facetKey ? (
                            <SmallMultiplesGrid
                                data={data} config={panelConfig} xKey={xKey} yKey={key} yLabel={measureLabel(key)}
                                splitKey={facetKey} seriesKey={seriesKey} chartType={chartType} formatting={formatting}
                                onPointSelect={onPointSelect}
                            />
                        ) : (
                            <ChartVisualization
                                key={`${key}-${chartType}`}
                                data={data} config={panelConfig} xKey={xKey} yKey={key} yLabel={measureLabel(key)}
                                chartType={chartType as any} seriesKey={seriesKey} onChartTypeChange={() => {}}
                                formatting={formatting} onPointSelect={onPointSelect}
                                {...(controls && index === 0 ? controls : { hideControls: true })}
                            />
                        )}
                    </div>
                </section>
            ))}
        </div>
    );
};
