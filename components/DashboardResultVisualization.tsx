import React, { useMemo } from 'react';
import { AnalysisResult, FormattingConfig } from '../types';
import { resolveDimensionVisualization } from '../utils/dimensionVisualization';
import { ChartVisualization } from './ChartVisualization';
import { MeasurePanels } from './MeasurePanels';
import { SmallMultiplesGrid } from './SmallMultiplesGrid';
import type { ChartPointSelection } from '../utils/explore';

interface DashboardResultVisualizationProps {
    result: AnalysisResult;
    data: Record<string, any>[];
    formatting?: FormattingConfig;
    onPointSelect?: (selection: ChartPointSelection) => void;
}

/** Replays the same dimensional layout in dashboard cards and presentation. */
export const DashboardResultVisualization: React.FC<DashboardResultVisualizationProps> = ({ result, data, formatting, onPointSelect }) => {
    const layout = useMemo(() => resolveDimensionVisualization(
        data, result.xKey, result.yKey, result.config,
        result.visualizationMode || 'auto', result.secondaryYKeys,
    ), [data, result.xKey, result.yKey, result.config, result.visualizationMode, result.secondaryYKeys]);
    const chartType = (result.vis || 'bar') as any;

    if (layout.measureKeys) {
        return (
            <MeasurePanels
                measureKeys={layout.measureKeys}
                facetKey={layout.useGrid ? layout.facetKey : undefined}
                data={layout.rows}
                config={result.config}
                xKey={result.xKey}
                seriesKey={layout.seriesKey}
                chartType={chartType}
                formatting={formatting}
                onPointSelect={onPointSelect}
            />
        );
    }

    if (layout.useGrid && layout.facetKey && chartType !== 'kpiCard') {
        return (
            <SmallMultiplesGrid
                data={layout.rows}
                config={result.config}
                xKey={result.xKey}
                yKey={result.yKey}
                yLabel={result.yLabel}
                splitKey={layout.facetKey}
                seriesKey={layout.seriesKey}
                chartType={chartType}
                formatting={formatting}
                onPointSelect={onPointSelect}
            />
        );
    }

    return (
        <ChartVisualization
            config={result.config}
            data={layout.rows}
            xKey={result.xKey}
            yKey={result.yKey}
            yLabel={result.yLabel}
            chartType={chartType}
            seriesKey={layout.seriesKey}
            disableAutoSeries={layout.groupedDimensions.length > 1 && !layout.seriesKey}
            onChartTypeChange={() => {}}
            formatting={formatting}
            hideControls
            onPointSelect={onPointSelect}
            whole={result}
        />
    );
};
