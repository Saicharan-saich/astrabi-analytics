import { fillMonthlyGaps } from '../services/ai-sql/numberChecks';
import React, { useMemo, useRef, useCallback, useState, useEffect } from 'react';
import { decimalsFor, isCountName, isRateName } from '../utils/numberKind';
import { seriesName } from '../utils/seriesName';
// html2canvas is only needed when the user exports a chart to PNG — load it
// lazily so it stays out of the initial bundle.
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Title,
    Tooltip,
    Legend,
    Filler,
    Plugin, // Import Plugin type
    RadialLinearScale,
    DoughnutController,
    PieController,
    BarController,
    LineController,
    ScatterController,
} from 'chart.js';
import { Chart, Bar, Line, Pie, Doughnut, PolarArea, Radar, Scatter, Bubble } from 'react-chartjs-2';
import { TreemapController, TreemapElement } from 'chartjs-chart-treemap';
import {
    BarChart2, LineChart as LineChartIcon, TrendingUp, PieChart as PieIcon,
    Activity, Grid, Disc, Palette, Download, ZoomIn, ZoomOut, RotateCcw, Globe, X, Maximize2, Minimize2,
    LayoutGrid, Circle, Hexagon, ScatterChart, CircleDot, ChevronDown, Sparkles
} from 'lucide-react';
import { canvasMeasure, fitAxisLabel, readableInkOn, truncateToWidth } from '../utils/axisLabels';

// Register Chart.js components
ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Title,
    Tooltip,
    Legend,
    Filler,
    RadialLinearScale,
    DoughnutController,
    PieController,
    // Mixed charts (combo, lollipop) use the generic <Chart> and need every
    // controller their datasets reference to be registered up front.
    BarController,
    LineController,
    ScatterController,
    TreemapController,
    TreemapElement
);

// Charts use the same typeface as the rest of the UI (Inter, see index.css)
// so axis ticks, legends and tooltips read as part of the interface.
const CHART_FONT_FAMILY = "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif";
/** Charts a target or budget line can be drawn across. */
const TARGET_CHARTS = new Set(['bar', 'horizontalBar', 'line', 'area', 'steppedLine', 'curvedLine', 'lollipop', 'combo', 'groupedBar', 'stackedBar', 'column']);
ChartJS.defaults.font.family = CHART_FONT_FAMILY;

import { Dataset, ColumnType, AggregationType, QueryConfig, AnalysisResult, TimeGrain, AnalysisType, ChartConfig, FormattingConfig } from '../types';
import { applyTableCalculation, calculationContext } from '../utils/tableCalculations';
import { capCategoriesForRender } from '../utils/chartCategoryCap';
import {
    FONT_SIZES,
    resolveColorEncoding, selectPalette, createGradient, createBarGradient, lightenColor,
    generateColors as genColors,
    isSequentialData,
    formatNumber as formatNum, formatDateLabel
} from '../utils/chartUtils';
import { sanitizeRows } from '../utils/numberSafety';
import { effectiveDataLabelMode, shouldRenderDataLabel } from '../utils/dataLabelVisibility';
import { layoutChartLabels } from '../utils/chartLabelLayout';
import { fitPieLabelText, layoutPieLabelRows } from '../utils/pieLabelLayout';
import { extraTooltipMetricKeys, friendlySeriesLabel, gaugeScale, readableChartTextColor } from '../utils/chartPresentation';
import { MapChart } from './MapChart';
import { CHART_TYPE_OPTIONS } from './charts/chartRegistry';
import { suggestCharts } from '../utils/chartSuggestions';
import { percentScaleOf, percentScalesByKey, scaleForName, toPercentPoints } from '../utils/percentScale';
import type { ChartPointSelection } from '../utils/explore';
import { useAppStore } from '../store/useAppStore';
import { doughnutCenterPlugin, stackTotalsPlugin, targetLinePlugin } from './charts/cleanChartPlugins';
import { targetFor } from '../utils/targets';
import { MoreMenu } from './MoreMenu';
import { createPortal } from 'react-dom';
import { NOT_ADDITIVE_NAME, arcLegendMode, RATE_NAME } from '../utils/answerGuard';

interface ChartVisualizationProps {
    data: any[];
    config?: QueryConfig; // Make it optional just in case
    xKey: string;
    yKey: string;
    chartType: 'bar' | 'horizontalBar' | 'stackedBar' | 'groupedBar' | 'line' | 'area' | 'stackedArea' | 'steppedLine' | 'curvedLine' | 'pie' | 'doughnut' | 'polarArea' | 'radar' | 'scatter' | 'bubble' | 'treemap' | 'map' | 'waterfall' | 'funnel' | 'lollipop' | 'gauge' | 'kpiCard' | 'combo';
    onChartTypeChange: (type: any) => void;
    yLabel?: string;
    formatting?: FormattingConfig;
    onToggleFormat?: () => void;
    isFormatOpen?: boolean;
    onToggleAnalytics?: () => void;
    isAnalyticsOpen?: boolean;
    onToggleLabels?: () => void;
    hideControls?: boolean;
    compact?: boolean;
    onDrillDown?: (dimensionValue: string) => void;
    /** Click-to-explore: a mark was clicked (takes precedence over onDrillDown). */
    onPointSelect?: (selection: ChartPointSelection) => void;
    onGoBack?: () => void;
    onAIInsight?: () => void;
    isAIInsightOpen?: boolean;
    chartContainerRef?: React.RefObject<HTMLDivElement | null>;
    /** Concise legend/axis label; yLabel may remain the full question elsewhere. */
    seriesLabel?: string;
    /** The whole answer, worked out by the engine: the figures a card or badge shows, not sums of the marks drawn. */
    whole?: Pick<AnalysisResult, 'overall' | 'comparisonTotals' | 'allGroups'>;
    /** Explicit grouping field; prevents another string column from stealing the legend. */
    seriesKey?: string;
    /** Shared numeric scale for comparable small-multiple panels. */
    axisRange?: { min: number; max: number };
    /** Prevent incidental string columns (such as paired IDs) becoming chart series. */
    disableAutoSeries?: boolean;
}

// Chart type registry now imported from ./charts/chartRegistry
const _CHART_TYPE_OPTIONS_REMOVED = [
    {
        category: 'Bar Charts',
        items: [
            { id: 'bar', icon: BarChart2, label: 'Vertical Bar' },
            { id: 'horizontalBar', icon: BarChart2, label: 'Horizontal Bar' },
            { id: 'stackedBar', icon: LayoutGrid, label: 'Stacked Bar' },
            { id: 'groupedBar', icon: BarChart2, label: 'Grouped Bar' },
        ]
    },
    {
        category: 'Line Charts',
        items: [
            { id: 'line', icon: LineChartIcon, label: 'Line' },
            { id: 'curvedLine', icon: LineChartIcon, label: 'Curved Line' },
            { id: 'steppedLine', icon: LineChartIcon, label: 'Stepped Line' },
            { id: 'area', icon: TrendingUp, label: 'Area' },
            { id: 'stackedArea', icon: TrendingUp, label: 'Stacked Area' },
        ]
    },
    {
        category: 'Circular Charts',
        items: [
            { id: 'pie', icon: PieIcon, label: 'Pie' },
            { id: 'doughnut', icon: Disc, label: 'Donut' },
            { id: 'polarArea', icon: Circle, label: 'Polar Area' },
            { id: 'radar', icon: Hexagon, label: 'Radar' },
        ]
    },
    {
        category: 'Statistical',
        items: [
            { id: 'scatter', icon: ScatterChart, label: 'Scatter Plot' },
            { id: 'bubble', icon: CircleDot, label: 'Bubble' },
        ]
    },
    {
        category: 'Part-to-Whole',
        items: [
            { id: 'treemap', icon: Grid, label: 'Treemap' },
            { id: 'waterfall', icon: BarChart2, label: 'Waterfall' },
            { id: 'funnel', icon: Activity, label: 'Funnel' },
        ]
    },
    {
        category: 'KPI & Specialized',
        items: [
            { id: 'gauge', icon: Activity, label: 'Gauge' },
            { id: 'kpiCard', icon: LayoutGrid, label: 'KPI Card' },
            { id: 'lollipop', icon: CircleDot, label: 'Lollipop' },
            { id: 'map', icon: Globe, label: 'Geo Map' },
        ]
    }
];


/** Chart types whose marks ARE the categories, so each keeps its own colour. */
const PER_CATEGORY_COLOUR_TYPES = new Set(['pie', 'doughnut', 'polarArea', 'radar', 'treemap', 'funnel', 'waterfall', 'gauge']);

export const ChartVisualization: React.FC<ChartVisualizationProps> = ({
    data: incomingData,
    xKey,
    yKey,
    chartType,
    onChartTypeChange,
    yLabel,
    config, // Destructure Config
    formatting: incomingFormatting,
    onToggleFormat,
    isFormatOpen,
    onToggleAnalytics,
    isAnalyticsOpen,
    onToggleLabels,
    hideControls = false,
    compact = false,
    onDrillDown,
    onPointSelect,
    onGoBack,
    onAIInsight,
    isAIInsightOpen,
    chartContainerRef,
    seriesLabel,
    whole,
    seriesKey,
    axisRange,
    disableAutoSeries = false
}) => {
    // On a phone, labels on more than six bars or points pile on top of each
    // other: drop them (the values stay in the tooltip and the table).
    const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
    useEffect(() => {
        const onResize = () => setNarrow(window.innerWidth < 640);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    const formatting = useMemo(() => (narrow && incomingFormatting?.showDataLabels && Array.isArray(incomingData) && incomingData.length > 6
        ? { ...incomingFormatting, showDataLabels: false, dataLabelMode: 'off' as const }
        : incomingFormatting), [narrow, incomingFormatting, incomingData]);

    // A monthly line or area with months missing would draw straight across
    // them as if nothing happened: add the empty months (0 for totals and
    // counts, a gap for averages).
    const data = useMemo(() => {
        if (!Array.isArray(incomingData) || !['line', 'area', 'multiLine', 'stackedArea'].includes(String(chartType))) return incomingData;
        const aggregation = String((config as any)?.aggregation || 'SUM').toUpperCase();
        const fakeSql = /AVG|MEDIAN|MIN|MAX/.test(aggregation) ? 'AVG(x)' : 'SUM(x)';
        const measures = [yKey, ...(((config as any)?.secondaryMetrics as string[] | undefined) || [])].filter(Boolean);
        return fillMonthlyGaps(incomingData, xKey, measures, fakeSql).rows;
    }, [incomingData, chartType, xKey, yKey, config]);

    // Chart ref for PNG export
    const chartRef = useRef<any>(null);
    const localChartRef = useRef<HTMLDivElement>(null);
    const transformedDataRef = useRef<any[]>([]);
    const resolvedRef = (chartContainerRef || localChartRef) as React.RefObject<HTMLDivElement>;
    const [zoom, setZoom] = useState(1);
    // Full screen, to look at a chart properly. Escape leaves it (after any open menu).
    const [isFullscreen, setIsFullscreen] = useState(false);
    useEffect(() => {
        if (!isFullscreen) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            if (document.querySelector('[role="menu"], [role="listbox"]')) return;
            setIsFullscreen(false);
        };
        document.addEventListener('keydown', onKey);
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
    }, [isFullscreen]);
    const [chartSelectorOpen, setChartSelectorOpen] = useState(false);

    // The chart surface follows the app theme. Reading an ancestor's computed
    // background-color is unreliable for gradient-backed cards (it is often
    // transparent even when the rendered surface is dark).
    const [isDark, setIsDark] = useState(() =>
        typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
    const detectSurface = useCallback(() => {
        setIsDark(typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
    }, []);
    useEffect(() => {
        detectSurface();
        if (typeof document === 'undefined') return;
        const obs = new MutationObserver(() => detectSurface());
        obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => obs.disconnect();
    }, [detectSurface, chartType, data]);

    const exportChart = useCallback(async () => {
        if (resolvedRef.current) {
            try {
                const { default: html2canvas } = await import('html2canvas');
                // Capture the visualization container with high resolution
                const canvas = await html2canvas(resolvedRef.current, {
                    scale: 3, // High resolution (300 DPI equivalent)
                    useCORS: true, // Allow external images if any
                    backgroundColor: document.documentElement.classList.contains('dark') ? '#0f172a' : '#ffffff', // Capture theme background (Slate-900 vs White)
                    logging: false,
                    ignoreElements: (element) => element.classList.contains('no-export') // Optional: ignore specific controls
                });

                const base64 = canvas.toDataURL('image/png');
                const a = document.createElement('a');
                a.href = base64;
                a.download = `chart-${yLabel || 'visualization'}.png`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
            } catch (err) {
                console.error('Export failed:', err);
                alert('Failed to export chart. Please try again.');
            }
        } else if (chartRef.current) {
            // Fallback for Chart.js only (lower quality, no bg)
            const base64 = chartRef.current.toBase64Image();
            const a = document.createElement('a');
            a.href = base64;
            a.download = `chart-${yLabel || 'export'}.png`;
            a.click();
        }
    }, [yLabel, resolvedRef]);
    // console.log('[ChartVisualization] Formatting:', formatting);

    // Apply table calculations — chart uses the FIRST selected calculation for its Y-axis
    const activeCalcs = (formatting?.tableCalculations || []).filter(c => c !== 'none');
    const primaryCalc = activeCalcs.length > 0 ? activeCalcs[0] : null;

    const { transformedData, yLabel: calculatedYLabel, suggestedNumberFormat, truncatedFrom } = useMemo(() => {
        const result = !primaryCalc
            ? {
                transformedData: data,
                // Beside a second measure, each series is named for its own column ("Total Profit"),
                // never the whole question.
                yLabel: seriesLabel || ((config?.secondaryMetrics?.length || 0) > 0 && yKey ? seriesName(yKey) : yLabel) || '',
                suggestedNumberFormat: formatting?.numberFormat || 'raw'
            }
            : applyTableCalculation(
                data,
                yKey,
                primaryCalc,
                yLabel || '',
                formatting?.numberFormat,
                undefined,
                formatting?.movingAvgWindow || 3,
                formatting?.tableCalculationComparison
                    ? { ...formatting.tableCalculationComparison, dimensionKey: xKey }
                    : undefined,
                Number((config as any)?.limit) || undefined,
                calculationContext({ xKey, allGroups: whole?.allGroups, config }),
            );
        // Output-boundary safety net: no NaN/Infinity can ever reach a chart,
        // regardless of which engine or table-calc produced the data.
        const sanitized = sanitizeRows(result.transformedData);
        // Cap high-cardinality categorical charts so thousands of marks can't
        // freeze the tab. Honors an optional user "max categories" setting.
        const { rows: capped, truncatedFrom } = capCategoriesForRender(
            sanitized, chartType, xKey, yKey, (formatting as any)?.maxCategories,
        );
        return { ...result, transformedData: capped, truncatedFrom };
    }, [data, xKey, yKey, primaryCalc, yLabel, seriesLabel, config?.secondaryMetrics?.length, formatting?.numberFormat, formatting?.movingAvgWindow, formatting?.tableCalculationComparison, chartType, (formatting as any)?.maxCategories]);

    // ── "Try another view": charts that fit this result's shape ──────────
    const chartSuggestions = useMemo(() => {
        if (hideControls || compact || !Array.isArray(data) || data.length === 0) return null;
        const first = data[0] || {};
        const autoSeries = seriesKey || config?.secondaryDimensions?.[0] || (disableAutoSeries ? undefined : Object.keys(first).find(key =>
            key !== xKey && key !== yKey && typeof first[key] === 'string'
            && !key.startsWith('previous_') && !key.startsWith('comparison_') && key !== '__comparison_label'
            && (() => { const unique = new Set(data.map(row => row?.[key])); return unique.size > 1 && unique.size <= 50; })()));
        const comparisonOn = Boolean(config?.comparison && config.comparison !== 'none' && data.some(row => row?.previous_value !== undefined));
        return suggestCharts({
            rows: data,
            xKey,
            yKey,
            dimension: config?.dimension,
            aggregation: primaryCalc ? (primaryCalc === 'percent_of_total' ? 'SUM' : 'CALC') : config?.aggregation,
            secondaryYKeys: config?.secondaryMetrics,
            seriesKey: autoSeries && autoSeries in first ? autoSeries : undefined,
            hasComparison: comparisonOn,
            sort: config?.sort,
            limit: config?.limit,
            kpiGoal: formatting?.kpiGoal,
        });
    }, [hideControls, compact, data, xKey, yKey, seriesKey, disableAutoSeries, config?.dimension, config?.aggregation, config?.secondaryMetrics, config?.secondaryDimensions, config?.comparison, config?.sort, config?.limit, primaryCalc, formatting?.kpiGoal]);
    const suggestedTypes = useMemo(() => new Set((chartSuggestions?.suggestions || []).map(item => item.type as string)), [chartSuggestions]);
    const isShownAs = (type: string) => type === chartType
        || (type === 'combo' && chartType === 'bar' && (config?.secondaryMetrics?.length || 0) > 0);

    // Calculation output semantics take precedence over the source metric. For
    // example, "% of Total (Sales)" is a percentage, while rank is ordinal.
    const calculationNumberFormat = primaryCalc === 'percent_of_total' || primaryCalc === 'pct_diff_from_prev' || primaryCalc === 'percentile'
        ? 'percent'
        : primaryCalc === 'rank_asc' || primaryCalc === 'rank_desc' || primaryCalc === 'std_dev' || primaryCalc === 'z_score' || primaryCalc === 'variance'
            ? 'raw'
            : undefined;
    // What the drawn column is, when the answer knows for sure (a percentage the SQL worked out).
    const primarySeriesFormat = config?.seriesFormats?.[yKey];
    const chosenNumberFormat = suggestedNumberFormat || formatting?.numberFormat || 'raw';
    const activeNumberFormat = calculationNumberFormat
        || (primarySeriesFormat && (!chosenNumberFormat || chosenNumberFormat === 'auto' || chosenNumberFormat === 'raw' || chosenNumberFormat === 'compact') ? primarySeriesFormat : chosenNumberFormat);

    // Percent scale is decided per series, never per value: 0.5 must not read
    // as 50% when the series beside it holds 1.2 (= 1.2%).
    const datasetColumns = useAppStore(state => state.dataset?.columns);
    // Money is shown in the file's own currency (Price (£) → £), unless the
    // user picked a currency in Style → Number format.
    // AI SQL names its results (total_revenue): fall back to the money column
    // whose name the result name contains, longest name first.
    const currencyCodeFor = (name?: string) => {
        if (!name) return undefined;
        const exact = datasetColumns?.find(column => column.name === name);
        if (exact) return exact.currency;
        const lower = name.toLowerCase();
        if (/(count|number|qty|quantity|pct|percent|share|ratio|rate|margin)/.test(lower)) return undefined;
        return (datasetColumns || [])
            .filter(column => column.currency && column.name.length >= 3 && lower.includes(column.name.toLowerCase()))
            .sort((a, b) => b.name.length - a.name.length)[0]?.currency;
    };
    const explicitCurrency = activeNumberFormat === 'currency_usd' ? 'USD'
        : activeNumberFormat === 'currency_eur' ? 'EUR'
            : activeNumberFormat === 'currency_gbp' ? 'GBP' : undefined;
    // Only a currency the file actually states: an amount with no known currency gets no
    // symbol (never "$" by default for someone working in pounds or euros).
    // The measure on the main axis. Answers saved before 30 Nov 2026 could name a
    // second measure here (the margin drawn as a line) while the bars show another
    // (profit): read the drawn column then, so profit never takes the margin's "%".
    const drawnMetric: string | undefined = config?.metric && yKey && config.metric !== yKey && (config.secondaryMetrics || []).includes(config.metric)
        ? yKey : config?.metric;
    const primaryCurrency: string | undefined = explicitCurrency || currencyCodeFor(drawnMetric) || undefined;
    const currencySymbol = (code?: string) => {
        if (!code) return '';
        try {
            return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).formatToParts(0).find(part => part.type === 'currency')?.value || '';
        } catch { return ''; }
    };
    /** Intl money formatting when the currency is known; the same digits without a symbol when not. */
    const moneyFormat = (code: string | undefined, options: Intl.NumberFormatOptions) =>
        new Intl.NumberFormat('en-US', code ? { ...options, style: 'currency', currency: code } : { ...options, style: 'decimal' });
    const isCurrencyFormat = (format?: string) => format === 'currency' || format === 'currency_usd' || format === 'currency_eur' || format === 'currency_gbp';
    const { primaryPercentScale, percentScales } = useMemo(() => {
        const pointColumns = new Set((datasetColumns || []).filter(c => c.valueUnit === 'percent_points').map(c => c.name));
        const agg = String(config?.aggregation || '').toUpperCase();
        const counts = agg === 'COUNT' || agg === 'COUNT_DISTINCT';
        const known = new Set<string>();
        // Table calculations (% of total, % change, percentile) output points.
        const primaryKnown = calculationNumberFormat === 'percent'
            || (!primaryCalc && !counts && Boolean(drawnMetric && pointColumns.has(drawnMetric)));
        if (primaryKnown) known.add(yKey);
        for (const metric of config?.secondaryMetrics || []) if (pointColumns.has(metric)) known.add(metric);
        const rows = Array.isArray(transformedData) ? transformedData : [];
        const primary = percentScaleOf(
            rows.flatMap((row: any) => [row?.[yKey], row?.previous_value]),
            primaryKnown ? 'points' : null,
        );
        const scales = percentScalesByKey(rows, known);
        scales.set(yKey, primary);
        if (calculatedYLabel) scales.set(calculatedYLabel, primary);
        return { primaryPercentScale: primary, percentScales: scales };
    }, [datasetColumns, config?.aggregation, drawnMetric, config?.secondaryMetrics, calculationNumberFormat, primaryCalc, transformedData, yKey, calculatedYLabel]);

    // Helper for number formatting — uses activeNumberFormat which includes table calculation overrides
    const formatNumber = (value: number | undefined | null) => {
        if (value === undefined || value === null || isNaN(value)) return '0';

        let effectiveFormat: string | undefined = activeNumberFormat;

        // Intelligent Auto-Format
        if (!effectiveFormat || effectiveFormat === 'auto') {
            // Combine all available hints: config.metric, yLabel, and yKey
            const metricRef = (drawnMetric || yLabel || yKey || '').toLowerCase();
            const metricName = metricRef;
            // Also check the raw question/label (yLabel) for leading "%" patterns
            const rawLabel = (yLabel || '').toLowerCase();

            // Check for explicit COUNT aggregation first - ALWAYS a number
            if (isCountName(metricName)) {
                effectiveFormat = 'compact'; // Use compact for counts (1.2k, 5M) or raw if small
                if (value < 1000) effectiveFormat = 'raw';
            }
            // Check for %-of-total labels FIRST — before currency grabs "revenue"
            // Catches questions like "% Revenue by Product Today" where rawLabel starts with %
            // BUT EXCLUDE change/growth questions like "% Revenue Change vs Yesterday"
            // where bars show actual revenue values, not percentages
            // Check for _pct/_percent suffix FIRST — e.g., sales_pct should be % not $
            else if (/[_\s](pct|percent|share|ratio)$/i.test(metricName) || /^pct_/i.test(metricName)) {
                effectiveFormat = 'percent';
            }
            else if (
                (rawLabel.startsWith('%') && !rawLabel.includes('change') && !rawLabel.includes('growth') && !rawLabel.includes('vs')) ||
                rawLabel.includes('% of') || rawLabel.includes('percent of') ||
                /\bdiscount\b/.test(metricName) || /\bmarkdown\b/.test(metricName) ||
                isRateName(metricName)
            ) {
                effectiveFormat = 'percent';
            }
            // Check for Currency indicators
            // Money is shown with a symbol only when the file gave its currency;
            // a column called "sales" alone does not say dollars or pounds.
            else if (currencyCodeFor(drawnMetric) || explicitCurrency) {
                effectiveFormat = 'currency';
            }
            else if (metricName.includes('sales') || metricName.includes('revenue') || metricName.includes('price') || metricName.includes('cost') || metricName.includes('amount') || metricName.includes('profit') || metricName.includes('margin')) {
                effectiveFormat = 'money_plain';
            }
            // Default fallbacks
            else {
                effectiveFormat = 'compact';
            }
        }

        // A value with decimals keeps 2 places (4.67, never "5"); whole numbers stay whole.
        const fractionDigits = formatting?.decimals !== undefined ? formatting.decimals : (effectiveFormat === 'percent' ? 2 : decimalsFor(value));

        try {
            switch (effectiveFormat) {
                case 'raw':
                    return new Intl.NumberFormat('en-US', {
                        minimumFractionDigits: fractionDigits,
                        maximumFractionDigits: fractionDigits
                    }).format(value);
                case 'currency':
                case 'currency_usd':
                case 'currency_gbp':
                    return moneyFormat(effectiveFormat === 'currency_usd' ? 'USD' : effectiveFormat === 'currency_gbp' ? 'GBP' : primaryCurrency, {
                        minimumFractionDigits: fractionDigits,
                        maximumFractionDigits: fractionDigits
                    }).format(value);
                case 'currency_eur':
                    return new Intl.NumberFormat('de-DE', {
                        style: 'currency',
                        currency: 'EUR',
                        minimumFractionDigits: fractionDigits,
                        maximumFractionDigits: fractionDigits
                    }).format(value);
                case 'money_plain':
                    // Money in an unknown currency: 1,234.5 — no symbol, no forced ".00".
                    return new Intl.NumberFormat('en-GB', {
                        minimumFractionDigits: formatting?.decimals ?? decimalsFor(value),
                        maximumFractionDigits: formatting?.decimals ?? decimalsFor(value),
                    }).format(value);
                case 'percent_points':
                    // Values already in percent units (12.5 = 12.5%): never rescale.
                    return `${value.toFixed(formatting?.decimals ?? 1)}%`;
                case 'percent': {
                    // Fractions (0.073) scale to 7.3%; points (7.3) stay. Decided for the
                    // whole series so small rates are not inflated 100×.
                    return toPercentPoints(value, primaryPercentScale).toFixed(fractionDigits) + '%';
                }
                case 'compact': {
                    // Premium compact: one decimal for large values ($1.2M, 15.3K),
                    // clean integers below 1000 — unless the user pinned a decimal count.
                    const small = Math.abs(value) < 1000;
                    const cd = formatting?.decimals !== undefined
                        ? formatting.decimals
                        : (small ? decimalsFor(value) : 1);
                    return new Intl.NumberFormat('en-US', {
                        notation: 'compact',
                        compactDisplay: 'short',
                        minimumFractionDigits: small ? cd : 0,
                        maximumFractionDigits: cd
                    }).format(value);
                }
                default:
                    return value.toLocaleString(undefined, { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits });
            }
        } catch {
            return value.toLocaleString();
        }
    };

    // Compact formatter for ON-CHART data labels: keeps them short and premium
    // ($1.36M, not $1,358,215.74) so bars aren't buried under giant numbers.
    // Tooltips/axes keep their own (fuller) precision.
    const formatCompactLabel = (value: number | undefined | null) => {
        if (value === undefined || value === null || isNaN(value)) return '0';
        const abs = Math.abs(value);
        const metricRef = (drawnMetric || yLabel || yKey || '').toLowerCase();
        const autoDetect = !activeNumberFormat || activeNumberFormat === 'auto';
        const isCurrency = isCurrencyFormat(activeNumberFormat)
            || (autoDetect && Boolean(currencyCodeFor(drawnMetric)));
        // Decimal places chosen in Style apply to the labels too.
        const labelDecimals = formatting?.decimals ?? 1;
        // "Raw number" / "Full" means no K/M shortening on the bars either.
        const wantsFull = formatting?.numberFormat === 'raw' || formatting?.yAxisFormat === 'full';
        if (isCurrency && abs >= 1000 && !wantsFull) {
            return moneyFormat(primaryCurrency, {
                notation: 'compact', compactDisplay: 'short', minimumFractionDigits: 0, maximumFractionDigits: labelDecimals,
            }).format(value);
        }
        // Small money amounts: no ".00" on a whole number (£50, not £50.00).
        if (isCurrency && abs < 1000) {
            return moneyFormat(primaryCurrency, {
                minimumFractionDigits: formatting?.decimals ?? decimalsFor(value),
                maximumFractionDigits: formatting?.decimals ?? decimalsFor(value),
            }).format(value);
        }
        // Non-currency large magnitudes → compact; everything else uses the
        // standard formatter (percent, small ints, etc.).
        if (!isCurrency && abs >= 10000 && !wantsFull) {
            return new Intl.NumberFormat('en-US', { notation: 'compact', compactDisplay: 'short', maximumFractionDigits: labelDecimals }).format(value);
        }
        return formatNumber(value);
    };

    // Per-metric format resolver — given a column name, returns formatted value
    const formatForMetricName = (value: number, metricName: string): string => {
        const name = metricName.toLowerCase();
        let fmt: string;
        let fd: number;
        const known = config?.seriesFormats?.[metricName]
            || (datasetColumns?.find(column => column.name === metricName)?.valueUnit === 'percent_points' ? 'percent_points' : undefined);
        if (known === 'percent_points') {
            return `${value.toFixed(formatting?.decimals ?? (Number.isInteger(value) ? 0 : 1))}%`;
        }
        // Check _pct/_percent suffix FIRST — e.g., sales_pct must be % not $
        if (known === 'percent' || /[_ ](pct|percent|percentage|share|ratio)$/i.test(name) || /^pct[_ ]/i.test(name)) {
            fmt = 'percent';
            fd = 2;
        } else if (isCountName(name)) {
            fmt = value < 1000 ? 'raw' : 'compact';
            fd = decimalsFor(value);
        } else if (/\bdiscount\b/.test(name) || isRateName(name)) {
            fmt = 'percent';
            fd = 2;
        } else if (name.includes('sales') || name.includes('revenue') || name.includes('price') || name.includes('cost') || name.includes('amount') || name.includes('profit') || name.includes('margin') || name.includes('billing') || name.includes('payment') || name.includes('fee') || name.includes('charge') || name.includes('salary') || name.includes('income') || name.includes('expense')) {
            fmt = 'currency';
            fd = 2;
        } else if (name.includes('score') || name.includes('rating') || name.includes('index') || name.includes('grade') || name.includes('satisfaction') || name.includes('nps') || name.includes('csat')) {
            // Scores/ratings: show with 2 decimal places for precision
            fmt = 'score';
            fd = 2;
        } else if (name.includes('average') || name.includes('avg') || name.includes('mean') || name.includes('median')) {
            // Averages often have meaningful decimals
            fmt = 'score';
            fd = 2;
        } else {
            // For small values with decimals, show decimals; for large values, compact
            if (Math.abs(value) < 100 && value % 1 !== 0) {
                fmt = 'score';
                fd = 2;
            } else {
                fmt = value < 1000 ? 'raw' : 'compact';
                fd = decimalsFor(value);
            }
        }
        if (formatting?.decimals !== undefined && fmt !== 'percent') fd = formatting.decimals;
        try {
            switch (fmt) {
                case 'currency': return moneyFormat(currencyCodeFor(metricName) || primaryCurrency, { minimumFractionDigits: fd, maximumFractionDigits: fd }).format(value);
                case 'percent': {
                    return toPercentPoints(value, scaleForName(percentScales, metricName, primaryPercentScale)).toFixed(fd) + '%';
                }
                case 'compact': return new Intl.NumberFormat('en-US', { notation: 'compact', compactDisplay: 'short' }).format(value);
                case 'score': return new Intl.NumberFormat('en-US', { minimumFractionDigits: fd, maximumFractionDigits: fd }).format(value);
                default: return new Intl.NumberFormat('en-US', { minimumFractionDigits: fd, maximumFractionDigits: fd }).format(value);
            }
        } catch { return value.toLocaleString(); }
    };

    const formatCompactMetricLabel = (value: number, metricName: string): string => {
        const full = formatForMetricName(value, metricName);
        if (Math.abs(value) >= 1000 && /[$€£¥₹₩₫₽]/.test(full)) {
            return moneyFormat(currencyCodeFor(metricName) || primaryCurrency, { notation: 'compact',
                maximumFractionDigits: formatting?.decimals ?? 1,
            }).format(value);
        }
        return full;
    };

    // Compact axis formatter — uses K/M/B by default for axis ticks to save space
    const formatAxisNumber = (value: number | undefined | null) => {
        if (value === undefined || value === null || isNaN(value)) return '0';
        if (value === 0) return '0';

        const axisFormat = formatting?.yAxisFormat || 'compact';

        if (axisFormat === 'full') {
            return formatNumber(value);
        }

        // A table calculation changes what the values mean. Only infer from the
        // source metric when no calculation (or user-selected format) specifies it.
        const metricRef = (drawnMetric || yLabel || yKey || '').toLowerCase();
        const hasExplicitFormat = activeNumberFormat !== 'auto';
        const isCurrency = isCurrencyFormat(activeNumberFormat) ||
            (!hasExplicitFormat && (Boolean(currencyCodeFor(drawnMetric)) || metricRef.includes('sales') || metricRef.includes('revenue') ||
                metricRef.includes('price') || metricRef.includes('cost') ||
                metricRef.includes('amount') || metricRef.includes('profit')));
        const isPercent = activeNumberFormat === 'percent' ||
            (!hasExplicitFormat && (isRateName(metricRef) || /\bdiscount\b/.test(metricRef) || metricRef.includes('markdown')));

        if (activeNumberFormat === 'percent_points') {
            return `${Number(value.toFixed(1))}%`;
        }
        if (isPercent) {
            // Ticks follow the series' scale (0.073 → 7.3% only for fraction series).
            return toPercentPoints(value, primaryPercentScale).toFixed(1) + '%';
        }

        if (axisFormat === 'short_currency' && isCurrency) {
            // £800K, £1.2M format
            const abs = Math.abs(value);
            const sign = value < 0 ? '-' : '';
            const symbol = currencySymbol(primaryCurrency);
            if (abs >= 1e9) return `${sign}${symbol}${(abs / 1e9).toFixed(1)}B`;
            if (abs >= 1e6) return `${sign}${symbol}${(abs / 1e6).toFixed(1)}M`;
            if (abs >= 1e3) return `${sign}${symbol}${(abs / 1e3).toFixed(1)}K`;
            return `${symbol}${value.toFixed(0)}`;
        }

        // Default compact: $800K / 1.2M / 500
        const abs = Math.abs(value);
        const sign = value < 0 ? '-' : '';
        const prefix = isCurrency ? currencySymbol(primaryCurrency) : '';
        if (abs >= 1e9) return `${sign}${prefix}${(abs / 1e9).toFixed(1)}B`;
        if (abs >= 1e6) return `${sign}${prefix}${(abs / 1e6).toFixed(1)}M`;
        if (abs >= 1e3) return `${sign}${prefix}${(abs / 1e3).toFixed(1)}K`;
        if (isCurrency) return `${prefix}${value.toFixed(Number.isInteger(value) ? 0 : 2)}`;
        return value.toLocaleString('en-GB', { minimumFractionDigits: decimalsFor(value), maximumFractionDigits: decimalsFor(value) });
    };

    // Prepare chart data
    /** A gauge shows one number: for averages, highs and lows that is the one over all rows, not their sum. */
    const gaugeValues = (values: number[]) => (values.length > 1 && NOT_ADDITIVE_NAME.test(yKey) && Number.isFinite(whole?.overall ?? NaN) ? [Number(whole!.overall)] : values);

    const chartData = useMemo(() => {
        if (!transformedData || transformedData.length === 0) return null;
        // Keep ref in sync so Chart.js plugins always read the latest data
        transformedDataRef.current = transformedData;

        const monthlyDates = transformedData.length > 1 && transformedData.every((row: any) => /^\d{4}-\d{2}-01(?:$|[T ]00:00)/.test(String(row?.[xKey] ?? '')));
        const formatDate = (val: string) => {
            const format = formatting?.dateFormat || 'auto';
            if (!val) return val;
            if (format === 'raw') return val;

            // Handle Quarter (2023-Q1) manually if needed, or assume standard date strings
            // If val is not a date-like string, return raw
            if (!val.match(/^\d{4}/)) return val;

            try {
                // Parse date carefully to avoid timezone shifts
                // Treating YYYY-MM-DD as simple text parts is safer than new Date() for formatting
                const parts = val.split(/[-/]/);
                // Standard ISO: YYYY-MM-DD
                let y = parseInt(parts[0]);
                let m = parseInt(parts[1]) - 1; // 0-indexed
                let d = parseInt(parts[2]) || 1;

                if (isNaN(m)) return val; // Safety fallback

                const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
                const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

                if (format === 'auto') {
                    // Check grain based on parts length
                    // YYYY-MM (parts[2] is usually undefined or empty if split by -)
                    // Monthly periods written as dates (2024-03-01) read as "Mar 2024".
                    const isMonthGrain = (parts.length === 2 && m <= 11) || (!parts[2] && m <= 11)
                        || (monthlyDates && m <= 11);

                    // Detect Week Grain: If month index > 11 (e.g. 52), it's a week number
                    // Or if config explicitly says 'week'
                    const isWeekGrain = m > 11 || (config?.timeGrain as string) === 'week';

                    if (isWeekGrain) {
                        // Reconstruct week number (m was 0-indexed from parts[1])
                        return `${y}-W${m + 1}`;
                    }

                    if (isMonthGrain) {
                        return `${shortMonths[m] || ''} ${y}`; // "Nov 2017"
                    }
                    // Day grain
                    return `${shortMonths[m] || ''} ${d}, ${y}`; // "Nov 5, 2017"
                }

                switch (format) {
                    case 'yyyy-mm-dd': return val;
                    case 'mm/dd/yyyy':
                        return `${String(m + 1).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`;
                    case 'month_name_year':
                        return `${months[m]} ${y}`;
                    case 'month_short_year':
                        return `${shortMonths[m]} '${String(y).substring(2)}`;
                    case 'month_number':
                        return String(m + 1);
                    case 'month_name_only':
                        return months[m];
                    default: return val;
                }
            } catch (e) {
                return val;
            }
        };

        const labels = transformedData.map(d => formatDate(String(d[xKey] ?? '')));
        const values = transformedData.map(d => Number(d[yKey]) || 0);

        const isPieChart = chartType === 'pie' || chartType === 'doughnut' || chartType === 'polarArea' || chartType === 'radar' || chartType === 'gauge';

        // Override chartType for dataset styling when comparison exists with few data points
        // This ensures bar-appropriate styling (solid fill, no points, rounded corners)
        const compOff = !config?.comparison || config?.comparison === 'none';
        const hasCompData = !compOff && transformedData.some(d => d.previous_value !== undefined);
        const fewPoints = transformedData.length <= 4;
        const lineTypes = ['line', 'area', 'steppedLine', 'curvedLine', 'stackedArea'];
        const effectiveType = (hasCompData && fewPoints && lineTypes.includes(chartType))
            ? 'bar' : chartType;

        const isBarVariant = effectiveType === 'bar' || effectiveType === 'horizontalBar' || effectiveType === 'stackedBar' || effectiveType === 'groupedBar' || effectiveType === 'waterfall' || effectiveType === 'funnel' || effectiveType === 'lollipop' || effectiveType === 'combo';
        const isLineVariant = effectiveType === 'line' || effectiveType === 'area' || effectiveType === 'stackedArea' || effectiveType === 'steppedLine' || effectiveType === 'curvedLine';

        // TREEMAP DATA TRANSFORMATION
        // Clean style: one blue ramp by size (largest = deepest) unless the
        // user picked per-category colours; labels switch between white and
        // ink so every tile stays readable.
        if (chartType === 'treemap') {
            const encodingAuto = !formatting?.colorEncoding || (formatting.colorEncoding as string) === 'auto';
            const encoding = resolveColorEncoding(formatting, xKey, transformedData, chartType);
            const ramp = isDark
                ? ['#2b4a7a', '#335792', '#3c65aa', '#4a74c0', '#5a85d2', '#6e97df', '#86aae8']
                : ['#c9d8f6', '#a9c1f0', '#88a9ea', '#6890e0', '#4c78d4', '#3a64c0', '#2d52a6'];
            const sortedValues = [...values].sort((a, b) => a - b);
            const rampColour = (value: number) => {
                if (sortedValues.length <= 1) return ramp[ramp.length - 2];
                const rank = sortedValues.indexOf(value) / (sortedValues.length - 1);
                return ramp[Math.min(ramp.length - 1, Math.round(rank * (ramp.length - 1)))];
            };
            const treeColors = encodingAuto
                ? values.map(rampColour)
                : genColors(values, selectPalette(formatting, xKey, transformedData, chartType), encoding === 'sequential');
            const tileColour = (ctx: any) => {
                const index = ctx.raw?._data?._index ?? ctx.dataIndex ?? 0;
                if (encodingAuto) return rampColour(Number(ctx.raw?.v) || 0);
                return treeColors[index % treeColors.length];
            };
            const isLightTile = (hex: string) => {
                const h = String(hex || '').replace('#', '');
                if (h.length < 6) return false;
                const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
                return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
            };
            return {
                datasets: [{
                    label: friendlySeriesLabel(calculatedYLabel) || 'Value',
                    tree: transformedData,
                    key: yKey,
                    groups: [xKey],
                    backgroundColor: (ctx: any) => (ctx.type !== 'data' ? 'transparent' : tileColour(ctx)),
                    hoverBackgroundColor: (ctx: any) => (ctx.type !== 'data' ? 'transparent' : lightenColor(tileColour(ctx), 6)),
                    borderColor: isDark ? '#161920' : '#ffffff',
                    borderWidth: 2,
                    borderRadius: 4,
                    spacing: 1,
                    labels: {
                        display: true,
                        align: 'left',
                        position: 'top',
                        padding: 8,
                        overflow: 'hidden',
                        color: (ctx: any) => (ctx.type === 'data' && isLightTile(tileColour(ctx)) ? '#1f2430' : '#ffffff'),
                        font: [{ size: 12, weight: '600', family: CHART_FONT_FAMILY }, { size: 12, weight: '400', family: CHART_FONT_FAMILY }],
                        formatter: (ctx: any) => {
                            if (ctx.type !== 'data') return;
                            return [String(ctx.raw.g ?? ''), formatCompactLabel(ctx.raw.v)];
                        }
                    }
                }]
            };
        }

        // Time periods encode a low-to-high measure; named categories encode
        // identity. The appearance panel can explicitly override this choice.
        // Clean style: a single-series chart uses ONE colour by default, as in
        // most BI tools — colour then only ever means "a different series".
        // Choosing "Low → high" or "Categories" in Appearance still applies a
        // value ramp or per-category colours; part-to-whole charts keep
        // per-category colours because the slices are the series.
        const encodingIsAuto = !formatting?.colorEncoding || (formatting.colorEncoding as string) === 'auto';
        const singleHue = encodingIsAuto && !PER_CATEGORY_COLOUR_TYPES.has(chartType);
        const useSequential = !singleHue && resolveColorEncoding(formatting, xKey, transformedData, chartType) === 'sequential';
        let palette = singleHue
            ? [selectPalette({ ...formatting, colorEncoding: 'discrete' } as any, xKey, transformedData, chartType)[0]]
            : selectPalette(formatting, xKey, transformedData, chartType);

        // Keep the auto blue value ramp visible on both surfaces: high values
        // become darker on light charts and brighter on dark charts.
        if (useSequential && (!formatting?.colorMode || formatting.colorMode === 'vibrant')) {
            palette = isDark
                ? ['#417a9f', '#4887ae', '#4f94bc', '#57a2cb', '#60b0da', '#6abfe9', '#77cef4']
                : ['#4f91c2', '#4888bd', '#407eb5', '#3874aa', '#306a9e', '#285f90', '#205481'];
        }

        const baseColor = palette[Math.floor(palette.length / 2)]; // Mid-tone
        const borderColor = palette[Math.floor(palette.length / 3)]; // Darker shade

        // Generate colors for multiple data points
        const generateColors = (input: number | number[]) => genColors(input, palette, useSequential);

        // KPI Card: no Chart.js dataset needed (comparison handled in renderChart inline)
        if (chartType === 'kpiCard') {
            return { labels: [], datasets: [] };
        }

        // Gauge: a half ring measured against a real scale — the KPI goal when
        // one is set, 100% for a rate, otherwise a rounded ceiling.
        if (chartType === 'gauge') {
            const { value: gaugeValue, max: gaugeMax } = gaugeScale(gaugeValues(values), formatting?.kpiGoal, yKey);
            return {
                labels: ['Value', 'Remaining'],
                datasets: [{
                    label: friendlySeriesLabel(calculatedYLabel),
                    data: [Math.max(0, Math.min(gaugeValue, gaugeMax)), Math.max(0, gaugeMax - gaugeValue)],
                    backgroundColor: [palette[0] || baseColor, isDark ? 'rgba(255,255,255,0.08)' : '#eceff3'],
                    borderWidth: 0,
                    circumference: 180,
                    rotation: 270,
                    cutout: '74%',
                    borderRadius: 4,
                    qiGauge: { value: gaugeValue, max: gaugeMax },
                }]
            };
        }

        // Waterfall: floating bars from the running total before each step to
        // the total after it, so gains rise and losses fall from the same
        // level (stacking would split negatives onto their own stack).
        if (chartType === 'waterfall') {
            const up = isDark ? '#93b874' : '#6b8e4e'; // Studio olive
            const down = isDark ? '#f08a80' : '#b3261e'; // Studio brick
            const totalColour = isDark ? '#7fa6cf' : '#2f5d8a'; // Studio ink
            const pairs: [number, number][] = [];
            const colours: string[] = [];
            const stepLabels: string[] = [];
            let cumulative = 0;
            // A bridge ("Feb total → changes → Mar total") marks its totals with
            // __kind: 'total'; those bars start at zero and reset the running total.
            const isBridge = transformedData.some(row => row?.__kind === 'total');
            values.forEach((v, i) => {
                if (transformedData[i]?.__kind === 'total') {
                    pairs.push([0, v]);
                    cumulative = v;
                    colours.push(totalColour);
                    stepLabels.push(formatCompactLabel(v));
                    return;
                }
                pairs.push([cumulative, cumulative + v]);
                cumulative += v;
                colours.push(v >= 0 ? up : down);
                stepLabels.push(`${v >= 0 ? '+' : '\u2212'}${formatCompactLabel(Math.abs(v))}`);
            });
            const withTotal = !isBridge;
            return {
                labels: withTotal ? [...labels, 'Total'] : labels,
                datasets: [{
                    label: friendlySeriesLabel(calculatedYLabel) || 'Value',
                    data: withTotal ? [...pairs, [0, cumulative]] : pairs,
                    qiValues: withTotal ? [...values, cumulative] : values,
                    qiLabels: withTotal ? [...stepLabels, formatCompactLabel(cumulative)] : stepLabels,
                    qiTotals: transformedData.map(row => row?.__kind === 'total').concat(withTotal ? [true] : []),
                    backgroundColor: withTotal ? [...colours, totalColour] : colours,
                    hoverBackgroundColor: (withTotal ? [...colours, totalColour] : colours).map(colour => lightenColor(colour, 8)),
                    borderWidth: 0,
                    borderRadius: 3,
                    borderSkipped: false,
                    barPercentage: 0.62,
                    categoryPercentage: 0.9,
                }]
            };
        }

        // Funnel: stages centred on one axis so the narrowing reads as a
        // funnel; each label carries the share kept from the first stage.
        if (chartType === 'funnel') {
            const order = transformedData
                .map((_, i) => i)
                .sort((a, b) => values[b] - values[a]);
            const sorted = order.map(i => ({ label: labels[i], value: values[i] }));
            const widest = Math.max(...sorted.map(d => d.value), 0);
            const first = sorted[0]?.value || 0;
            const tone = palette[0] || baseColor;
            const fills = sorted.map((_, index) => {
                const alpha = Math.round(255 * (1 - (index / Math.max(1, sorted.length)) * 0.55)).toString(16).padStart(2, '0');
                return /^#[0-9a-f]{6}$/i.test(tone) ? `${tone}${alpha}` : tone;
            });
            return {
                labels: sorted.map(d => d.label),
                datasets: [
                    {
                        label: '', qiHelper: true,
                        data: sorted.map(d => (widest - d.value) / 2),
                        backgroundColor: 'transparent', hoverBackgroundColor: 'transparent',
                        borderWidth: 0, stack: 'funnel', barPercentage: 0.9, categoryPercentage: 0.96,
                    },
                    {
                        label: friendlySeriesLabel(calculatedYLabel) || 'Value',
                        data: sorted.map(d => d.value),
                        qiRowOrder: order,
                        qiLabels: sorted.map((d, index) => index === 0 || first <= 0
                            ? formatCompactLabel(d.value)
                            : `${formatCompactLabel(d.value)} \u00b7 ${Math.round((d.value / first) * 100)}%`),
                        backgroundColor: fills,
                        hoverBackgroundColor: fills.map(colour => lightenColor(colour.slice(0, 7), 8)),
                        borderWidth: 0, borderRadius: 3, borderSkipped: false,
                        stack: 'funnel', barPercentage: 0.9, categoryPercentage: 0.96,
                    },
                ]
            };
        }

        // Lollipop: thin bar + scatter point overlay
        if (chartType === 'lollipop') {
            return {
                labels,
                datasets: [
                    { label: calculatedYLabel || 'Value', data: values, backgroundColor: generateColors(values), borderRadius: 2, borderSkipped: false, barPercentage: 0.15, maxBarThickness: 6, yAxisID: 'y', type: 'bar' as const },
                    { label: '', qiHelper: true, data: values, backgroundColor: generateColors(values), borderColor: isDark ? '#161920' : '#ffffff', borderWidth: 2, pointRadius: 7, pointHoverRadius: 9, showLine: false, type: 'scatter' as const, yAxisID: 'y' }
                ]
            };
        }

        // ═══ MULTI-SERIES DETECTION & SPLITTING ═══════════════════════════
        // When data has a secondary dimension (e.g., product_name alongside time_hour),
        // split into separate datasets — one line/bar per dimension value.
        // This enables multi-line charts for "Sales by Hour, split by Product".
        const seriesCol = (() => {
            if (disableAutoSeries || transformedData.length === 0 || (isPieChart && chartType !== 'radar')) return null;
            if (seriesKey) {
                const unique = new Set(transformedData.map(d => String(d[seriesKey] ?? 'Unknown')));
                return seriesKey in transformedData[0] && unique.size > 1 ? seriesKey : null;
            }
            const candidateCols = Object.keys(transformedData[0]).filter(k =>
                k !== xKey && k !== yKey &&
                typeof transformedData[0][k] === 'string' &&
                !k.startsWith('previous_') && !k.startsWith('comparison_') &&
                k !== '__comparison_label'
            );
            return candidateCols.find(col => {
                const unique = new Set(transformedData.map(d => d[col]));
                return unique.size > 1 && unique.size <= 50;
            }) || null;
        })();

        if (seriesCol && (!isPieChart || chartType === 'radar')) {
            // Get unique series values and x-axis labels
            const seriesValues = [...new Set(transformedData.map(d => String(d[seriesCol])))];
            const uniqueLabels = [...new Set(transformedData.map(d => formatDate(String(d[xKey] ?? ''))))];
            const seriesColors = genColors(seriesValues.length, selectPalette({ ...formatting, colorEncoding: 'discrete' }, xKey, transformedData, chartType), false);
            const isFillChart = chartType === 'area' || chartType === 'stackedArea';
            const isCurved = chartType === 'curvedLine' || chartType === 'area';
            const isStepped = chartType === 'steppedLine';

            const multiDatasets = seriesValues.map((sv, idx) => {
                const seriesRows = transformedData.filter(d => String(d[seriesCol]) === sv);
                // Build a map of xLabel → value for this series
                const valMap = new Map<string, number>();
                seriesRows.forEach(d => {
                    const lbl = formatDate(String(d[xKey] ?? ''));
                    if (d[yKey] === null || d[yKey] === undefined) return;
                    valMap.set(lbl, (valMap.get(lbl) || 0) + (Number(d[yKey]) || 0));
                });
                // Nothing sold that month is 0 for a total; a line drawn across the gap would invent sales.
                const nothing = /^time_/.test(xKey) && /^(sum|count)_/i.test(yKey) ? 0 : null;
                const seriesData = uniqueLabels.map(lbl => valMap.get(lbl) ?? nothing);
                const color = seriesColors[idx % seriesColors.length];

                return {
                    label: sv,
                    qiSeriesKey: seriesCol,
                    qiSeriesValue: sv,
                    data: seriesData,
                    backgroundColor: isFillChart ? `${color}30` : isBarVariant ? color : `${color}DD`,
                    // Stacked bars: a 2px surface-coloured border reads as a clean
                    // gap between segments (premium "floating segment" look).
                    borderColor: (isBarVariant && chartType === 'stackedBar') ? (isDark ? '#161920' : '#ffffff') : color,
                    borderWidth: (isBarVariant && chartType === 'stackedBar') ? 1 : (isLineVariant ? 2.5 : isBarVariant ? 0 : 1.5),
                    borderSkipped: false,
                    fill: isFillChart,
                    tension: isCurved ? 0.4 : isStepped ? 0 : (isLineVariant ? 0.35 : 0),
                    stepped: isStepped ? 'middle' as const : false,
                    pointRadius: isLineVariant ? (uniqueLabels.length > 30 ? 0 : 3) : 0,
                    pointHoverRadius: isLineVariant ? 7 : 0,
                    pointBackgroundColor: '#fff',
                    pointBorderColor: color,
                    pointBorderWidth: 2,
                    borderRadius: isBarVariant && chartType !== 'stackedBar' ? 3 : 0,
                    maxBarThickness: isBarVariant ? Math.max(20, Math.floor(200 / seriesValues.length)) : undefined,
                    yAxisID: 'y',
                    spanGaps: true,
                    ...(chartType === 'radar' ? {
                        backgroundColor: `${color}1f`, borderColor: color, borderWidth: 2, fill: true,
                        pointRadius: 3, pointHoverRadius: 5, pointBackgroundColor: color, pointBorderColor: isDark ? '#161920' : '#ffffff',
                        yAxisID: undefined, tension: 0,
                    } : {}),
                };
            });

            return { labels: uniqueLabels, datasets: multiDatasets };
        }
        // ═══ END MULTI-SERIES ═════════════════════════════════════════════

        // Standard dataset construction for all other types
        const isFillChart = chartType === 'area' || chartType === 'stackedArea';
        const isStepped = chartType === 'steppedLine';
        const isCurved = chartType === 'curvedLine' || chartType === 'area';

        // ═══ PIE / DOUGHNUT / POLAR AREA — clean Arc dataset ═══════════
        // These chart types use Arc elements, NOT Cartesian elements.
        // Mixing in Cartesian properties (fill, tension, pointRadius,
        // borderSkipped, maxBarThickness) can break Arc rendering.
        // Radar: one translucent shape with a crisp outline (an arc-style
        // dataset with per-point colours renders as a muddy polygon).
        if (chartType === 'radar') {
            const tone = palette[0] || baseColor;
            return {
                labels,
                datasets: [{
                    label: friendlySeriesLabel(calculatedYLabel),
                    data: values,
                    backgroundColor: `${tone}26`,
                    borderColor: tone,
                    borderWidth: 2,
                    fill: true,
                    pointRadius: 3,
                    pointHoverRadius: 5,
                    pointBackgroundColor: tone,
                    pointBorderColor: isDark ? '#161920' : '#ffffff',
                    pointBorderWidth: 1.5,
                }]
            };
        }

        if (isPieChart) {
            const bgColors = generateColors(values);
            return {
                labels,
                datasets: [{
                    label: friendlySeriesLabel(calculatedYLabel),
                    data: values,
                    backgroundColor: bgColors,
                    borderColor: isDark ? '#161920' : '#ffffff',
                    borderWidth: 2,
                    hoverOffset: 4,
                    hoverBorderColor: isDark ? '#161920' : '#ffffff',
                    hoverBorderWidth: 2,
                    spacing: 0,
                }]
            };
        }

        const primaryColors = generateColors(values);
        const datasets: any[] = [{
            label: friendlySeriesLabel(calculatedYLabel),
            // No value is a gap, not a 0.
            data: transformedData.map((d, i) => (d[yKey] === null || d[yKey] === undefined ? null : values[i])),
            backgroundColor: isFillChart
                    ? (context: any) => createGradient(context.chart.ctx, baseColor, context.chart.chartArea)
                    : isBarVariant
                        ? primaryColors
                        : `${baseColor}DD`,
            borderColor: isBarVariant
                ? 'transparent'
                : borderColor,
            borderWidth: isLineVariant ? 2.5 : isBarVariant ? 0 : 2,
            fill: isFillChart,
            tension: isCurved ? 0.45 : isStepped ? 0 : (chartType === 'line' ? 0.4 : 0),
            stepped: isStepped ? 'middle' as const : false,
            pointRadius: isLineVariant ? (values.length > 30 ? 0 : 3) : 0,
            pointHoverRadius: isLineVariant ? 7 : 0,
            pointBackgroundColor: isLineVariant ? primaryColors : '#fff',
            pointBorderColor: isLineVariant ? primaryColors : baseColor,
            pointBorderWidth: 2,
            pointHoverBorderWidth: 3,
            pointHoverBackgroundColor: '#fff',
            segment: isLineVariant && useSequential
                ? { borderColor: (context: any) => primaryColors[context.p1DataIndex] || baseColor }
                : undefined,
            borderRadius: isBarVariant ? 3 : 0,
            borderSkipped: isBarVariant ? 'start' as const : false,
            maxBarThickness: 64,
            barPercentage: isBarVariant ? 0.72 : undefined,
            categoryPercentage: isBarVariant ? 0.82 : undefined,
            hoverBackgroundColor: isBarVariant
                ? (context: any) => lightenColor(primaryColors[context.dataIndex] || baseColor, 9)
                : undefined,
            hoverBorderWidth: isBarVariant ? 0 : undefined,
            yAxisID: 'y',
            // Mixed Chart component (combo, lollipop) requires explicit type on each dataset
            ...(chartType === 'combo' ? { type: 'bar' as const } : {}),
        }];

        // When trend comparison is detected from data, override primary dataset for line rendering
        // (the original chartType might be 'groupedBar' etc. which sets borderWidth=0 and pointRadius=0)
        // GUARD: If config explicitly says comparison='none', skip all comparison logic
        const comparisonExplicitlyOff = !config?.comparison || config?.comparison === 'none';
        const hasTrendData = !comparisonExplicitlyOff && transformedData.length > 2 && transformedData.some(d => d.previous_value !== undefined);
        const hasAnyComparisonData = !comparisonExplicitlyOff && transformedData.some(d => d.previous_value !== undefined);
        if (hasTrendData) {
            // Check if primary chart is a bar type — keep it as bars, just style for comparison
            const primaryIsBarType = ['bar', 'groupedBar', 'stackedBar', 'horizontalBar', 'waterfall'].includes(chartType);
            if (primaryIsBarType) {
                // Keep bars but add comparison styling
                datasets[0].label = 'Current Period';
                datasets[0].borderWidth = 1.5;
                datasets[0].borderRadius = 6;
                datasets[0].maxBarThickness = 80;
                datasets[0].barPercentage = 0.7;
                datasets[0].categoryPercentage = 0.8;
            } else {
                // Line-type charts: style for trend overlay
                datasets[0].label = 'Current Period';
                datasets[0].borderWidth = 3;
                datasets[0].pointRadius = 4;
                datasets[0].pointHoverRadius = 6;
                datasets[0].pointBackgroundColor = '#fff';
                datasets[0].pointBorderColor = borderColor;
                datasets[0].pointBorderWidth = 2;
                datasets[0].fill = false;
                datasets[0].tension = 0.35;
                datasets[0].backgroundColor = `${baseColor}DD`;
                datasets[0].borderDash = undefined;
            }
        } else if (hasAnyComparisonData) {
            // Few-point comparison → render as solid bars
            datasets[0].label = 'Current Period';
            datasets[0].backgroundColor = '#d9542f';
            datasets[0].borderColor = '#a13a19';
            datasets[0].borderWidth = 1.5;
            datasets[0].borderRadius = 6;
            datasets[0].maxBarThickness = 80;
            datasets[0].barPercentage = 0.7;
            datasets[0].categoryPercentage = 0.8;
        }
        // Add Comparison Dataset when comparison is enabled OR data contains previous_value (trend mode)
        const hasConfigComparison = !comparisonExplicitlyOff && (config?.comparison === 'previous_period' || config?.comparison === 'same_period_last_year' || config?.comparison === 'same_period_last_n');
        const hasDataComparison = !comparisonExplicitlyOff && transformedData.some(d => d.previous_value !== undefined);
        if ((hasConfigComparison || hasDataComparison) && hasDataComparison) {
            const prevValues = transformedData.map(d => d.previous_value !== undefined ? Number(d.previous_value) || 0 : null);

            const isSPLY = config?.comparison === 'same_period_last_year';
            // Derive a clearly visible complementary color for comparison line/bars
            // Studio: the period before is the quieter partner (warm stone), a year
            // before is ochre; the current period keeps the clay accent.
            const comparisonColor = isSPLY ? '#c9962b' : '#8a7d69';

            // Decision: bar-type charts → always use grouped bars for comparison
            // Line/area charts → use line overlay for comparison
            const primaryIsBar = ['bar', 'groupedBar', 'stackedBar', 'horizontalBar', 'waterfall'].includes(chartType);
            const primaryIsLine = ['line', 'area', 'stackedArea', 'steppedLine', 'curvedLine'].includes(chartType);
            const cjsType = primaryIsLine ? 'line' as const : 'bar' as const;
            const isLineType = cjsType === 'line';

            // For grouped bars: set bar sizing to allow side-by-side
            if (!isLineType && datasets.length > 0) {
                datasets[0].barPercentage = 0.7;
                datasets[0].categoryPercentage = 0.8;
            }

            // Build descriptive label
            const compLabel = config?.comparison === 'same_period_last_n'
                ? `${config.comparisonOffset || 1} ${config.comparisonGrain || 'month'}${(config.comparisonOffset || 1) > 1 ? 's' : ''} ago`
                : isSPLY ? 'Same Period Last Year' : 'Previous Period';

            datasets.push({
                label: compLabel,
                data: prevValues,
                backgroundColor: isLineType ? 'transparent' : (isSPLY ? '#e8c77f' : '#d2c4ad'),
                borderColor: isLineType ? comparisonColor : (isSPLY ? '#a8691b' : '#a89b86'),
                borderWidth: isLineType ? 2.5 : 1.5,
                borderDash: isLineType ? [6, 4] : undefined,
                borderRadius: isLineType ? 0 : 6,
                maxBarThickness: 80,
                barPercentage: isLineType ? undefined : 0.7,
                categoryPercentage: isLineType ? undefined : 0.8,
                type: cjsType,
                fill: isLineType ? false : undefined,
                tension: isLineType ? 0.3 : undefined,
                pointRadius: isLineType ? 3 : undefined,
                pointBackgroundColor: isLineType ? comparisonColor : undefined,
                pointBorderColor: isLineType ? '#fff' : undefined,
                pointBorderWidth: isLineType ? 1.5 : undefined,
                yAxisID: 'y'
            });
        }

        // Add Running Total Grand Total reference line
        if (primaryCalc === 'running_total' && values.length > 0) {
            const grandTotal = values[values.length - 1]; // Last value IS the grand total
            datasets.push({
                label: `Grand Total (${formatNumber(grandTotal)})`,
                data: Array(values.length).fill(grandTotal),
                type: 'line' as const,
                borderColor: '#64748b',
                borderWidth: 2,
                borderDash: [8, 4],
                pointRadius: 0,
                pointHoverRadius: 0,
                fill: false,
                yAxisID: 'y',
                order: -1, // Draw behind bars
            });
        }

        // Add Raw Daily Values for Moving Average questions
        // Shows daily bars behind the smooth MA line so users can see the smoothing effect
        if (transformedData.some(d => d.raw_value !== undefined)) {
            const rawValues = transformedData.map(d => d.raw_value !== undefined ? Number(d.raw_value) || 0 : null);
            datasets.unshift({
                label: 'Daily Revenue',
                data: rawValues,
                type: 'bar' as const,
                backgroundColor: 'rgba(148, 163, 184, 0.25)',
                borderColor: 'rgba(148, 163, 184, 0.4)',
                borderWidth: 1,
                borderRadius: 3,
                maxBarThickness: 20,
                yAxisID: 'y',
                order: 1, // Draw behind the MA line
            } as any);
        }

        // ── SECONDARY METRIC DATASETS (multi-metric overlay) ──
        // Auto-detect additional numeric keys in data beyond xKey, yKey, and known metadata keys
        const knownKeys = new Set([xKey, yKey, 'previous_value', 'previous_period_label', 'growth_pct', 'difference', 'raw_value', 'rawValue', '__original_value', '_original', 'x', 'value', 'period', 'metric']);
        // Skip secondary metric detection for pie/doughnut charts — they only use one metric
        // Arc/gauge charts return before this Cartesian dataset path.
        const skipSecondary = false;
        // Only overlay secondary metrics that were EXPLICITLY requested via
        // config.secondaryMetrics. Previously this scavenged ANY stray numeric
        // column in the result rows, which spawned phantom lines + an ugly dual
        // axis on plain single-metric charts (e.g. "SUM of sales by ship_mode"
        // sprouting an amber line on a second scale). A metric the user did not
        // ask for must never appear — and never on a second y-scale.
        const declaredSecondary = (config?.secondaryMetrics || []).map((m: string) => m.toLowerCase().trim());
        const matchesDeclared = (k: string) => {
            const raw = k.replace(/^(sum|avg|count|count_distinct|min|max)_/i, '').toLowerCase().trim();
            return declaredSecondary.includes(raw) || declaredSecondary.includes(k.toLowerCase().trim());
        };
        const secondaryKeys = (!skipSecondary && declaredSecondary.length > 0 && data.length > 0)
            ? Object.keys(data[0]).filter(k => {
                const explicitlyDeclared = matchesDeclared(k);
                return !knownKeys.has(k)
                    && typeof data[0][k] === 'number'
                    // Only the explicit presentation contract can create an
                    // overlay. This safely permits SQL-authored outputs named
                    // percentage_of_total_sales or cumulative_* while keeping
                    // incidental numeric columns out of the visual.
                    && explicitlyDeclared;
            })
            : [];

        const SECONDARY_COLORS = [
            { border: isDark ? '#9ccc65' : '#7cb342', bg: isDark ? '#9ccc6540' : '#7cb34230' },
            { border: isDark ? '#f2c25c' : '#e0a82e', bg: isDark ? '#f2c25c40' : '#e0a82e30' },
            { border: isDark ? '#ef8c8c' : '#e06b6b', bg: isDark ? '#ef8c8c40' : '#e06b6b30' },
        ];

        // Determine axis mode: compare primary vs secondary max values
        let autoAxisMode: 'single' | 'dual' | 'blended' = 'blended';
        // For combo chart type, always use dual axis
        if (chartType === 'combo') {
            autoAxisMode = 'dual';
        } else if (secondaryKeys.length > 0 && values.length > 0) {
            const primaryMax = Math.max(...values.map(v => Math.abs(Number(v) || 0)));
            const secMaxes = secondaryKeys.map(sk => Math.max(...transformedData.map(d => Math.abs(Number(d[sk]) || 0))));
            const overallSecMax = Math.max(...secMaxes);
            const ratio = primaryMax > 0 && overallSecMax > 0
                ? Math.max(primaryMax / overallSecMax, overallSecMax / primaryMax)
                : 1;
            autoAxisMode = ratio > 5 ? 'dual' : 'blended';
        }
        // Also force dual axis if config says so
        const useDualAxis = config?.axisMode !== 'single' && (autoAxisMode === 'dual' || config?.axisMode === 'dual');

        // Read secondary metric visual types from config (default: line)
        const secVisuals: Record<string, string> = config?.secondaryMetricVisuals || {};

        secondaryKeys.forEach((secKey, idx) => {
            const colorSet = SECONDARY_COLORS[idx % SECONDARY_COLORS.length];
            const secValues = transformedData.map(d => Number(d[secKey]) || 0);
            // Look up visual type: try exact key first, then try raw column name
            // (data keys are aliased like "sum_sale_amt" but visuals map uses raw "sale_amt")
            const rawColName = secKey.replace(/^(sum|avg|count|count_distinct|min|max)_/i, '');
            const visType = secVisuals[secKey] || secVisuals[rawColName] || 'line';
            const isBarType = visType === 'bar';
            const isAreaType = visType === 'area';

            // Human-readable label: "discount" → "Discount", "unit_price" → "Unit Price"
            const humanLabel = seriesName(rawColName);

            datasets.push({
                label: humanLabel,
                // Original column key: the tooltip uses it to recognise this
                // series as already plotted (the label is a friendly name).
                qiSourceKey: secKey,
                qiSecondaryMetric: true,
                data: secValues,
                type: isBarType ? 'bar' as const : 'line' as const,
                borderColor: colorSet.border,
                backgroundColor: isBarType ? colorSet.bg : (isAreaType ? colorSet.bg : 'transparent'),
                borderWidth: isBarType ? 1.5 : 2.5,
                pointRadius: isBarType ? 0 : 4,
                pointHoverRadius: isBarType ? 0 : 6,
                pointBackgroundColor: isDark ? '#12243c' : '#fff',
                pointBorderColor: colorSet.border,
                pointBorderWidth: 2,
                fill: isAreaType,
                tension: 0.35,
                yAxisID: useDualAxis ? 'y1' : 'y',
                order: isBarType ? 1 : -2,
            });
        });

        return {
            labels,
            datasets
        };
    }, [transformedData, xKey, yKey, chartType, calculatedYLabel, formatting, data, config, seriesKey, disableAutoSeries, isDark]);

    const options = useMemo(() => {
        const isPieChart = chartType === 'pie' || chartType === 'doughnut' || chartType === 'gauge';
        const isBarVariant = chartType === 'bar' || chartType === 'horizontalBar' || chartType === 'stackedBar' || chartType === 'groupedBar' || chartType === 'waterfall' || chartType === 'funnel' || chartType === 'lollipop' || chartType === 'combo';
        const isStacked = chartType === 'stackedBar' || chartType === 'stackedArea' || chartType === 'funnel';
        const isHorizontal = chartType === 'horizontalBar' || chartType === 'funnel';
        const isRadial = chartType === 'radar' || chartType === 'polarArea';
        const isArcLegend = isPieChart || chartType === 'polarArea';
        // Separate rates (each region's return rate, % with each condition) are
        // not slices of one whole: no "Total" in the middle, no share of their sum.
        const arcValues: number[] = (chartData?.datasets?.[0]?.data || []).map((v: any) => Number(v) || 0);
        const arcMode = arcLegendMode(String(yKey || ''), arcValues);
        const ratesNotParts = isPieChart && arcMode.labels === 'own-value';
        const plottedDatasetCount = (chartData?.datasets || []).filter((dataset: any) => !dataset.qiHelper).length;
        // Bridge waterfalls (total → changes → total): when the changes are small
        // next to the totals, start the value axis near the lowest level so the
        // changes are visible. Totals keep their labels, so nothing is hidden.
        const bridgeMin = (() => {
            if (chartType !== 'waterfall' || axisRange) return undefined;
            const ds: any = chartData?.datasets?.[0];
            if (!Array.isArray(ds?.qiTotals) || !ds.qiTotals.some(Boolean)) return undefined;
            const levels = (ds.data as [number, number][]).flatMap((pair, i) => (ds.qiTotals[i] ? [pair[1]] : pair));
            const lo = Math.min(...levels), hi = Math.max(...levels);
            if (!(lo > 0) || lo < hi * 0.5) return undefined;
            const step = 10 ** Math.floor(Math.log10(Math.max(1e-9, hi - lo)));
            return Math.max(0, Math.floor((lo - (hi - lo) * 0.6) / step) * step);
        })();
        const gaugeInfo = chartType === 'gauge'
            ? gaugeScale(gaugeValues(transformedData.map(row => Number(row[yKey]) || 0)), formatting?.kpiGoal, yKey)
            : null;
        // Difference calculations can legitimately be negative. Keep the familiar
        // zero baseline for positive-only charts, but do not clip negative bars.
        const hasNegativeValues = transformedData.some(row => Number(row[yKey]) < 0);
        const fontSize = formatting ? FONT_SIZES[formatting.fontSize || 'md'] : 12;
        const xVisible = formatting?.showXAxis ?? formatting?.showAxis ?? false;
        const yVisible = formatting?.showYAxis ?? formatting?.showAxis ?? false;
        // Independent sizing maps for new formatting controls
        const DATA_LABEL_SIZES: Record<string, number> = { xs: 10, sm: 11, md: 12, lg: 14 };
        const AXIS_LABEL_SIZES: Record<string, number> = { xs: 10, sm: 11, md: 12, lg: 14 };
        const dataLabelFontSize = DATA_LABEL_SIZES[formatting?.dataLabelSize || 'md'] || 12;
        const categoryCount = chartData?.labels?.length || 0;
        // A size the user picked is honoured; the automatic size steps down on busy axes.
        const axisLabelFontSize = formatting?.axisLabelSize
            ? AXIS_LABEL_SIZES[formatting.axisLabelSize] || 12
            : categoryCount > 16 ? 11 : 12;
        const axisFontWeight = formatting?.axisBold === true ? '600' : '400';
        const showAxisTitles = formatting?.showAxisTitles === true;
        const measureAxis = canvasMeasure(`${axisFontWeight} ${axisLabelFontSize}px ${CHART_FONT_FAMILY}`, axisLabelFontSize);
        // Category names: every one is shown (wrapped, then shortened, then
        // angled when the slots get narrow). Only very long axes skip names.
        // A timeline reads fine with every other period; named categories never skip.
        const timeAxis = isSequentialData(xKey, transformedData);
        const categoryTickCallback = (vertical: boolean) => function (this: any, value: any) {
            const label = this.getLabelForValue ? this.getLabelForValue(value) : value;
            if (this.type && this.type !== 'category') return label;
            const count = Math.max(1, this.chart?.data?.labels?.length || categoryCount || 1);
            if (vertical && timeAxis) return label;
            if (vertical) {
                // The canvas width is current; chartArea can still hold the previous layout.
                const plotWidth = Math.max(120, (this.chart?.width || 600) - (yVisible ?? true ? 72 : 16) - (showAxisTitles ? 22 : 0));
                // A little narrower than the slot, so the axis never decides to tilt.
                const slot = plotWidth / count - 14;
                const text = String(label ?? '');
                // Very narrow slots: shorten and let the axis angle the names.
                if (slot < 30) return truncateToWidth(text, 120, measureAxis);
                const fitted = fitAxisLabel(text, slot, measureAxis, 2);
                const cut = (Array.isArray(fitted) ? fitted : [fitted]).some(line => line.endsWith('…'));
                // A short name ("Liverpool") that does not fit flat reads better angled than cut.
                if (cut && text.length <= 24) return text;
                return fitted;
            }
            const maxWidth = Math.max(80, Math.min(220, (this.chart?.width || 600) * 0.3));
            return fitAxisLabel(label, maxWidth, measureAxis, 1);
        };

        const axisTitle = (text: string) => ({
            display: showAxisTitles && Boolean(text),
            text,
            color: readableChartTextColor(formatting?.axisColor, isDark, isDark ? '#a4abb9' : '#596275'),
            font: { size: axisLabelFontSize, family: CHART_FONT_FAMILY, weight: '600' as any },
            padding: { top: 6, bottom: 6 },
        });
        const humanize = (text: string) => String(text || '').replace(/_/g, ' ').replace(/^\w/, char => char.toUpperCase());
        const categoryTitle = humanize(config?.dimension || xKey || '');
        const AGG_WORD: Record<string, string> = { SUM: 'Total', AVG: 'Average', MAX: 'Highest', MIN: 'Lowest', MEDIAN: 'Median', COUNT: 'Number of', COUNT_DISTINCT: 'Unique', NONE: '' };
        const aggregationWord = AGG_WORD[String(config?.aggregation || '').toUpperCase()];
        const valueTitle = config?.metric && !primaryCalc
            ? humanize(`${aggregationWord ? `${aggregationWord} ` : ''}${String(config.metric).replace(/_/g, ' ')}`.toLowerCase())
            : humanize(calculatedYLabel || yLabel || yKey || '');
        const labelsOn = chartType === 'funnel' || Boolean(formatting?.showDataLabels);
        const prefersReducedMotion = typeof window !== 'undefined'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const secondaryAxisColor = chartData?.datasets?.find((ds: any) => ds.yAxisID === 'y1')?.borderColor;

        return {
            responsive: true,
            maintainAspectRatio: false,
            indexAxis: isHorizontal ? 'y' as const : 'x' as const,
            layout: {
                padding: isPieChart
                    ? (formatting?.showDataLabels && chartType !== 'doughnut' ? { top: 30, left: 56, right: 56, bottom: 30 } : { top: 8, left: 8, right: 8, bottom: 8 })
                    : isRadial ? { top: 8, left: 8, right: 8, bottom: 8 }
                : { top: chartType === 'stackedBar' || chartType === 'stackedArea' ? 28 : 20, left: 8, right: chartType === 'funnel' ? 72 : 12, bottom: 4 }
            },
            ...(chartType === 'doughnut' ? { cutout: '64%' } : {}),
            ...(chartType === 'gauge' ? { cutout: '70%' } : {}),
            plugins: {
                qiDoughnutCenter: {
                    display: chartType === 'doughnut' || chartType === 'gauge',
                    anchor: chartType === 'gauge' ? 'above' : 'middle',
                    text: gaugeInfo
                        ? (gaugeInfo.basis === 'percent'
                            ? `${(gaugeInfo.max === 1 ? gaugeInfo.value * 100 : gaugeInfo.value).toFixed(gaugeInfo.max === 1 || gaugeInfo.value < 10 ? 1 : 0)}%`
                            : formatCompactLabel(gaugeInfo.value))
                        : chartType === 'doughnut' && !ratesNotParts
                        ? (() => {
                            const total = (chartData?.datasets?.[0]?.data || []).reduce((a: number, v: any) => a + (Number(v) || 0), 0);
                            // Full figure (18,016) reads better than 18K until it gets long.
                            return Math.abs(total) < 1_000_000 && Number.isInteger(total)
                                ? total.toLocaleString()
                                : formatCompactLabel(total);
                        })()
                        : '',
                    caption: gaugeInfo
                        ? (gaugeInfo.basis === 'goal'
                            ? `${Math.round((gaugeInfo.value / gaugeInfo.max) * 100)}% of ${formatCompactLabel(gaugeInfo.max)} goal`
                            : gaugeInfo.basis === 'percent' ? 'of 100%' : `of ${formatCompactLabel(gaugeInfo.max)}`)
                        : 'Total',
                    color: isDark ? '#e8eaef' : '#1f2430',
                    captionColor: isDark ? '#8c94a4' : '#8a92a3',
                    fontFamily: CHART_FONT_FAMILY,
                },
                qiStackTotals: {
                    display: chartType === 'stackedBar' && (formatting?.showLabels ?? true),
                    formatter: (value: number) => formatCompactLabel(value),
                    color: isDark ? '#e8eaef' : '#1f2430',
                    fontFamily: CHART_FONT_FAMILY,
                    horizontal: isHorizontal,
                },
                // Custom Data Labels Plugin
                customDataLabels: { // Namespace for our custom plugin
                    // A funnel without its numbers says nothing; always label it.
                    display: labelsOn,
                    labelMode: effectiveDataLabelMode(formatting),
                    contrastInk: isDark ? '#0b0f17' : '#111827',
                    formatter: (val: number) => {
                        return formatCompactLabel(val);
                    },
                    secondaryFormatter: (val: number, metricName: string) => {
                        return formatCompactMetricLabel(val, metricName);
                    },
                    primaryLabel: yLabel || yKey || '',
                    color: readableChartTextColor(formatting?.dataLabelColor, isDark, isDark ? '#c9ced8' : '#4b5363'),
                    font: {
                        weight: formatting?.dataLabelBold !== false ? 'bold' : 'normal',
                        size: dataLabelFontSize
                    },
                    anchor: 'end',
                    align: 'end',
                    offset: 4
                },
                legend: {
                    // Hide legend on pie/doughnut when data labels are on — labels already show "Category: XX.X%"
                    display: (formatting?.showLabels ?? true)
                        && chartType !== 'gauge'
                        && !(chartType !== 'doughnut' && isPieChart && formatting?.showDataLabels)
                        && (isArcLegend || plottedDatasetCount > 1),
                    // Clean style: legend above the plot, left-aligned (or beside a
                    // pie/donut), small dots, quiet text.
                    position: isArcLegend ? 'right' as const : 'top' as const,
                    align: isArcLegend ? 'center' as const : 'start' as const,
                    labels: {
                        font: {
                            size: formatting?.fontSize === 'sm' ? 11 : formatting?.fontSize === 'lg' ? 14 : 12,
                            family: CHART_FONT_FAMILY,
                            weight: '500' as any,
                        },
                        usePointStyle: true,
                        pointStyle: 'circle',
                        padding: isArcLegend ? 14 : 16,
                        filter: (item: any, data: any) => !data?.datasets?.[item.datasetIndex]?.qiHelper,
                        color: isDark ? '#a4abb9' : '#596275',
                        boxWidth: 7,
                        boxHeight: 7,
                        ...(isArcLegend ? {
                            // "Electronics  27%" — share sits in the legend, as in the reference
                            generateLabels: (chart: any) => {
                                const base = ChartJS.overrides.doughnut.plugins.legend.labels.generateLabels(chart);
                                const values: number[] = (chart.data.datasets?.[0]?.data || []).map((v: any) => Number(v) || 0);
                                const total = values.reduce((a, b) => a + b, 0) || 1;
                                // Rates that are not parts of one whole show their own value, never a share of their sum.
                                return base.map((item: any, index: number) => ({
                                    ...item,
                                    text: ratesNotParts
                                        ? `${item.text}  ${RATE_NAME.test(String(yKey || '')) ? `${values[index].toLocaleString(undefined, { maximumFractionDigits: 1 })}%` : formatCompactLabel(values[index])}`
                                        : `${item.text}  ${Math.round((values[index] / total) * 100)}%`,
                                }));
                            },
                        } : {}),
                    },
                },
                title: {
                    display: false, // Handled by parent container header
                    text: calculatedYLabel || '',
                    font: {
                        size: formatting?.headerSize === 'sm' ? 15 :
                            formatting?.headerSize === 'md' ? 18 :
                                formatting?.headerSize === 'lg' ? 21 :
                                    formatting?.headerSize === 'xl' ? 24 : 21,
                        weight: formatting?.headerBold !== false ? 'bold' as const : 'normal' as const
                    },
                    color: readableChartTextColor(formatting?.headerColor, isDark, isDark ? '#f8fafc' : '#172a45'),
                    padding: {
                        top: 10,
                        bottom: 15
                    }
                },
                tooltip: {
                    enabled: chartType !== 'gauge',
                    // Clean style: a light card on light charts, dark on dark.
                    backgroundColor: isDark ? '#1b1f27' : '#ffffff',
                    titleColor: isDark ? '#e8eaef' : '#1f2430',
                    bodyColor: isDark ? '#a4abb9' : '#596275',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : '#e6e8ec',
                    borderWidth: 1,
                    padding: { top: 10, bottom: 10, left: 12, right: 12 },
                    cornerRadius: 8,
                    caretSize: 5,
                    titleFont: {
                        size: 12,
                        weight: 600 as any,
                        family: CHART_FONT_FAMILY
                    },
                    bodyFont: {
                        size: 12,
                        family: CHART_FONT_FAMILY
                    },
                    bodySpacing: 5,
                    titleMarginBottom: 6,
                    displayColors: true,
                    boxWidth: 7,
                    boxHeight: 7,
                    boxPadding: 5,
                    usePointStyle: true,
                    mode: 'index' as const,
                    intersect: false,
                    callbacks: {
                        title: function (contexts: any[]) {
                            const label = contexts[0]?.label || '';
                            const latestData = transformedDataRef.current;
                            const idx = contexts[0]?.dataset?.qiRowOrder?.[contexts[0]?.dataIndex] ?? contexts[0]?.dataIndex;
                            const dp = idx !== undefined ? latestData[idx] : null;
                            if (dp && dp.previous_period_label) {
                                return [label, `vs ${dp.previous_period_label}`];
                            }
                            // For comparison trend charts, compute the previous period date
                            // by shifting the current label by the comparison offset
                            if (dp && dp.previous_value !== undefined && label) {
                                if (config?.comparison === 'same_period_last_n' && config.comparisonGrain && config.comparisonOffset) {
                                    try {
                                        const d = new Date(label);
                                        if (!isNaN(d.getTime())) {
                                            const grain = config.comparisonGrain;
                                            const offset = config.comparisonOffset || 1;
                                            if (grain === 'day') d.setDate(d.getDate() - offset);
                                            else if (grain === 'week') d.setDate(d.getDate() - (offset * 7));
                                            else if (grain === 'month') d.setMonth(d.getMonth() - offset);
                                            else if (grain === 'quarter') d.setMonth(d.getMonth() - (offset * 3));
                                            else if (grain === 'year') d.setFullYear(d.getFullYear() - offset);
                                            const prevLabel = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                                            return [label, `vs ${prevLabel}`];
                                        }
                                    } catch (_) { /* ignore parse errors */ }
                                } else if (config?.comparison === 'previous_period') {
                                    return [label, 'vs Previous Period'];
                                }
                            }
                            return label;
                        },
                        label: function (context: any) {
                            const latestData = transformedDataRef.current;
                            // Waterfall/funnel bars carry their own value (the bar
                            // geometry is an offset, not the measure).
                            if (Array.isArray(context.dataset?.qiValues)) {
                                const stepValue = Number(context.dataset.qiValues[context.dataIndex]) || 0;
                                const isTotal = Array.isArray(context.dataset.qiTotals)
                                    ? Boolean(context.dataset.qiTotals[context.dataIndex])
                                    : context.dataIndex === context.dataset.qiValues.length - 1;
                                const name = context.dataset.label || 'Value';
                                return isTotal ? `  ${name}: ${formatNumber(stepValue)}` : `  Change: ${stepValue >= 0 ? '+' : ''}${formatNumber(stepValue)}`;
                            }
                            if (Array.isArray(context.dataset?.qiLabels) && context.dataset?.qiRowOrder) {
                                return `  ${context.dataset.label || 'Value'}: ${context.dataset.qiLabels[context.dataIndex]}`;
                            }
                            const idx = context.dataset?.qiRowOrder?.[context.dataIndex] ?? context.dataIndex;
                            const isTrend = latestData.length > 0 && latestData[idx]?.previous_value !== undefined;

                            if (isTrend) {
                                if (context.datasetIndex === 0) {
                                    // Use chart's parsed value (always correct regardless of data key name)
                                    const currVal = context.parsed?.y ?? context.parsed?.x ?? (Number(latestData[idx].value || latestData[idx][yKey]) || 0);
                                    return `  Current Period: ${formatNumber(currVal)}`;
                                } else if (context.datasetIndex === 1) {
                                    const prevVal = Number(latestData[idx].previous_value) || 0;
                                    return `  Previous Period: ${formatNumber(prevVal)}`;
                                } else {
                                    // Secondary metric dataset — show with proper label and formatting
                                    const dsLabel = context.dataset.label || '';
                                    const val = context.parsed?.y ?? context.parsed?.x ?? 0;
                                    if (val !== null && val !== undefined) {
                                        return `  ${dsLabel.replace(/_/g, ' ')}: ${formatForMetricName(val, context.dataset.qiSourceKey || dsLabel)}`;
                                    }
                                    return `  ${dsLabel}: ${val}`;
                                }
                            }

                            // Default tooltip for non-trend charts
                            let label = context.dataset.label || '';
                            const val = isHorizontal ? context.parsed.x : context.parsed.y;

                            // A second measure is formatted as its own column (a rate as %, money as money);
                            // every other series (groups, comparison, totals) is the main measure.
                            if (label && context.dataset?.qiSecondaryMetric) {
                                if (val !== null && val !== undefined) {
                                    return `  ${label.replace(/_/g, ' ')}: ${formatForMetricName(val, context.dataset.qiSourceKey || label)}`;
                                }
                            }

                            if (label) label += ': ';
                            if (context.parsed.y !== null || context.parsed.x !== null) {
                                if (val !== null && val !== undefined) {
                                    label += formatNumber(val);
                                }
                            } else if (context.parsed !== null) {
                                label += formatNumber(context.parsed);
                            }

                            return label;
                        },
                        // The item each point stands for (e.g. the product that
                        // was highest that month), when the answer names one.
                        afterLabel: function (context: any) {
                            const labelKeys = config?.pointLabelKeys;
                            if (!labelKeys) return '';
                            const seriesKey = context.dataset?.qiSourceKey || yKey;
                            const labelKey = labelKeys[seriesKey];
                            const idx = context.dataset?.qiRowOrder?.[context.dataIndex] ?? context.dataIndex;
                            const name = labelKey ? transformedDataRef.current[idx]?.[labelKey] : undefined;
                            return name !== undefined && name !== null && name !== '' ? `    ${name}` : '';
                        },
                        afterBody: function (contexts: any[]) {
                            const latestData = transformedDataRef.current;
                            if (!contexts || contexts.length === 0) return '';
                            if (Array.isArray(contexts[0].dataset?.qiValues)) return '';
                            const idx = contexts[0].dataset?.qiRowOrder?.[contexts[0].dataIndex] ?? contexts[0].dataIndex;
                            const dp = latestData[idx];
                            if (!dp) return '';

                            const isTrend = dp.previous_value !== undefined;
                            const lines: string[] = [];

                            // Growth % for trend mode
                            if (isTrend) {
                                const growthPct = dp.growth_pct;
                                if (growthPct !== undefined && !isNaN(growthPct)) {
                                    const sign = growthPct >= 0 ? '+' : '';
                                    const arrow = growthPct >= 0 ? '▲' : '▼';
                                    lines.push(`  ${arrow} Growth: ${sign}${Number(growthPct).toFixed(1)}%`);
                                }
                            }

                            // The tooltip body already shows every plotted series.
                            // Include only extra numeric fields from the result row.
                            const metaKeys = new Set([xKey, yKey, 'previous_value', 'previous_period_label', 'growth_pct',
                                'difference', 'raw_value', 'rawValue', '__original_value', '_original',
                                'x', 'value', 'period', 'metric']);
                            const isCalcKey = (k: string) => /running_total|cumulative|percent_of_total|pct_of_total|rank|percentile|moving_avg|pct_diff|diff_from_prev|_sum$|_count$|_avg$|_min$|_max$/i.test(k);
                            const plottedLabels = [
                                ...contexts.map(context => String(context.dataset?.label || '')),
                                ...contexts.map(context => String((context.dataset as any)?.qiSourceKey || '')).filter(Boolean),
                                ...(config?.secondaryMetrics || []),
                            ];
                            extraTooltipMetricKeys(dp, plottedLabels, metaKeys).forEach(k => {
                                if (isCalcKey(k)) return;
                                const humanName = seriesName(k);
                                lines.push(`  ● ${humanName}: ${formatForMetricName(dp[k], k)}`);
                            });

                            return lines.length > 0 ? lines.join('\n') : '';
                        }
                    },
                    // Filter out tooltip items with null/0/undefined values
                    // Prevents grouped bar charts from showing all datasets
                    // when only some have data at a given category (e.g. top 3 products per category)
                    filter: function (tooltipItem: any) {
                        if (tooltipItem.dataset?.qiHelper) return false;
                        if (Array.isArray(tooltipItem.dataset?.qiValues)) return true;
                        const raw = tooltipItem.raw;
                        return raw !== null && raw !== undefined && raw !== 0 && raw !== '';
                    }
                }
            },
            scales: isPieChart ? undefined : isRadial ? {
                r: {
                    beginAtZero: true,
                    angleLines: { color: isDark ? 'rgba(255,255,255,0.08)' : '#e6e9ee' },
                    grid: { color: isDark ? 'rgba(255,255,255,0.08)' : '#e6e9ee' },
                    pointLabels: {
                        display: chartType === 'radar',
                        color: isDark ? '#a4abb9' : '#596275',
                        font: { size: 11, family: CHART_FONT_FAMILY, weight: '500' as any },
                    },
                    ticks: {
                        display: chartType === 'radar',
                        backdropColor: 'transparent',
                        color: isDark ? '#6f7686' : '#a0a7b4',
                        font: { size: 10, family: CHART_FONT_FAMILY },
                        maxTicksLimit: 5,
                        callback: (value: any) => formatCompactLabel(Number(value)),
                    },
                },
            } : {
                x: {
                    // A funnel's bar offsets are layout, not a scale.
                    display: chartType === 'funnel' ? false : (xVisible ?? true),
                    stacked: isStacked,
                    ...(isHorizontal && !hasNegativeValues ? { beginAtZero: true, min: 0 } : {}),
                    // Room for the value label past the longest bar.
                    ...(isHorizontal && !axisRange ? { grace: chartType === 'funnel' ? '30%' : labelsOn ? '20%' : '8%' } : {}),
                    title: axisTitle(isHorizontal ? valueTitle : categoryTitle),
                    grid: {
                        display: formatting?.showGridLines ?? false, // Clean: no X grid by default
                        drawBorder: false,
                        color: isDark ? 'rgba(255, 255, 255, 0.07)' : '#ebedf1',
                    },
                    border: {
                        display: false,
                    },
                    ticks: {
                        display: xVisible ?? true,
                        maxRotation: isHorizontal || timeAxis ? 0 : 50,
                        autoSkip: isHorizontal || timeAxis || categoryCount > 60,
                        autoSkipPadding: 8,
                        minRotation: 0,
                        font: {
                            size: axisLabelFontSize,
                            family: CHART_FONT_FAMILY,
                            weight: axisFontWeight as any,
                        },
                        color: readableChartTextColor(formatting?.axisColor, isDark, isDark ? '#8c94a4' : '#8a92a3'),
                        padding: 8,
                        // For horizontal bars, X-axis is the VALUE axis — format numbers
                        // For vertical bars, X-axis is the CATEGORY axis — no callback needed
                        callback: isHorizontal
                            ? function (value: any) { return formatAxisNumber(value); }
                            : categoryTickCallback(true),
                    },
                },
                y: {
                    display: yVisible ?? true,
                    ...(isHorizontal || hasNegativeValues ? {} : { min: 0, beginAtZero: true }),
                    ...(axisRange ? { min: axisRange.min, max: axisRange.max } : (!isHorizontal ? { grace: labelsOn ? '12%' : '8%' } : {})),
                    title: axisTitle(isHorizontal ? categoryTitle : valueTitle),
                    ...(bridgeMin !== undefined ? { min: bridgeMin, beginAtZero: false } : {}),
                    stacked: isStacked,
                    grid: {
                        display: chartType === 'funnel' ? false : (formatting?.showGridLines ?? true),
                        color: isDark ? 'rgba(255, 255, 255, 0.07)' : '#ebedf1',
                        drawBorder: false,
                        tickLength: 0,
                    },
                    border: {
                        display: false,
                        dash: [3, 3],
                    },
                    ticks: {
                        display: yVisible ?? true,
                        // Every category name on a horizontal bar chart, up to a long list.
                        ...(isHorizontal ? { autoSkip: categoryCount > 50, autoSkipPadding: 4 } : {}),
                        font: {
                            size: axisLabelFontSize,
                            family: CHART_FONT_FAMILY,
                            weight: axisFontWeight as any,
                        },
                        color: readableChartTextColor(formatting?.axisColor, isDark, isDark ? '#8c94a4' : '#8a92a3'),
                        padding: 8,
                        callback: isHorizontal
                            ? categoryTickCallback(false)
                            : function (value: any) { return formatAxisNumber(value); },
                    }
                },
                // Dynamic y1 axis for dual-axis multi-metric charts
                ...((() => {
                    // Detect if we have secondary metric datasets targeting y1
                    const hasY1 = chartData?.datasets?.some((ds: any) => ds.yAxisID === 'y1');
                    if (!hasY1) return {};
                    return {
                        y1: {
                            display: true, // Always show right axis when secondary metrics exist
                            position: 'right' as const,
                            beginAtZero: true,
                            grid: {
                                display: false, // Don't show dual grid lines
                                drawBorder: false,
                            },
                            ticks: {
                                display: true, // Always show ticks — they carry the secondary scale
                                font: {
                                    size: fontSize + 1,
                                    weight: formatting?.axisBold !== false ? '600' as const : 'normal' as const
                                },
                                color: typeof secondaryAxisColor === 'string' ? secondaryAxisColor : '#b45309',
                                callback: function (this: any, value: any) {
                                    // Detect secondary metric name from datasets on this axis
                                    const chart = this.chart;
                                    const secDs = chart?.data?.datasets?.find((ds: any) => ds.yAxisID === 'y1');
                                    if (secDs?.label) {
                                        return formatForMetricName(Number(value) || 0, secDs.qiSourceKey || secDs.label);
                                    }
                                    return formatAxisNumber(value);
                                }
                            }
                        }
                    };
                })())
            },
            // SMOOTH ANIMATIONS
            animation: prefersReducedMotion ? false : {
                duration: 720,
                easing: 'easeOutCubic' as const,
                delay: (context: any) => {
                    if (context.type === 'data' && context.mode === 'default') {
                        return Math.min(context.dataIndex * 18, 180) + context.datasetIndex * 30;
                    }
                    return 0;
                },
            },
            transitions: {
                active: {
                    animation: {
                        duration: 160
                    }
                }
            },
            interaction: {
                mode: (chartType === 'pie' || chartType === 'doughnut' || chartType === 'polarArea' || chartType === 'gauge') ? 'nearest' as const : 'index' as const,
                intersect: (chartType === 'pie' || chartType === 'doughnut' || chartType === 'polarArea' || chartType === 'gauge') ? true : false,
            },
        } as any; // Cast to any to allow custom scale ID 'y1'
    }, [chartType, formatting, transformedData, chartData, calculatedYLabel, xKey, yKey, yLabel, config?.dimension, isDark, axisRange?.min, axisRange?.max]);



    const dataLabelsPlugin = useMemo<any>(() => ({
        id: 'customDataLabels',
        afterDatasetsDraw(chart: any, args: any, options: any) {
            if (!options.display) return;

            const { ctx } = chart;
            ctx.save();

            // Donuts carry their shares in the legend (clean style), so the
            // outside leader-line labels are drawn for pies only.
            if (chart.config.type === 'doughnut') { ctx.restore(); return; }
            const isPie = chart.config.type === 'pie';

            if (isPie) {
                // ── OUTSIDE LABELS WITH LEADER LINES ──
                const meta = chart.getDatasetMeta(0);
                if (!meta || meta.hidden) { ctx.restore(); return; }

                const dataset = chart.data.datasets[0];
                const total = dataset.data.reduce((sum: number, v: number) => sum + (v || 0), 0);
                if (total === 0) { ctx.restore(); return; }

                const chartArea = chart.chartArea;
                const centerX = (chartArea.left + chartArea.right) / 2;
                const centerY = (chartArea.top + chartArea.bottom) / 2;
                const canvasWidth = chart.width;
                const canvasHeight = chart.height;

                // Collect label positions
                const dataLabels = chart.data.labels || [];
                const labelInfos: { index: number; angle: number; labelText: string; outerX: number; outerY: number; side: 'left' | 'right'; weight: number }[] = [];

                meta.data.forEach((arc: any, index: number) => {
                    const value = dataset.data[index];
                    if (!value || value === 0) return;

                    const pct = ((value / total) * 100);
                    if (pct < 1) return; // skip tiny slices

                    const startAngle = arc.startAngle;
                    const endAngle = arc.endAngle;
                    const midAngle = (startAngle + endAngle) / 2;

                    const outerRadius = arc.outerRadius;
                    const labelRadius = outerRadius + 24;

                    const outerX = centerX + Math.cos(midAngle) * labelRadius;
                    const outerY = centerY + Math.sin(midAngle) * labelRadius;

                    const catName = dataLabels[index] || '';
                    // Separate rates show their own value, not a share of their sum.
                    const ownRate = arcLegendMode(String(yKey || ''), dataset.data.map((v: any) => Number(v) || 0)).labels === 'own-value';
                    const ownText = RATE_NAME.test(String(yKey || '')) ? `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 })}%` : formatCompactLabel(Number(value));
                    const labelText = ownRate ? `${catName}: ${ownText}` : `${catName}: ${pct.toFixed(1)}%`;
                    const side: 'left' | 'right' = outerX >= centerX ? 'right' : 'left';

                    labelInfos.push({ index, angle: midAngle, labelText, outerX, outerY, side, weight: pct });
                });

                const placed = new Map<number, number>();
                for (const side of ['left', 'right'] as const) {
                    const rows = labelInfos.filter(label => label.side === side)
                        .map(label => ({ index: label.index, preferredY: label.outerY, weight: label.weight }));
                    layoutPieLabelRows(rows, canvasHeight).forEach(row => placed.set(row.index, row.y));
                }

                // Draw each label with leader line
                labelInfos.forEach(info => {
                    const outerY = placed.get(info.index);
                    if (outerY === undefined) return;
                    const { angle, side } = info;
                    const availableWidth = side === 'right'
                        ? canvasWidth - 14 - (centerX + 12)
                        : centerX - 12 - 14;
                    ctx.font = 'bold 11px "Inter", sans-serif';
                    const labelText = fitPieLabelText(info.labelText, availableWidth, text => ctx.measureText(text).width);
                    if (!labelText) return;
                    const textWidth = ctx.measureText(labelText).width;
                    const labelX = side === 'right'
                        ? Math.max(centerX + 12, Math.min(info.outerX + 23, canvasWidth - 14 - textWidth))
                        : Math.min(centerX - 12, Math.max(info.outerX - 23, 14 + textWidth));
                    const elbowX = labelX + (side === 'right' ? -5 : 5);
                    const outerX = Math.max(8, Math.min(canvasWidth - 8, info.outerX));

                    const outerRadius = meta.data[0]?.outerRadius || 100;

                    // Start point on pie edge
                    const edgeX = centerX + Math.cos(angle) * (outerRadius + 4);
                    const edgeY = centerY + Math.sin(angle) * (outerRadius + 4);

                    // Leader line
                    ctx.strokeStyle = '#94a3b8';
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(edgeX, edgeY);
                    ctx.lineTo(outerX, outerY);
                    ctx.lineTo(elbowX, outerY);
                    ctx.stroke();

                    // Label text
                    ctx.textAlign = side === 'right' ? 'left' : 'right';
                    ctx.textBaseline = 'middle';
                    ctx.fillStyle = options.color || '#000000';
                    ctx.fillText(labelText, labelX, outerY);
                });
            } else {
                // ── BAR / LINE / OTHER CHARTS — show data point labels ──
                const latestData = transformedDataRef.current;
                const renderables: Array<{
                    text: string;
                    font: string;
                    x: number;
                    y: number;
                    width: number;
                    height: number;
                    horizontal: boolean;
                    positive: boolean;
                    minX?: number;
                    maxX?: number;
                    preferredDirection?: 'above' | 'below';
                    /** The bar under the label, so text drawn inside it gets readable ink. */
                    bar?: { left: number; right: number; top: number; bottom: number; fill: unknown };
                }> = [];
                const mode = options.labelMode || 'all';
                // Stacked segments labelled inside the bar (drawn after the outside labels).
                const insideLabels: Array<{ text: string; font: string; x: number; y: number; fill?: unknown }> = [];
                const categoryCount = chart.data.labels?.length || 0;
                const categoryWidth = categoryCount > 0 ? chart.chartArea.width / categoryCount : 0;
                const denseCategories = categoryCount > 10 && categoryWidth < 78;

                chart.data.datasets.forEach((dataset: any, i: number) => {
                    const meta = chart.getDatasetMeta(i);
                    if (meta.hidden || dataset.qiHelper) return;
                    if (chart.config.type === 'radar' || chart.config.type === 'polarArea') return;

                    // Label mode filtering: 'primary' = only dataset 0, 'all' = all datasets
                    if (!shouldRenderDataLabel(mode, i)) return;

                    // Clean style: on long series, label only the points a reader
                    // looks for — first, last, highest and lowest.
                    const numeric = ((dataset.qiValues || dataset.data) as any[]).map(v => Number(v));
                    const keyPoints = new Set<number>();
                    if (categoryCount > 14) {
                        const finite = numeric.map((v, idx) => [v, idx] as const).filter(([v]) => Number.isFinite(v));
                        if (finite.length) {
                            keyPoints.add(finite[0][1]);
                            keyPoints.add(finite[finite.length - 1][1]);
                            keyPoints.add(finite.reduce((best, cur) => (cur[0] > best[0] ? cur : best))[1]);
                            keyPoints.add(finite.reduce((best, cur) => (cur[0] < best[0] ? cur : best))[1]);
                        }
                    }
                    const isStackedBarChart = chart.config.type === 'bar'
                        && (chart.options?.indexAxis === 'y' ? chart.options?.scales?.x?.stacked : chart.options?.scales?.y?.stacked);

                    meta.data.forEach((element: any, index: number) => {
                        const value = Array.isArray(dataset.qiValues) ? dataset.qiValues[index] : dataset.data[index];
                        if (value === null || value === undefined) return;
                        if (categoryCount > 14 && !keyPoints.has(index)) return;
                        // Stacked bars: the total sits above each stack. With every series
                        // labelled, a segment big enough to hold its number gets it inside;
                        // thin segments stay unlabelled rather than overlap.
                        if (isStackedBarChart && !Array.isArray(dataset.qiLabels)) {
                            if (mode !== 'all' || Math.abs(Number(value)) < 0.01) return;
                            const horizontalBar = chart.options.indexAxis === 'y';
                            const length = horizontalBar ? Math.abs(element.x - element.base) : Math.abs(element.base - element.y);
                            const thickness = horizontalBar ? element.height : element.width;
                            const segmentText = options.formatter ? options.formatter(value, { dataset }) : String(value);
                            const segmentSize = denseCategories ? Math.min(options.font.size || 12, 11) : (options.font.size || 12);
                            const segmentFont = `${options.font.weight} ${segmentSize}px "Inter", sans-serif`;
                            ctx.font = segmentFont;
                            const textWidth = ctx.measureText(segmentText).width;
                            const fits = horizontalBar
                                ? length >= textWidth + 8 && thickness >= segmentSize + 4
                                : length >= segmentSize + 6 && thickness >= textWidth + 4;
                            if (!fits) return;
                            insideLabels.push({
                                text: segmentText,
                                font: segmentFont,
                                x: horizontalBar ? (element.x + element.base) / 2 : element.x,
                                y: horizontalBar ? element.y : (element.y + element.base) / 2,
                                fill: element.options?.backgroundColor,
                            });
                            return;
                        }
                        if (dataset.qiSecondaryMetric === true && categoryCount > 8) return;

                        // Determine dataset type first
                        const isComparisonDs = i === 1 && latestData.some((d: any) => d.previous_value !== undefined);
                        const isSecondaryDs = dataset.qiSecondaryMetric === true;

                        // Skip near-zero values for primary/comparison datasets only
                        // Secondary metrics (like discount) always show labels even for 0
                        if (!isSecondaryDs && Math.abs(Number(value)) < 0.01) return;

                        // Format the label text based on dataset type
                        let text: string;
                        if (Array.isArray(dataset.qiLabels) && dataset.qiLabels[index] !== undefined) {
                            text = String(dataset.qiLabels[index]);
                        } else if (isSecondaryDs && options.secondaryFormatter && dataset.label) {
                            text = options.secondaryFormatter(value, dataset.qiSourceKey || dataset.label);
                        } else if (options.formatter) {
                            text = options.formatter(value, { dataset });
                        } else {
                            text = String(value);
                        }

                        // Preserve font emphasis, but never inherit series colors
                        // for value labels: a single selected label color applies
                        // consistently to all datasets.
                        const baseFontSize = denseCategories ? Math.min(options.font.size || 12, 11) : (options.font.size || 12);
                        const fontSize = Math.max(9, baseFontSize - (isComparisonDs || isSecondaryDs ? 1 : 0));
                        const font = `${isComparisonDs ? 'italic' : isSecondaryDs ? 'bold' : options.font.weight} ${fontSize}px "Inter", sans-serif`;
                        ctx.font = font;
                        const isVerticalCategory = chart.options.indexAxis !== 'y' && chart.scales?.x?.type === 'category';
                        const categoryCenter = isVerticalCategory ? chart.scales.x.getPixelForTick(index) : null;
                        const isBarElement = meta.type === 'bar' && Number.isFinite(element.base);
                        const horizontalBar = chart.options.indexAxis === 'y';
                        const bar = isBarElement ? (horizontalBar
                            ? { left: Math.min(element.x, element.base), right: Math.max(element.x, element.base), top: element.y - element.height / 2, bottom: element.y + element.height / 2, fill: element.options?.backgroundColor }
                            : { left: element.x - element.width / 2, right: element.x + element.width / 2, top: Math.min(element.y, element.base), bottom: Math.max(element.y, element.base), fill: element.options?.backgroundColor })
                            : undefined;
                        renderables.push({
                            text,
                            font,
                            x: element.x,
                            y: element.y,
                            width: ctx.measureText(text).width + 2,
                            height: fontSize + 2,
                            horizontal: chart.options.indexAxis === 'y',
                            positive: Number(value) >= 0,
                            minX: categoryCenter !== null && Number.isFinite(categoryCenter)
                                ? categoryCenter - categoryWidth * 0.49 : undefined,
                            maxX: categoryCenter !== null && Number.isFinite(categoryCenter)
                                ? categoryCenter + categoryWidth * 0.49 : undefined,
                            preferredDirection: isSecondaryDs && (dataset.type === 'line' || meta.type === 'line')
                                ? 'below' : undefined,
                            bar,
                        });
                    });
                });

                // Labels may use the padding above the plot, so the tallest
                // bars keep their numbers above them instead of losing them.
                const area = chart.chartArea;
                const positions = layoutChartLabels(renderables, {
                    left: area.left,
                    right: area.right,
                    top: chart.legend?.options?.display ? area.top : Math.max(0, area.top - 18),
                    bottom: area.bottom,
                });
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                renderables.forEach((label, index) => {
                    const point = positions[index];
                    if (!point) return;
                    const bar = label.bar;
                    const insideBar = bar && point.x > bar.left && point.x < bar.right && point.y > bar.top && point.y < bar.bottom;
                    ctx.fillStyle = (insideBar && readableInkOn(bar!.fill, options.contrastInk || '#111827')) || options.color || '#000000';
                    ctx.font = label.font;
                    ctx.fillText(label.text, point.x, point.y);
                });
                insideLabels.forEach(label => {
                    ctx.fillStyle = (label.fill && readableInkOn(label.fill, options.contrastInk || '#111827')) || options.color || '#000000';
                    ctx.font = label.font;
                    ctx.fillText(label.text, label.x, label.y);
                });
            }
            ctx.restore();
        }
    }), [yKey]);

    const yKeyRef = useRef(yKey);
    yKeyRef.current = yKey;
    const wholeRef = useRef(whole);
    wholeRef.current = whole;
    // Growth % badge — compact box at top-center of the chart canvas
    const growthLabelsPlugin = useMemo<any>(() => ({
        id: 'growthLabels',
        afterDatasetsDraw(chart: any) {
            const latestData = transformedDataRef.current;
            const hasComparison = latestData.some((d: any) => d.growth_pct !== undefined);
            if (!hasComparison) return;

            const { ctx, chartArea } = chart;
            const mainMeta = chart.getDatasetMeta(0);
            if (!mainMeta || mainMeta.hidden) return;

            // Use growth_pct directly from data if available, otherwise compute from previous_value
            const withGrowth = latestData.filter((d: any) => d.growth_pct !== undefined && !isNaN(d.growth_pct));
            if (withGrowth.length === 0) return;

            let growth = 0;
            const firstWithGrowth = withGrowth[0];
            // A series of points (this month day by day against last month): the
            // badge is the change in the total, not the last point's change.
            const paired = latestData.filter((d: any) => d.previous_value !== undefined && d.previous_value !== null);
            const valueKey = yKeyRef.current;
            const totals = wholeRef.current?.comparisonTotals;
            if (totals) {
                // The same figure as the sentence above the chart.
                if (totals.now === null || !totals.before) return;
                growth = ((totals.now - totals.before) / Math.abs(totals.before)) * 100;
            } else if (paired.length > 1 && valueKey) {
                // Averages, highs and different customers do not add up to one change.
                if (NOT_ADDITIVE_NAME.test(valueKey)) return;
                const totalCurr = paired.reduce((sum: number, d: any) => sum + (Number(d[valueKey] ?? d.value) || 0), 0);
                const totalPrev = paired.reduce((sum: number, d: any) => sum + (Number(d.previous_value) || 0), 0);
                if (!totalPrev) return;
                growth = ((totalCurr - totalPrev) / Math.abs(totalPrev)) * 100;
            } else if (firstWithGrowth && firstWithGrowth.growth_pct !== undefined && !isNaN(firstWithGrowth.growth_pct)) {
                // For 2-bar comparisons, use the growth_pct from the current period bar
                growth = Number(firstWithGrowth.growth_pct);
            } else {
                // Fallback: compute from previous_value fields (trend/time-series charts)
                let totalCurr = 0, totalPrev = 0;
                for (const d of latestData) {
                    if (d.previous_value !== undefined) {
                        totalCurr += Number(d.value) || 0;
                        totalPrev += Number(d.previous_value) || 0;
                    }
                }
                growth = totalPrev !== 0 ? ((totalCurr - totalPrev) / Math.abs(totalPrev)) * 100 : 0;
            }
            const isPositive = growth >= 0;
            const sign = isPositive ? '+' : '';
            const text = `${sign}${growth.toFixed(1)}%`;
            const icon = isPositive ? '▲' : '▼';

            ctx.save();

            // Position: top-center of chart area
            const centerX = (chartArea.left + chartArea.right) / 2;
            const boxY = chartArea.top - 2;

            // Measure text for box sizing
            const font = 'bold 12px "Inter", sans-serif';
            ctx.font = font;
            const iconWidth = ctx.measureText(icon + ' ').width;
            const textWidth = ctx.measureText(text).width;
            const totalWidth = iconWidth + textWidth;

            const padH = 10;
            const padV = 6;
            const boxW = totalWidth + padH * 2;
            const boxH = 24;
            const boxX = centerX - boxW / 2;
            const radius = 6;

            // Draw rounded rectangle background
            ctx.fillStyle = isPositive ? 'rgba(5, 150, 105, 0.08)' : 'rgba(220, 38, 38, 0.08)';
            ctx.strokeStyle = isPositive ? 'rgba(5, 150, 105, 0.25)' : 'rgba(220, 38, 38, 0.25)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(boxX + radius, boxY);
            ctx.lineTo(boxX + boxW - radius, boxY);
            ctx.quadraticCurveTo(boxX + boxW, boxY, boxX + boxW, boxY + radius);
            ctx.lineTo(boxX + boxW, boxY + boxH - radius);
            ctx.quadraticCurveTo(boxX + boxW, boxY + boxH, boxX + boxW - radius, boxY + boxH);
            ctx.lineTo(boxX + radius, boxY + boxH);
            ctx.quadraticCurveTo(boxX, boxY + boxH, boxX, boxY + boxH - radius);
            ctx.lineTo(boxX, boxY + radius);
            ctx.quadraticCurveTo(boxX, boxY, boxX + radius, boxY);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Draw icon + text
            ctx.fillStyle = isPositive ? '#059669' : '#dc2626';
            ctx.font = font;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`${icon} ${text}`, centerX, boxY + boxH / 2);

            ctx.restore();
        }
    }), []); // Empty deps — uses ref internally for latest data

    const plugins = useMemo(() => [dataLabelsPlugin, growthLabelsPlugin, doughnutCenterPlugin, stackTotalsPlugin, targetLinePlugin], [dataLabelsPlugin, growthLabelsPlugin]);

    // The value as stored in the result row for a label shown on the axis.
    const rawValueForLabel = (label: string, index: number): string => {
        const rows: any[] = transformedData || [];
        const shown = (row: any) => String(row?.[xKey] ?? '');
        const labels = (chartData?.labels || []) as any[];
        const sameOrder = labels.length === rows.length;
        if (sameOrder && rows[index] !== undefined) return shown(rows[index]);
        const exact = rows.find(row => shown(row) === label);
        if (exact) return shown(exact);
        // Multi-series charts show formatted dates; match by position in the distinct list.
        const distinct = [...new Set(rows.map(shown))];
        return distinct.length === labels.length && distinct[index] !== undefined ? distinct[index] : label;
    };

    const clickable = Boolean(onPointSelect || onDrillDown);
    const handleClick = clickable ? (event: any, elements: any[]) => {
        if (elements.length === 0) return;
        const first = elements[0];
        const native = event?.native as MouseEvent | undefined;
        const anchor = { x: native?.clientX ?? 0, y: native?.clientY ?? 0 };
        let label: string | undefined;
        let raw: string | undefined;
        let metricValue: number | undefined;
        // Treemap tiles carry their group in the element context.
        if (first.element && first.element.$context && first.element.$context.raw?.g !== undefined) {
            const ctx = first.element.$context;
            if (ctx.type !== 'data') return;
            label = String(ctx.raw.g);
            raw = label;
            metricValue = Number(ctx.raw.v);
        } else {
            const idx = first.index;
            const labelValue = chartData?.labels?.[idx];
            if (labelValue === undefined || labelValue === null) return;
            label = Array.isArray(labelValue) ? labelValue.join(' ') : String(labelValue);
            raw = rawValueForLabel(label, idx);
            const dataset: any = chartData?.datasets?.[first.datasetIndex];
            const v = dataset?.data?.[idx];
            metricValue = typeof v === 'number' ? v : Number(v?.y ?? v);
            if (onPointSelect) {
                onPointSelect({
                    xKey, value: raw, label, anchor,
                    metricValue: Number.isFinite(metricValue) ? metricValue : undefined,
                    metricLabel: friendlySeriesLabel(dataset?.qiSeriesKey ? calculatedYLabel : (dataset?.label || calculatedYLabel)),
                    ...(dataset?.qiSeriesKey ? { seriesKey: dataset.qiSeriesKey, seriesValue: String(dataset.qiSeriesValue) } : {}),
                });
                return;
            }
        }
        if (onPointSelect) {
            onPointSelect({ xKey, value: raw!, label: label!, anchor, metricValue: Number.isFinite(metricValue) ? metricValue : undefined, metricLabel: friendlySeriesLabel(calculatedYLabel) });
            return;
        }
        if (label) onDrillDown?.(String(label));
    } : undefined;
    // A pointer over clickable marks says "this does something".
    const handleHover = clickable ? (event: any, elements: any[]) => {
        const target = event?.native?.target as HTMLElement | undefined;
        if (target) target.style.cursor = elements.length > 0 ? 'pointer' : 'default';
    } : undefined;

    const treemapOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        onClick: handleClick,
        ...(handleHover ? { onHover: handleHover } : {}),
        layout: { padding: 4 },
        plugins: {
            legend: { display: false }, // tiles carry their own labels
            tooltip: {
                backgroundColor: isDark ? '#1b1f27' : '#ffffff',
                titleColor: isDark ? '#e8eaef' : '#1f2430',
                bodyColor: isDark ? '#a4abb9' : '#596275',
                borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : '#e6e8ec',
                borderWidth: 1,
                padding: { top: 10, bottom: 10, left: 12, right: 12 },
                cornerRadius: 8,
                displayColors: false,
                titleFont: { size: 12, weight: 600 as any, family: CHART_FONT_FAMILY },
                bodyFont: { size: 12, family: CHART_FONT_FAMILY },
                callbacks: {
                    title: (items: any) => items[0].raw.g,
                    label: (item: any) => {
                        const total = (item.dataset?.tree || []).reduce((sum: number, row: any) => sum + (Number(row?.[yKey]) || 0), 0);
                        const share = total > 0 && arcLegendMode(String(yKey || ''), (item.dataset?.tree || []).map((row: any) => Number(row?.[yKey]) || 0)).labels === 'share' ? ` (${((item.raw.v / total) * 100).toFixed(1)}%)` : '';
                        return `${formatNumber(item.raw.v)}${share}`;
                    }
                }
            }
        }
    }), [handleClick, handleHover, isDark, yKey]);

    // Merge onClick into the main options for non-treemap charts
    // A target or budget line for this measure (Question Builder → Add a target).
    const chartTarget = targetFor(formatting?.target, config as any);
    const targetChart = Boolean(chartTarget) && TARGET_CHARTS.has(String(chartType));
    const chartOptions = useMemo(() => {
        const base: any = { ...options, onClick: handleClick, ...(handleHover ? { onHover: handleHover } : {}) };
        if (!targetChart || !chartTarget) return base;
        const horizontal = chartType === 'horizontalBar' || (options as any)?.indexAxis === 'y';
        const axis = horizontal ? 'x' : 'y';
        const scale = (options as any)?.scales?.[axis] || {};
        const reach = chartTarget.value * 1.08;
        const padding = (options as any)?.layout?.padding;
        const top = typeof padding === 'number' ? padding : Number(padding?.top) || 0;
        return {
            ...base,
            // Room above the plot for the label of a vertical target line.
            ...(horizontal ? { layout: { ...(options as any)?.layout, padding: { ...(typeof padding === 'object' ? padding : typeof padding === 'number' ? { left: padding, right: padding, bottom: padding } : {}), top: Math.max(top, 20) } } } : {}),
            scales: { ...(options as any)?.scales, [axis]: { ...scale, ...(scale.max === undefined ? { suggestedMax: Math.max(Number(scale.suggestedMax) || -Infinity, reach) } : {}) } },
            plugins: {
                ...(options as any)?.plugins,
                qiTarget: { display: true, value: chartTarget.value, text: `${chartTarget.label} ${formatCompactLabel(chartTarget.value)}`, color: isDark ? '#fbbf24' : '#b45309', fontFamily: CHART_FONT_FAMILY, horizontal },
            },
        };
    }, [options, handleClick, handleHover, targetChart, chartTarget?.value, chartTarget?.label, chartType, isDark]);

    // ── EARLY RETURN — must be AFTER all hooks to avoid "fewer hooks" crash ──
    if (!data || data.length === 0 || !chartData) {
        return (
            <div className="flex flex-col items-center justify-center h-full min-h-[300px] gap-4">
                <div className="text-center">
                    <div className="text-4xl mb-3">{"\u{1F4AD}"}</div>
                    <p className="text-slate-400 text-sm mb-1">No data to display</p>
                    <p className="text-slate-500 text-xs">The current filter or selection returned no results.</p>
                </div>
                {onGoBack && (
                    <button
                        onClick={onGoBack}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-500/10 text-violet-400 hover:bg-violet-500/20 hover:text-violet-300 transition-all text-sm font-medium border border-violet-500/20"
                    >
                        {"\u2190"} Go Back to Previous View
                    </button>
                )}
            </div>
        );
    }


    /** Optional goal bar under a KPI (Appearance → Goal). */
    const renderKpiGoal = (value: number) => {
        const goal = formatting?.kpiGoal;
        if (!goal || !Number.isFinite(goal) || goal <= 0) return null;
        const progress = Math.max(0, value / goal);
        const shown = Math.min(1, progress);
        return (
            <div className="qi-kpi-goal" aria-label={`${Math.round(progress * 100)}% of goal ${formatNumber(goal)}`}>
                <div className="qi-kpi-goal-track">
                    <div className={`qi-kpi-goal-fill ${progress >= 1 ? 'is-met' : ''}`} style={{ width: `${shown * 100}%` }} />
                    <span className="qi-kpi-goal-marker" style={{ left: `${shown * 100}%` }} />
                </div>
                <div className="qi-kpi-goal-scale">
                    <span>0</span>
                    <span>{Math.round(progress * 100)}% of goal</span>
                    <span>Goal {formatNumber(goal)}</span>
                </div>
            </div>
        );
    };

    const renderChart = () => {
        // KPI Card — pure HTML, no Chart.js
        const calcsOnCard = Boolean(primaryCalc) || yKey.startsWith('calc_');
        if (chartType === 'kpiCard') {
            const hasComparisonData = transformedData?.some((d: any) => d.previous_value !== undefined);
            if (hasComparisonData) {
                // Comparison KPI: show current vs previous with proportional bars + growth badge
                const totals = whole?.comparisonTotals;
                const currentVal = totals ? totals.now ?? 0 : transformedData?.reduce((a: number, d: any) => a + (Number(d[yKey]) || 0), 0) ?? 0;
                const prevVal = totals ? totals.before ?? 0 : transformedData?.reduce((a: number, d: any) => a + (Number(d.previous_value) || 0), 0) ?? 0;
                // From nothing to something has no percentage.
                const growthPct = prevVal !== 0 ? ((currentVal - prevVal) / Math.abs(prevVal)) * 100 : null;
                const isPositive = currentVal >= prevVal;

                // Build period labels from config
                const namedPrevious = transformedData?.find((d: any) => typeof d.previous_label === 'string')?.previous_label as string | undefined;
                const compLabel = namedPrevious
                    ? namedPrevious
                    : config?.comparison === 'same_period_last_n'
                    ? `Last ${config.comparisonOffset || 1} ${config.comparisonGrain || 'day'}${(config.comparisonOffset || 1) > 1 ? 's' : ''}`
                    : config?.comparison === 'same_period_last_year' ? 'Last Year' : 'Previous Period';
                // Rates change in points (21.5% → 23.0% is +1.5 pts), not percent of a percent.
                const inPoints = activeNumberFormat === 'percent_points';
                const deltaText = inPoints
                    ? `${Math.abs(currentVal - prevVal).toFixed(1)} pts`
                    : growthPct === null ? (currentVal === prevVal ? 'No change' : 'New') : `${Math.abs(growthPct).toFixed(Math.abs(growthPct) < 10 ? 1 : 0)}%`;

                const goalBar = renderKpiGoal(currentVal);
                return (
                    <div className="qi-kpi qi-kpi-comparison qi-kpi-clean flex flex-col justify-center h-full px-6 py-5">
                        <div className="qi-kpi-value qi-kpi-number">{formatNumber(currentVal)}</div>
                        <div className="qi-kpi-label qi-kpi-caption">{calculatedYLabel || 'Current period'}</div>
                        <div className={`qi-kpi-delta ${isPositive ? 'is-up' : 'is-down'}`}>
                            <span className="qi-kpi-delta-change">{(inPoints ? currentVal >= prevVal : isPositive) ? '↑' : '↓'} {deltaText}</span>
                            <span className="qi-kpi-delta-context">vs {namedPrevious ? compLabel : compLabel.toLowerCase()}: {formatNumber(prevVal)}</span>
                        </div>
                        {goalBar}
                    </div>
                );
            }

            // Standard KPI card (no comparison)
            // Regional averages do not add up to anything: use the average over all the rows.
            const doesNotAddUp = NOT_ADDITIVE_NAME.test(yKey) || calcsOnCard;
            const rowsShown = transformedData?.length ?? 0;
            const total = doesNotAddUp && rowsShown > 1 ? whole?.overall ?? null : transformedData?.reduce((a: number, d: any) => a + (Number(d[yKey]) || 0), 0) ?? 0;
            if (total === null || (rowsShown === 1 && transformedData[0][yKey] === null)) {
                return (
                    <div className="qi-kpi qi-kpi-clean flex flex-col justify-center h-full px-6 py-5">
                        <div className="qi-kpi-value qi-kpi-number">–</div>
                        <div className="qi-kpi-label qi-kpi-caption">{rowsShown > 1 ? 'These figures do not add up to one number. Choose a bar or line chart.' : 'No values for this question'}</div>
                    </div>
                );
            }
            const count = doesNotAddUp ? 1 : rowsShown;
            const avg = count > 0 ? total / count : 0;
            const max = Math.max(...(transformedData?.map((d: any) => Number(d[yKey]) || 0) ?? [0]));
            return (
                <div className="qi-kpi qi-kpi-clean flex flex-col justify-center h-full px-6 py-5">
                    <div className="qi-kpi-value qi-kpi-number">{formatNumber(total)}</div>
                    <div className="qi-kpi-label qi-kpi-caption">{calculatedYLabel || 'Total'}</div>
                    {count > 1 && (
                        <div className="qi-kpi-context qi-kpi-facts">
                            <span><strong>{count.toLocaleString()}</strong> groups</span>
                            <span>Avg <strong>{formatNumber(avg)}</strong></span>
                            <span>Max <strong>{formatNumber(max)}</strong></span>
                        </div>
                    )}
                    {renderKpiGoal(total)}
                </div>
            );
        }

        let ChartComponent: any;
        // Override chart type to Line when in trend comparison mode (dual-line overlay)
        // But ONLY when there are enough data points — otherwise keep bar for grouped comparison
        const compExplicitlyOff = !config?.comparison || config?.comparison === 'none';
        const hasAnyCompData = !compExplicitlyOff && data.some((d: any) => d.previous_value !== undefined);
        const hasManyPoints = data.length > 4;
        const isTrendFromConfig = !compExplicitlyOff && (config?.comparison === 'previous_period' || config?.comparison === 'same_period_last_year' || config?.comparison === 'same_period_last_n')
            && ['day', 'week', 'month', 'quarter', 'year'].includes(config?.dimension || '');
        const isTrendFromData = !compExplicitlyOff && data.length > 2 && data.some((d: any) => d.previous_value !== undefined);
        // Only override to line for multi-point trends — few points stay as bar for grouped comparison
        const isTrendComparison = hasManyPoints && (isTrendFromConfig || isTrendFromData);
        let effectiveChartType = isTrendComparison ? 'line' : chartType;
        // Force bar chart when comparison exists with few data points (grouped bars look better than dots/lines)
        if (hasAnyCompData && !hasManyPoints && ['line', 'area', 'steppedLine', 'curvedLine', 'pie', 'doughnut'].includes(effectiveChartType)) {
            effectiveChartType = 'bar';
        }
        switch (effectiveChartType) {
            case 'bar':
            case 'horizontalBar':
            case 'stackedBar':
            case 'groupedBar':
            case 'waterfall':
            case 'funnel':
                ChartComponent = Bar; break;
            case 'combo':
                ChartComponent = Chart; break; // Mixed bar+line for dual-axis
            case 'lollipop':
                ChartComponent = Chart; break; // Mixed bar+scatter
            case 'line':
            case 'area':
            case 'stackedArea':
            case 'steppedLine':
            case 'curvedLine':
                ChartComponent = Line; break;
            case 'pie': ChartComponent = Pie; break;
            case 'doughnut': ChartComponent = Doughnut; break;
            case 'gauge': ChartComponent = Doughnut; break;
            case 'polarArea': ChartComponent = PolarArea; break;
            case 'radar': ChartComponent = Radar; break;
            case 'scatter': ChartComponent = Scatter; break;
            case 'bubble': ChartComponent = Bubble; break;
            case 'treemap': ChartComponent = Chart; break;
            default: ChartComponent = Bar;
        }

        if (chartType === 'treemap') {
            return <ChartComponent type='treemap' ref={chartRef} data={chartData as any} options={treemapOptions} plugins={plugins} />;
        }

        if (chartType === 'map') {
            return (
                <div className="w-full h-full p-2">
                    <MapChart
                        data={transformedData || []}
                        locationKey={xKey}
                        valueKey={yKey}
                        labelContent={formatting?.mapLabelContent || 'value'}
                        valueLabel={friendlySeriesLabel(calculatedYLabel)}
                        isDark={isDark}
                        onSelectLocation={onPointSelect ? (value, anchor) => {
                            const row = (transformedData || []).find((r: any) => String(r?.[xKey] ?? '').trim() === value);
                            onPointSelect({ xKey, value, label: value, anchor, metricValue: row ? Number(row[yKey]) : undefined, metricLabel: friendlySeriesLabel(calculatedYLabel) });
                        } : undefined}
                    />
                </div>
            );
        }


        // The generic <Chart> (combo, lollipop) needs an explicit base type;
        // each dataset then declares its own bar/line/scatter type.
        if (ChartComponent === Chart) {
            return <Chart type="bar" ref={chartRef as any} data={chartData as any} options={chartOptions as any} plugins={plugins} />;
        }
        return <ChartComponent ref={chartRef} data={chartData as any} options={chartOptions} plugins={plugins} />;
    };

    // The chart's numbers in words, for screen readers (and tests): each series and
    // axis formatted exactly as the tooltips and ticks show them.
    const chartInWords = (() => {
        if (['map', 'treemap', 'kpiCard', 'table', 'heatmap'].includes(String(chartType))) return '';
        const labels = (chartData?.labels || []) as any[];
        const sets = (chartData?.datasets || []).filter((d: any) => !d.qiHelper && Array.isArray(d.data));
        if (!labels.length || !sets.length || labels.length > 24) return '';
        const numberOf = (v: any) => {
            const n = v !== null && typeof v === 'object' ? (v.y ?? v.x) : v;
            return n === null || n === undefined || n === '' || isNaN(Number(n)) ? null : Number(n);
        };
        const parts = sets.map((d: any) => {
            const values: any[] = Array.isArray(d.qiValues) ? d.qiValues : d.data;
            const show = (n: number) => (d.qiSecondaryMetric ? formatForMetricName(n, d.qiSourceKey || d.label) : formatNumber(n));
            const items = labels.map((label, i) => { const n = numberOf(values[i]); return n === null ? null : `${label} ${show(n)}`; }).filter(Boolean);
            return `${d.label || friendlySeriesLabel(calculatedYLabel) || 'Value'}: ${items.join('; ')}.`;
        });
        const peak = (d: any) => Math.max(...(d.data as any[]).map(numberOf).filter((n): n is number => n !== null).map(Math.abs), 0);
        const left = sets.find((d: any) => d.yAxisID !== 'y1');
        const right = sets.find((d: any) => d.yAxisID === 'y1');
        if (left && peak(left)) parts.push(`Left axis up to about ${formatAxisNumber(peak(left))}.`);
        if (right && peak(right)) parts.push(`Right axis up to about ${formatForMetricName(peak(right), right.qiSourceKey || right.label)}.`);
        return parts.join(' ');
    })();

    const card = (
        <div data-appearance={isDark ? 'dark' : 'light'} className={`qi-visual h-full w-full flex flex-col overflow-hidden bg-transparent ${isFullscreen ? 'is-fullscreen' : ''}`}>
            {/* Controls - Hidden on Dashboard */}
            {!hideControls && (
                <div className={`qi-visual-toolbar flex items-center gap-3 border-b px-4 py-2.5 shrink-0 ${isDark ? 'border-white/10' : 'border-slate-100'}`}>
                    {/* Chart Type Dropdown */}
                    <div className="relative">
                        <button
                            onClick={() => setChartSelectorOpen(!chartSelectorOpen)}
                            className="qi-chart-type-trigger flex items-center gap-2 px-3.5 py-2 rounded-xl text-[13px] font-bold transition-all"
                        >
                            {(() => {
                                const currentType = CHART_TYPE_OPTIONS.flatMap(g => g.items).find(i => i.id === chartType);
                                if (currentType) {
                                    const Icon = currentType.icon;
                                    return <><Icon className="w-4 h-4" /><span>{currentType.label}</span></>;
                                }
                                return <><BarChart2 className="w-4 h-4" /><span>Bar</span></>;
                            })()}
                            <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                        {chartSelectorOpen && (
                            <>
                                <div className="fixed inset-0 z-40" onClick={() => setChartSelectorOpen(false)} />
                                <div className="qi-chart-menu absolute top-full left-0 mt-2 z-50 rounded-2xl p-3 w-[460px] max-w-[calc(100vw-2rem)] max-h-[500px] overflow-y-auto" role="menu" aria-label="Chart type">
                                    {CHART_TYPE_OPTIONS.map(group => (
                                        <div key={group.category} className="mb-3 last:mb-0">
                                            <div className="qi-chart-menu-group text-[11px] font-bold uppercase tracking-wider px-1 mb-1.5">{group.category}</div>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
                                                {group.items.map(type => (
                                                    <button
                                                        key={type.id}
                                                        type="button"
                                                        role="menuitemradio"
                                                        aria-checked={chartType === type.id}
                                                        aria-label={type.label}
                                                        title={suggestedTypes.has(type.id) ? `${type.label} — fits this data` : type.label}
                                                        onClick={() => { onChartTypeChange(type.id); setChartSelectorOpen(false); }}
                                                        className={`qi-chart-menu-item flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] font-medium ${chartType === type.id ? 'is-active' : ''}`}
                                                    >
                                                        <type.icon className="w-4 h-4 shrink-0" />
                                                        <span className="truncate">{type.label}</span>
                                                        {suggestedTypes.has(type.id) && chartType !== type.id && (
                                                            <span className="qi-chart-menu-fit ml-auto h-1.5 w-1.5 shrink-0 rounded-full" aria-hidden />
                                                        )}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}
                    </div>

                    {/* Other charts that fit this result, one click away */}
                    {chartSuggestions && chartSuggestions.suggestions.length > 1 && (
                        <div className="qi-chart-suggestions flex min-w-0 items-center gap-1 overflow-x-auto" role="group" aria-label="Other ways to show this result">
                            {chartSuggestions.suggestions.slice(0, 4).map((suggestion, index) => {
                                const Icon = CHART_TYPE_OPTIONS.flatMap(group => group.items).find(item => item.id === suggestion.type)?.icon || BarChart2;
                                // The chart on screen is named in the picker; don't repeat it as a chip.
                                if (isShownAs(suggestion.type)) return null;
                                return (
                                    <button
                                        key={suggestion.type}
                                        type="button"
                                        onClick={() => onChartTypeChange(suggestion.type)}
                                        aria-pressed={false}
                                        title={`${suggestion.label} — ${suggestion.reason}${index === 0 ? ' (best fit)' : ''}`}
                                        className="qi-chart-suggestion flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium"
                                    >
                                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                                        <span>{suggestion.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    <div className="flex-1" />

                    {zoom !== 1 && (
                        <button type="button" onClick={() => setZoom(1)} className="qi-viz-btn" title="Back to 100%">{Math.round(zoom * 100)}% <X className="h-3 w-3" aria-hidden /></button>
                    )}

                    {/* Smart Insight Button */}
                    {onAIInsight && (
                        <button
                            onClick={onAIInsight}
                            className={`qi-viz-btn ${isAIInsightOpen ? 'is-active' : ''}`}
                            title="Describe this chart with AI (asks before sending a picture of it)"
                            aria-label="Smart Insight"
                        >
                            <Sparkles className="w-4 h-4" aria-hidden />
                            <span>Insight</span>
                        </button>
                    )}

                    {/* Style Button */}
                    {onToggleFormat && (
                        <button
                            onClick={onToggleFormat}
                            className={`qi-viz-btn ${isFormatOpen ? 'is-active' : ''}`}
                            title="Open Formatting Panel"
                        >
                            <Palette className="h-4 w-4" />
                            <span>Style</span>
                        </button>
                    )}

                    {/* Analytics Button */}
                    {onToggleAnalytics && (
                        <button
                            onClick={onToggleAnalytics}
                            className={`qi-viz-btn ${isAnalyticsOpen ? 'is-active' : ''}`}
                            title="Open Analytics Panel"
                        >
                            <Activity className="h-4 w-4" />
                            <span>Analytics</span>
                        </button>
                    )}

                    {/* Quick Label Toggle */}
                    {onToggleLabels && (
                        <button
                            onClick={onToggleLabels}
                            className={`qi-viz-btn ${formatting?.showDataLabels ? 'is-active' : ''}`}
                            title={!formatting?.showDataLabels ? 'Show labels for all series' : effectiveDataLabelMode(formatting) === 'all' ? 'Hide labels' : 'Show all labels'}
                        >
                            <span className="qi-viz-labels-icon" aria-hidden>12</span>
                            <span>Labels</span>
                            {formatting?.showDataLabels && (
                                <span className="qi-viz-badge">
                                    {effectiveDataLabelMode(formatting) === 'all' ? 'All' : '1st'}
                                </span>
                            )}
                        </button>
                    )}
                    <button
                        type="button"
                        className={`qi-viz-btn qi-viz-icon ${isFullscreen ? 'is-active' : ''}`}
                        onClick={() => setIsFullscreen(value => !value)}
                        aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
                        title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen'}
                    >
                        {isFullscreen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
                    </button>
                    <MoreMenu
                        label="More chart actions"
                        items={[
                            { label: 'Zoom in', icon: <ZoomIn className="h-3.5 w-3.5" />, disabled: zoom >= 2, onSelect: () => setZoom(z => Math.min(2, +(z + 0.1).toFixed(1))) },
                            { label: 'Zoom out', icon: <ZoomOut className="h-3.5 w-3.5" />, disabled: zoom <= 0.5, onSelect: () => setZoom(z => Math.max(0.5, +(z - 0.1).toFixed(1))) },
                            { label: `Actual size (now ${Math.round(zoom * 100)}%)`, icon: <RotateCcw className="h-3.5 w-3.5" />, disabled: zoom === 1, onSelect: () => setZoom(1) },
                            { label: 'Download as a picture (PNG)', ariaLabel: 'Download chart picture', icon: <Download className="h-3.5 w-3.5" />, onSelect: exportChart, separatorBefore: true },
                        ]}
                    />
                </div>
            )}

            {/* Chart Area - Absolute positioning prevents flex sizing loops */}
            <div className="qi-visual-plot flex-1 min-h-0 relative overflow-auto" ref={resolvedRef}>
                {truncatedFrom > 0 && (
                    <div className={`absolute top-2 right-3 z-10 text-[11px] font-medium px-2.5 py-1 rounded-full pointer-events-none ${isDark ? 'bg-white/10 text-slate-200' : 'bg-slate-900/5 text-slate-500'}`}>
                        Showing top {transformedData.length} of {truncatedFrom.toLocaleString()}
                    </div>
                )}
                <div
                    className="absolute inset-0"
                    style={{ transform: `scale(${zoom})`, transformOrigin: 'top left', width: `${100 / zoom}%`, height: `${100 / zoom}%` }}
                >
                    <div className="relative w-full h-full" {...(chartInWords ? { role: 'img', 'aria-label': chartInWords } : {})}>
                        {renderChart()}
                    </div>
                </div>
            </div>
        </div>
    );

    // Full screen: the same chart, with all its controls, over the page.
    if (!isFullscreen) return card;
    return (
        <>
            <div className="qi-visual-placeholder h-full w-full" aria-hidden />
            {createPortal(
                <div className="qi-focus-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setIsFullscreen(false); }}>
                    <div className="qi-focus qi-focus-card" role="dialog" aria-modal="true" aria-label={`${friendlySeriesLabel(yLabel) || 'Chart'}, full screen`}>
                        {card}
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
};
