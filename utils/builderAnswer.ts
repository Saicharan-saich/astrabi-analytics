import type { AnalysisResult, FormattingConfig } from '../types';
import { isRateName } from './numberKind';

export interface BuilderQuestionDescription {
    metric?: string;
    aggregation?: string;
    dimension?: string;
    secondaryDimensions?: string[];
    secondaryMetrics?: string[];
    secondaryMetricAggregations?: Record<string, string>;
    timeFilter?: string;
    filters?: Record<string, string[]>;
    measureFilters?: Array<{ column: string; operator: string; value: number }>;
    dateFilters?: Array<{ column: string; timeGrain: string; values: string[] }>;
    sort?: string;
    limit?: number;
    comparison?: string;
    comparisonGrain?: string;
    comparisonOffset?: number;
}

const TIME_GRAINS = new Set(['day', 'week', 'month', 'quarter', 'year', 'hour', 'minute']);
const TIME_FILTERS: Record<string, string> = {
    today: 'today', yesterday: 'yesterday', this_week: 'this week',
    this_month: 'this month', this_quarter: 'this quarter', this_year: 'this year',
    last_7_days: 'the last 7 days', last_30_days: 'the last 30 days',
    last_90_days: 'the last 90 days',
};

const words = (value: string) => value.replace(/_/g, ' ').trim();
const measure = (metric: string, aggregation?: string) => {
    const label = words(metric);
    switch ((aggregation || 'SUM').toUpperCase()) {
        case 'AVG': return `average ${label}`;
        case 'COUNT': return `count of ${label}`;
        case 'COUNT_DISTINCT': return `number of unique ${label}`;
        case 'MIN': return `lowest ${label}`;
        case 'MAX': return `highest ${label}`;
        case 'NONE': return label;
        default: return `total ${label}`;
    }
};

const plural = (value: string) => {
    const label = words(value);
    if (/[^aeiou]y$/i.test(label)) return `${label.slice(0, -1)}ies`;
    if (/s$/i.test(label)) return label;
    return `${label}s`;
};

const describeFilters = (config: BuilderQuestionDescription): string[] => {
    const descriptions: string[] = [];
    for (const [column, values] of Object.entries(config.filters || {})) {
        if (values?.length) descriptions.push(`${words(column)}: ${values.slice(0, 2).join(' or ')}${values.length > 2 ? ` and ${values.length - 2} more` : ''}`);
    }
    for (const filter of config.measureFilters || []) {
        if (!filter.column || !Number.isFinite(filter.value)) continue;
        // The filter keeps groups by their total (or average), so name it that way.
        const how = filter.column === config.metric ? config.aggregation : config.secondaryMetrics?.includes(filter.column)
            ? config.secondaryMetricAggregations?.[filter.column] : isRateName(filter.column) ? 'AVG' : 'SUM';
        descriptions.push(`${measure(filter.column, how)} ${filter.operator} ${filter.value}`);
    }
    for (const filter of config.dateFilters || []) {
        if (!filter.column || !filter.values?.length) continue;
        const range = filter.values[0]?.split('__');
        descriptions.push(range?.length === 2
            ? `${words(filter.column)} from ${range[0]} to ${range[1]}`
            : `${words(filter.column)}: ${filter.values.slice(0, 2).join(' or ')}${filter.values.length > 2 ? ` and ${filter.values.length - 2} more` : ''}`);
    }
    return descriptions;
};

/** Describes only choices actually present in the Builder configuration. */
export function describeBuilderQuestion(config: BuilderQuestionDescription): string {
    if (!config.metric) return 'Choose a measure to start your question.';

    const primary = measure(config.metric, config.aggregation);
    const extras = (config.secondaryMetrics || []).map(metric =>
        measure(metric, config.secondaryMetricAggregations?.[metric] || 'SUM'));
    const dimension = config.dimension || '';
    const isTime = TIME_GRAINS.has(dimension.toLowerCase());
    const limit = Number(config.limit) || 0;
    let subject: string;

    if (dimension && !isTime && limit > 0 && (config.sort === 'desc' || config.sort === 'asc')) {
        subject = `${config.sort === 'desc' ? 'top' : 'bottom'} ${limit} ${plural(dimension)} by ${primary}`;
    } else if (isTime) {
        subject = `${primary} by ${dimension}`;
    } else if (dimension) {
        subject = `${primary} by ${words(dimension)}`;
    } else {
        subject = primary;
    }

    if (extras.length) subject += `, alongside ${extras.join(' and ')}`;
    const otherGroups = (config.secondaryDimensions || []).filter(field => field && field !== dimension);
    if (otherGroups.length) subject += `, also grouped by ${otherGroups.map(words).join(' and ')}`;
    if (limit > 0 && dimension && (isTime || !['desc', 'asc'].includes(config.sort || ''))) {
        subject += `, limited to ${limit} results`;
    }
    if (config.timeFilter && config.timeFilter !== 'all_time') {
        const time = TIME_FILTERS[config.timeFilter] || words(config.timeFilter);
        subject += ` for ${time}`;
    }
    const filters = describeFilters(config);
    if (filters.length) subject += `, filtered to ${filters.slice(0, 2).join('; ')}${filters.length > 2 ? ` and ${filters.length - 2} more filters` : ''}`;
    if (config.comparison === 'previous_period') subject += ', compared with the previous period';
    else if (config.comparison === 'same_period_last_year') subject += ', compared with the same period last year';
    else if (config.comparison === 'same_period_last_n') {
        const count = config.comparisonOffset || 1;
        const grain = config.comparisonGrain || 'period';
        subject += `, compared with ${count} ${grain}${count === 1 ? '' : 's'} earlier`;
    }
    return `You are viewing ${subject}.`;
}

/** Adds a factual finding only when it can be read unambiguously from the result. */
/** For an answer with a comparison: the two totals and the change, in one sentence. */
export function describeComparison(result: AnalysisResult | undefined): string | null {
    const config: any = result?.config;
    if (!result || result.error || !config?.comparison || config.comparison === 'none' || !result.data?.length) return null;
    const aggregation = String(config.aggregation || 'SUM').toUpperCase();
    // Both periods as a whole. Adding up the rows shown missed anything sold in
    // only one of the two, and averages, highs and customers do not add up.
    let now = result.comparisonTotals?.now ?? null;
    let before = result.comparisonTotals?.before ?? null;
    if (!result.comparisonTotals) {
        // Saved before totals were kept: only one row, or a total with every row paired, can be read safely.
        const rows = result.data.filter((row: any) => Number.isFinite(Number(row[result.yKey] ?? NaN)) && Number.isFinite(Number(row.previous_value ?? NaN)));
        const safe = rows.length === result.data.length && (rows.length === 1 || ['SUM', 'COUNT'].includes(aggregation));
        if (!safe) return null;
        now = rows.reduce((sum: number, row: any) => sum + Number(row[result.yKey]), 0);
        before = rows.reduce((sum: number, row: any) => sum + Number(row.previous_value), 0);
    }
    if (now === null || before === null) return null;
    const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });
    const grain = config.comparisonGrain || 'period';
    const timeFilter = String(config.timeFilter || '');
    const rolling = timeFilter.match(/^last_(\d+)_(days|weeks|months|years)$/);
    const dates = result.comparisonDates;
    const wholeMonths = Boolean(dates && dates.start.endsWith('-01') && new Date(Date.parse(`${dates.end}T00:00:00Z`) + 86_400_000).getUTCDate() === 1);
    const calendar = ({ today: 'day', yesterday: 'day', this_week: 'week', this_month: 'month', this_quarter: 'quarter', this_year: 'year' } as Record<string, string>)[timeFilter];
    const against = config.comparison === 'same_period_last_n'
        ? `the same period ${Number(config.comparisonOffset) > 1 ? `${config.comparisonOffset} ${grain}s` : `a ${grain}`} earlier`
        : config.comparison === 'same_period_last_year' ? 'the same period a year earlier'
            : rolling ? `the ${rolling[1]} ${rolling[2]} before`
                : calendar === 'day' ? 'the day before'
                    : calendar ? (wholeMonths && (calendar === 'month') ? 'the month before' : `the same days of the ${calendar} before`) : 'the period before';
    // Say which dates, so the figure can be found again.
    const day = (value: string, year: boolean) => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
    const when = !dates ? '' : dates.start === dates.end ? ` (${day(dates.end, true)})` : ` (${day(dates.start, dates.start.slice(0, 4) !== dates.end.slice(0, 4))} to ${day(dates.end, true)})`;
    const change = before ? (now - before) / Math.abs(before) : null;
    const how = change === null ? '' : ` (${change >= 0 ? '+' : '−'}${Math.abs(change * 100).toFixed(1)}%)`;
    const lead = ({ AVG: 'On average', MEDIAN: 'Typically', MIN: 'Lowest overall', MAX: 'Highest overall', COUNT_DISTINCT: 'Different ones overall' } as Record<string, string>)[aggregation] || 'In total';
    const partial = Number(config.limit) > 0 || config.measureFilters?.length;
    return `${lead}${partial ? ', including groups not listed' : ''}: ${fmt(now)} against ${fmt(before)} in ${against}${when}${how}.`;
}

export function describeBuilderFinding(result: AnalysisResult | undefined, formatting?: FormattingConfig): string | null {
    if (!result) return null;
    const compared = describeComparison(result);
    if (compared) return compared;
    if (result.error || result.config?.secondaryMetrics?.length || (result.config?.comparison && result.config.comparison !== 'none')) return null;
    const rows = result.data || [];
    if (!rows.length) return 'No matching data was found for this question.';
    if (rows.length !== 1 || !result.yKey || !result.config?.metric) return null;
    const value = Number(rows[0]?.[result.yKey]);
    if (!Number.isFinite(value)) return null;

    const format = formatting?.numberFormat;
    const rendered = format === 'percent'
        ? `${(Math.abs(value) <= 1 && value !== 0 ? value * 100 : value).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`
        : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
    const label = measure(result.config.metric, result.config.aggregation);
    return result.config.dimension && rows[0]?.[result.xKey] != null
        ? `For ${words(result.config.dimension)} ${String(rows[0][result.xKey])}, ${label} is ${rendered}.`
        : `${label.charAt(0).toUpperCase()}${label.slice(1)} is ${rendered}.`;
}
