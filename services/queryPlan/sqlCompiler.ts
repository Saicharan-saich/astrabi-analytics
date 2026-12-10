// ═══════════════════════════════════════════════════════════════════
// sqlCompiler — Compiles a QueryPlan AST into valid SQL (DuckDB/Postgres)
// This is NOT a string templater. It walks the AST and emits
// syntactically correct SQL guaranteed to match the JS engine output.
// ═══════════════════════════════════════════════════════════════════

import {
    QueryPlan, Expression, Metric, Dimension, RowFilter, RangeFilter, DateFilter,
    GroupFilter, OrderBy, AggregationType, dimensionId,
    EnrichedQuery, ComparisonConfig, TableCalculation
} from './types';
import { escapeStringValue } from '../analysisValidator';
import { dateRangePredicate } from './sqlPrimitives';
import { comparisonWindow } from '../comparisonPeriod';

// ── HELPERS ──────────────────────────────────────────────────────

/** Safely quote an identifier for SQL */
function safeId(name: string): string {
    if (!name) return '"unnamed"';
    if (name.includes('\0')) throw new Error('SQL identifiers cannot contain a null character');
    return `"${name.replace(/"/g, '""')}"`;
}

/** Safely format a date string for SQL */
function safeDate(dateStr: string): string {
    const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return "'1970-01-01'";
    return `'${escapeStringValue(dateStr)}'`;
}

// ── EXPRESSION COMPILER ──────────────────────────────────────────

function compileExpression(expr: Expression): string {
    switch (expr.type) {
        case 'column':
            return safeId(expr.column);
        case 'literal':
            if (typeof expr.value === 'string') return `'${escapeStringValue(expr.value)}'`;
            if (typeof expr.value === 'boolean') return expr.value ? 'TRUE' : 'FALSE';
            return String(expr.value);
        case 'binary_op': {
            const left = compileExpression(expr.left);
            const right = compileExpression(expr.right);
            const ops = { add: '+', subtract: '-', multiply: '*', divide: '/' };
            return `(${left} ${ops[expr.op]} ${right})`;
        }
        case 'function':
            return `${expr.name}(${expr.args.map(compileExpression).join(', ')})`;
        default:
            return '0';
    }
}

// ── AGGREGATION COMPILER ─────────────────────────────────────────

function compileAggregation(agg: AggregationType, expr: string): string {
    switch (agg) {
        case 'COUNT_DISTINCT': return `COUNT(DISTINCT ${expr})`;
        case 'COUNT_ALL': return `COUNT(*)`;
        case 'COUNT': return `COUNT(${expr})`;
        case 'SUM': return `SUM(${expr})`;
        case 'AVG': return `AVG(${expr})`;
        case 'MEDIAN': return `MEDIAN(${expr})`;
        case 'MIN': return `MIN(${expr})`;
        case 'MAX': return `MAX(${expr})`;
        case 'NONE': return expr; // Raw column — no aggregation
        default: return `SUM(${expr})`;
    }
}

/** Compile one metric, including governed weighted averages for ratio fields. */
function compileMetricAggregation(metric: Metric): string {
    const expr = compileExpression(metric.expression);
    if (metric.aggregation === 'AVG' && metric.weightExpression) {
        const weight = compileExpression(metric.weightExpression);
        // Match the JS engine: rows without a numeric metric value do not add
        // their weight to the denominator.
        return `SUM(${expr} * ${weight}) / NULLIF(SUM(CASE WHEN ${expr} IS NOT NULL THEN ${weight} END), 0)`;
    }
    return compileAggregation(metric.aggregation, expr);
}

// ── DIMENSION COMPILER ───────────────────────────────────────────

function compileDimensionSelect(dim: Dimension): string {
    if (dim.type === 'column') {
        return safeId(dim.column);
    }
    // Time bucket: emit DATE_TRUNC for proper date semantics
    // Cast to string only at SELECT level to preserve JS engine format parity
    const grain = dim.grain;
    const src = safeId(dim.sourceColumn);
    const alias = safeId(dim.alias);

    switch (grain) {
        case 'minute':
            return `strftime('%-I:%M %p', DATE_TRUNC('minute', ${src}::TIMESTAMP)) AS ${alias}`;
        case 'hour':
            return `strftime('%-I %p', DATE_TRUNC('hour', ${src}::TIMESTAMP)) AS ${alias}`;
        case 'year':
            return `EXTRACT(YEAR FROM ${src}::TIMESTAMP)::TEXT AS ${alias}`;
        case 'quarter':
            return `(EXTRACT(YEAR FROM ${src}::TIMESTAMP)::TEXT || '-Q' || EXTRACT(QUARTER FROM ${src}::TIMESTAMP)::TEXT) AS ${alias}`;
        case 'month':
            return `strftime('%Y-%m', DATE_TRUNC('month', ${src}::TIMESTAMP)) AS ${alias}`;
        case 'week':
            return `(EXTRACT(ISOYEAR FROM ${src}::TIMESTAMP)::TEXT || '-W' || LPAD(EXTRACT(WEEK FROM ${src}::TIMESTAMP)::TEXT, 2, '0')) AS ${alias}`;
        case 'day':
            return `DATE_TRUNC('day', ${src}::TIMESTAMP)::DATE::TEXT AS ${alias}`;
        default:
            return `${src} AS ${alias}`;
    }
}

function compileDimensionGroupBy(dim: Dimension): string {
    if (dim.type === 'column') {
        return safeId(dim.column);
    }
    // GROUP BY uses the expression, NOT the alias (SQL standard)
    // Use DATE_TRUNC for index-friendly grouping on date columns
    const src = safeId(dim.sourceColumn);
    switch (dim.grain) {
        case 'minute':
            return `strftime('%-I:%M %p', DATE_TRUNC('minute', ${src}::TIMESTAMP))`;
        case 'hour':
            return `strftime('%-I %p', DATE_TRUNC('hour', ${src}::TIMESTAMP))`;
        case 'year':
            return `EXTRACT(YEAR FROM ${src}::TIMESTAMP)`;
        case 'quarter':
            return `EXTRACT(YEAR FROM ${src}::TIMESTAMP), EXTRACT(QUARTER FROM ${src}::TIMESTAMP)`;
        case 'month':
            return `DATE_TRUNC('month', ${src}::TIMESTAMP)`;
        case 'week':
            return `EXTRACT(ISOYEAR FROM ${src}::TIMESTAMP), EXTRACT(WEEK FROM ${src}::TIMESTAMP)`;
        case 'day':
            return `DATE_TRUNC('day', ${src}::TIMESTAMP)`;
        default:
            return src;
    }
}

// ── FILTER COMPILERS ─────────────────────────────────────────────

function compileRowFilter(f: RowFilter): string {
    const col = safeId(f.column);
    if (f.op === 'IN' || f.op === 'NOT_IN') {
        const vals = Array.isArray(f.value)
            ? f.value.map(v => `'${escapeStringValue(String(v))}'`).join(', ')
            : `'${escapeStringValue(String(f.value))}'`;
        // "Unknown" is how the app labels a blank cell, so picking it picks the blanks.
        const values = (Array.isArray(f.value) ? f.value : [f.value]).map(v => String(v).trim().toLowerCase());
        if (values.includes('unknown')) return f.op === 'IN' ? `(${col} IN (${vals}) OR ${col} IS NULL)` : `(${col} NOT IN (${vals}) AND ${col} IS NOT NULL)`;
        return f.op === 'IN' ? `${col} IN (${vals})` : `(${col} NOT IN (${vals}) OR ${col} IS NULL)`;
    }
    // Scalar comparison
    const val = typeof f.value === 'string' ? `'${escapeStringValue(f.value)}'`
        : typeof f.value === 'boolean' ? (f.value ? 'TRUE' : 'FALSE')
            : String(f.value);
    return `${col} ${f.op} ${val}`;
}

function compileRangeFilter(f: RangeFilter): string {
    // Shared day-granularity date predicate (casts to DATE — inclusive end day,
    // safe on text-loaded date columns). Same primitive the correction engine uses.
    return dateRangePredicate(safeId(f.column), f.start, f.end);
}

function compileGroupFilter(gf: GroupFilter, metrics: Metric[]): string {
    const metric = gf.metric || metrics.find(m => m.id === gf.metricId);
    if (!metric) return '1=1';
    const aggExpr = compileMetricAggregation(metric);
    // A total of blanks is 0 in the app, so it is here too.
    return `${metric.aggregation === 'SUM' ? `COALESCE(${aggExpr}, 0)` : aggExpr} ${gf.op} ${gf.value}`;
}

function compileDateFilter(df: DateFilter): string {
    const col = safeId(df.column);
    const vals = df.values.map(v => `'${escapeStringValue(v)}'`).join(', ');

    switch (df.timeGrain) {
        case 'minute':
            return `strftime('%-I:%M %p', DATE_TRUNC('minute', ${col}::TIMESTAMP)) IN (${vals})`;
        case 'hour':
            return `strftime('%-I %p', DATE_TRUNC('hour', ${col}::TIMESTAMP)) IN (${vals})`;
        case 'year':
            return `EXTRACT(YEAR FROM ${col}::TIMESTAMP)::TEXT IN (${vals})`;
        case 'quarter':
            return `(EXTRACT(YEAR FROM ${col}::TIMESTAMP)::TEXT || '-Q' || EXTRACT(QUARTER FROM ${col}::TIMESTAMP)::TEXT) IN (${vals})`;
        case 'month':
            return `strftime('%Y-%m', DATE_TRUNC('month', ${col}::TIMESTAMP)) IN (${vals})`;
        case 'week':
            return `(EXTRACT(ISOYEAR FROM ${col}::TIMESTAMP)::TEXT || '-W' || LPAD(EXTRACT(WEEK FROM ${col}::TIMESTAMP)::TEXT, 2, '0')) IN (${vals})`;
        case 'day':
            return `DATE_TRUNC('day', ${col}::TIMESTAMP)::DATE::TEXT IN (${vals})`;
        default:
            return `${col} IN (${vals})`;
    }
}

// ── ORDER BY COMPILER ────────────────────────────────────────────

function compileOrderBy(ob: OrderBy, plan: QueryPlan): string {
    if (ob.type === 'metric') {
        // Use the metric alias for ORDER BY (guaranteed to exist in SELECT)
        const metric = plan.metrics.find(m => m.id === ob.metricId);
        if (metric) {
            // Cutting to the lowest N: a total of blanks is 0 and takes its place among them.
            if (plan.limit && metric.aggregation === 'SUM') return `COALESCE(${safeId(metric.alias)}, 0) ${ob.direction}`;
            return `${safeId(metric.alias)} ${ob.direction}`;
        }
    }
    if (ob.type === 'dimension') {
        // Find the dimension and use its output name
        const dim = plan.dimensions.find(d => dimensionId(d) === ob.dimensionId);
        if (dim) {
            if (dim.type === 'column') return `${safeId(dim.column)} ${ob.direction}`;
            // 2 PM comes after 10 AM: order by the clock, not by the label.
            if (dim.grain === 'hour' || dim.grain === 'minute') return `STRPTIME(${safeId(dim.alias)}, '${dim.grain === 'hour' ? '%-I %p' : '%-I:%M %p'}') ${ob.direction}`;
            return `${safeId(dim.alias)} ${ob.direction}`;
        }
    }
    return '';
}

// ═══════════════════════════════════════════════════════════════════
// MAIN: compileSQL
// ═══════════════════════════════════════════════════════════════════

export function compileSQL(plan: QueryPlan, extraSelect: string[] = []): string {
    // ── Distribution / histogram (special shape) ─────────────────
    // Bins a numeric column into N buckets and counts rows per bucket.
    if (plan._distribution) {
        const src = `"${plan.source.replace(/"/g, '""')}"`;
        const col = safeId(plan._distribution.column);
        const n = Math.max(2, Math.min(50, Math.floor(plan._distribution.bins) || 10));
        // Equal-width bins without width_bucket (not in DuckDB-WASM): normalise the
        // value to [0,1] over [min,max], scale to n, floor, and cap the top value
        // into the last bucket.
        const minSub = `(SELECT MIN(${col}) FROM ${src})`;
        const rangeSub = `NULLIF((SELECT MAX(${col}) - MIN(${col}) FROM ${src}), 0)`;
        return [
            `SELECT LEAST(CAST(FLOOR((${col} - ${minSub}) / ${rangeSub} * ${n}) AS BIGINT), ${n - 1}) AS bucket,`,
            `       COUNT(*) AS count`,
            `FROM ${src}`,
            `WHERE ${col} IS NOT NULL`,
            `GROUP BY bucket`,
            `ORDER BY bucket`,
        ].join('\n');
    }

    const parts: string[] = [];

    // ── SELECT ───────────────────────────────────────────────────
    const selectCols: string[] = [];

    // Dimensions first (SELECT order = GROUP BY order)
    for (const dim of plan.dimensions) {
        selectCols.push(compileDimensionSelect(dim));
    }

    // Metrics
    for (const metric of plan.metrics) {
        const aggExpr = compileMetricAggregation(metric);
        selectCols.push(`${aggExpr} AS ${safeId(metric.alias)}`);
    }

    parts.push(`SELECT ${[...selectCols, ...extraSelect].join(', ')}`);

    // ── FROM ─────────────────────────────────────────────────────
    // Use original source name (inside double quotes, any character is valid SQL)
    // Don't sanitize — the DuckDB rewrite layer handles name matching
    parts.push(`FROM "${plan.source.replace(/"/g, '""')}"`);

    // ── WHERE (row filters + range filters + date filters) ───────
    const whereClauses: string[] = [];
    for (const rf of plan.filters.row) {
        whereClauses.push(compileRowFilter(rf));
    }
    for (const rf of plan.filters.range) {
        whereClauses.push(compileRangeFilter(rf));
    }
    for (const df of plan.filters.date) {
        whereClauses.push(compileDateFilter(df));
    }
    // Row-level "vs aggregate" filters (e.g. above-average order value).
    for (const af of plan._aggregateFilters || []) {
        const col = safeId(af.column);
        const cmpCol = safeId(af.compareColumn);
        whereClauses.push(`${col} ${af.op} (SELECT ${af.compareAgg}(${cmpCol}) FROM "${plan.source.replace(/"/g, '""')}")`);
    }
    // Text-contains filters (LIKE / NOT LIKE).
    for (const lf of plan._likeFilters || []) {
        const col = safeId(lf.column);
        whereClauses.push(`${col} ${lf.negate ? 'NOT LIKE' : 'LIKE'} '${escapeStringValue(lf.pattern)}'`);
    }
    // Rows with no date have no place on a time axis.
    const timeSource = plan.dimensions.find(d => d.type === 'time_bucket');
    if (plan._skipUndated && timeSource?.type === 'time_bucket') whereClauses.push(`${safeId(timeSource.sourceColumn)} IS NOT NULL`);
    if (whereClauses.length > 0) {
        parts.push(`WHERE ${whereClauses.join(' AND ')}`);
    }

    // ── GROUP BY ─────────────────────────────────────────────────
    if (plan.dimensions.length > 0) {
        const groupCols = plan.dimensions.map(compileDimensionGroupBy);
        parts.push(`GROUP BY ${groupCols.join(', ')}`);
    }

    // ── HAVING (group filters) ───────────────────────────────────
    const havingClauses: string[] = plan.filters.group.map(gf => compileGroupFilter(gf, plan.metrics));

    // Grouped above/below-average: compare each group's aggregate to the AVERAGE
    // of all group aggregates (a nested subquery over the same grouping).
    if (plan._groupAvgHaving && plan.dimensions.length > 0) {
        const m = plan.metrics[plan._groupAvgHaving.metricIndex];
        if (m) {
            const aggExpr = compileMetricAggregation(m);
            const src = `"${plan.source.replace(/"/g, '""')}"`;
            const whereStr = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '';
            const groupStr = plan.dimensions.map(compileDimensionGroupBy).join(', ');
            const inner = `SELECT ${aggExpr} AS __g FROM ${src}${whereStr} GROUP BY ${groupStr}`;
            havingClauses.push(`${aggExpr} ${plan._groupAvgHaving.op} (SELECT AVG(__g) FROM (${inner}))`);
        }
    }

    if (havingClauses.length > 0) {
        parts.push(`HAVING ${havingClauses.join(' AND ')}`);
    }

    // ── ORDER BY ─────────────────────────────────────────────────
    if (plan.orderBy.length > 0) {
        const orderClauses = plan.orderBy
            .map(ob => compileOrderBy(ob, plan))
            .filter(Boolean);
        if (orderClauses.length > 0) {
            parts.push(`ORDER BY ${orderClauses.join(', ')}`);
        }
    }

    // ── LIMIT ────────────────────────────────────────────────────
    if (plan.limit && plan.limit > 0) {
        parts.push(`LIMIT ${Math.min(plan.limit, 10000)}`);
    }

    return parts.join('\n');
}

/**
 * This period next to an earlier one, by the same rules as the engine
 * (evaluation/comparisonEngine): the earlier period keeps the filters and
 * splits but not the limit or the amount filter; buckets are paired by their
 * position in the two windows, so a day with no rows does not shift the rest.
 */
function compileComparison(plan: QueryPlan, comp: ComparisonConfig, finalOrderBy: string): string {
    const metric = safeId(plan.metrics[0].alias);
    const additive = ['SUM', 'COUNT', 'COUNT_ALL', 'COUNT_DISTINCT'].includes(plan.metrics[0].aggregation);
    const now = plan.metrics[0].aggregation === 'SUM' ? `COALESCE(${metric}, 0)` : metric; // a total of blanks is 0
    const time = plan.dimensions.find((d): d is Extract<Dimension, { type: 'time_bucket' }> => d.type === 'time_bucket');
    const clock = time?.grain === 'hour' || time?.grain === 'minute';
    const header = ['-- Postgres/DuckDB compatible'];
    const limit = plan.limit && plan.limit > 0 ? `LIMIT ${Math.min(plan.limit, 10000)}` : '';
    const dateKey = plan._dateColumnKey || 'date';
    const onDate = (column: string) => column.toLowerCase().replace(/[_\s]+/g, '') === dateKey.toLowerCase().replace(/[_\s]+/g, '');
    const unsorted: QueryPlan = { ...plan, orderBy: [], limit: undefined };
    const splits = plan.dimensions.filter(d => d.type === 'column' || clock)
        .map(d => safeId(dimensionId(d))).map(col => `COALESCE(CAST(c.${col} AS VARCHAR), '') = COALESCE(CAST(p.${col} AS VARCHAR), '')`);
    const day = `MIN(CAST(${safeId(dateKey)} AS DATE))`;
    const lit = (value: string) => `DATE '${escapeStringValue(value)}'`;
    const base = `-- Comparison: ${comp.type}`;
    /** How many buckets after the first one a date falls. Weeks start on Monday. */
    const bucketsSince = (from: string, date: string): string => {
        if (time?.grain !== 'week') return `DATE_DIFF('${time?.grain}', ${lit(from)}, ${date})`;
        const monday = new Date(`${from}T00:00:00Z`);
        monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
        return `CAST(FLOOR(DATE_DIFF('day', ${lit(monday.toISOString().slice(0, 10))}, ${date}) / 7) AS INTEGER)`;
    };

    if (comp.dateRange?.start && comp.dateRange?.end) {
        const { start, end } = comp.dateRange;
        const window = comparisonWindow({ comparison: comp.type, start, end, timeFilter: comp.timeFilter, grain: comp.grain, offset: comp.offset });
        const previous: QueryPlan = {
            ...unsorted, metrics: [plan.metrics[0]],
            filters: {
                row: plan.filters.row, group: [], date: plan.filters.date.filter(f => !onDate(f.column)),
                range: [...plan.filters.range.filter(f => !f._isTimeFilter && !onDate(f.column)), { column: dateKey, start: window.start, end: window.end }],
            },
        };
        const paired = Boolean(time && !clock);
        const byDay = time?.grain === 'day' && window.months > 0;
        const position = (from: string) => byDay
            ? `DATE_DIFF('month', ${lit(from)}, ${day}) * 100 + EXTRACT(DAY FROM ${day}) AS "__position"`
            : `${bucketsSince(from, day)} AS "__position"`;
        const on = [...(paired ? ['c."__position" = p."__position"'] : []), ...splits];
        // A day or bucket the earlier window does not have is blank, not 0.
        const exists = !paired ? '' : byDay
            ? `EXTRACT(DAY FROM CAST(c.${safeId(time!.alias)} AS DATE) - INTERVAL ${window.months} MONTH) = EXTRACT(DAY FROM CAST(c.${safeId(time!.alias)} AS DATE))`
            : `c."__position" <= ${bucketsSince(window.start, lit(window.end))}`;
        const value = additive ? `COALESCE(p.${metric}, 0)` : `p.${metric}`;
        const earlier = exists ? `CASE WHEN ${exists} THEN ${value} END` : value;
        return [
            ...header, base,
            `-- Current period:    ${start} to ${end}`,
            `-- Comparison period: ${window.start} to ${window.end}`,
            `WITH current_period AS (`, compileSQL(unsorted, paired ? [position(start)] : []), `),`,
            `previous_base AS (`, compileSQL(previous, paired ? [position(window.start)] : []), `),`,
            `paired AS (`,
            `SELECT ${[...plan.dimensions.map(dimensionId), ...plan.metrics.map(m => m.alias)].map(col => `c.${safeId(col)}`).join(', ')}, ${earlier} AS "previous_value"`,
            `FROM current_period c`,
            `LEFT JOIN previous_base p ON ${on.length ? on.join(' AND ') : 'TRUE'}`,
            `)`,
            `SELECT *, (${now} - "previous_value") / NULLIF(ABS("previous_value"), 0) * 100 AS "growth_pct"`,
            `FROM paired`,
            finalOrderBy, limit,
        ].filter(Boolean).join('\n');
    }

    // No time range: each bucket against an earlier bucket of the same size.
    const size: Record<string, number> = { month: 1, quarter: 3, year: 12 };
    const n = Math.max(1, comp.offset || 1);
    let back = 0;
    if (time && !clock) {
        if (comp.type === 'previous_period') back = 1;
        else {
            const months = comp.type === 'same_period_last_year' ? 12 : (size[comp.grain || 'month'] || 0) * n;
            const days = months ? 0 : (comp.grain === 'week' ? 7 : 1) * n;
            if (size[time.grain]) back = months ? Math.max(1, months / size[time.grain]) : 1;
            else if (days) back = time.grain === 'week' ? Math.max(1, days / 7) : days;
        }
    }
    if (!back || !Number.isInteger(back)) return [...header, `${base}, worked out in the app (no time range picked)`, compileSQL(plan)].join('\n');
    const value = additive ? `COALESCE(p.${metric}, 0)` : `p.${metric}`;
    return [
        ...header, base,
        `WITH base AS (`, compileSQL(unsorted, [`${bucketsSince('1900-01-01', day)} AS "__position"`]), `),`,
        `paired AS (`,
        `SELECT ${[...plan.dimensions.map(dimensionId), ...plan.metrics.map(m => m.alias)].map(col => `c.${safeId(col)}`).join(', ')}, CASE WHEN c."__position" - ${back} >= (SELECT MIN("__position") FROM base) THEN ${value} END AS "previous_value"`,
        `FROM base c`,
        `LEFT JOIN base p ON ${[`p."__position" = c."__position" - ${back}`, ...splits].join(' AND ')}`,
        `)`,
        `SELECT *, (${now} - "previous_value") / NULLIF(ABS("previous_value"), 0) * 100 AS "growth_pct"`,
        `FROM paired`,
        finalOrderBy, limit,
    ].filter(Boolean).join('\n');
}

// ═══════════════════════════════════════════════════════════════════
// ENRICHED SQL — Wraps base query with CTEs for comparisons + table calcs
// Targets: Postgres / DuckDB
// ═══════════════════════════════════════════════════════════════════

export function compileEnrichedSQL(enriched: EnrichedQuery): string {
    const plan = enriched.basePlan;
    const baseSQL = compileSQL(plan);
    const hasComparison = !!enriched.comparison;
    const hasCalcs = enriched.calculations && enriched.calculations.length > 0;

    // If no enrichment needed, return base SQL
    if (!hasComparison && !hasCalcs) return baseSQL;

    // ── Identify time vs categorical dimensions ──────────────────
    const timeDim = plan.dimensions.find(d => d.type === 'time_bucket');
    const partitionDims = plan.dimensions.filter(d => d.type === 'column');
    const primaryMetric = plan.metrics[0];

    if (!primaryMetric) return baseSQL; // No metric → nothing to enrich

    const metricAlias = safeId(primaryMetric.alias);
    const timeDimAlias = timeDim ? safeId(timeDim.alias) : null;
    const partitionCols = partitionDims.map(d => safeId(d.column));

    // Build PARTITION BY clause (empty if no categorical dims)
    const partitionClause = partitionCols.length > 0
        ? `PARTITION BY ${partitionCols.join(', ')} `
        : '';

    // Build ORDER BY clause for windows (must use time dim)
    // If no time dim, windows are not safe → skip
    const windowOrderClause = timeDimAlias
        ? `ORDER BY ${timeDimAlias} ASC`
        : null;

    // Collect all ORDER BY from the plan for the final output
    const planOrderClauses = plan.orderBy
        .map(ob => compileOrderBy(ob, plan))
        .filter(Boolean);
    const finalOrderBy = planOrderClauses.length > 0
        ? `ORDER BY ${planOrderClauses.join(', ')}`
        : (windowOrderClause ? `ORDER BY ${timeDimAlias} ASC` : '');

    const ctes: string[] = [];
    const selectExprs: string[] = ['*'];
    let currentSource = 'base';

    // ── CTE: base ────────────────────────────────────────────────
    // Strip ORDER BY and LIMIT from the base SQL — they belong in the final SELECT
    const baseSQLForCTE = baseSQL
        .replace(/\nORDER BY[^\n]*/i, '')
        .replace(/\nLIMIT[^\n]*/i, '');
    ctes.push(`base AS (\n${baseSQLForCTE}\n)`);

    if (hasComparison && enriched.comparison) return compileComparison(plan, enriched.comparison, finalOrderBy);

    // ── CTE: enriched (table calculations) ───────────────────────
    if (hasCalcs && enriched.calculations && enriched.calculations.length > 0) {
        const calcs = enriched.calculations;
        const calcExprs: string[] = [];
        // Over time, rows are placed by their period, so a month with no sales counts
        // as the period before (0 for a total) instead of being skipped.
        const onTimeline = timeDim && timeDim.type === 'time_bucket' && !['hour', 'minute'].includes(timeDim.grain) ? timeDim : null;
        const additive = ['SUM', 'COUNT', 'COUNT_ALL', 'COUNT_DISTINCT'].includes(primaryMetric.aggregation);
        if (onTimeline) {
            const day = `MIN(CAST(${safeId(onTimeline.sourceColumn)} AS DATE))`;
            const place = onTimeline.grain === 'week'
                ? `CAST(FLOOR(DATE_DIFF('day', DATE '1900-01-01', ${day}) / 7) AS INTEGER)`
                : `DATE_DIFF('${onTimeline.grain}', DATE '1900-01-01', ${day})`;
            ctes[0] = `base AS (\n${compileSQL({ ...plan, orderBy: [], limit: undefined }, [`${place} AS "__position"`])}\n)`;
        }
        const windowSpec = onTimeline ? `${partitionClause}ORDER BY "__position"` : windowOrderClause
            ? `${partitionClause}${windowOrderClause}`
            : null;
        const first = `(SELECT MIN("__position") FROM base)`;
        const previous = onTimeline
            ? `CASE WHEN "__position" = ${first} THEN NULL WHEN LAG("__position") OVER (${windowSpec}) = "__position" - 1 THEN LAG(${metricAlias}) OVER (${windowSpec}) ELSE ${additive ? '0' : 'NULL'} END`
            : `LAG(${metricAlias}) OVER (${windowSpec})`;

        for (const calc of calcs) {
            switch (calc) {
                case 'running_total':
                    if (!windowSpec && planOrderClauses.length) {
                        calcExprs.push(`SUM(${metricAlias}) OVER (ORDER BY ${planOrderClauses.join(', ')} ROWS UNBOUNDED PRECEDING) AS "running_total"`);
                    } else if (windowSpec) {
                        calcExprs.push(`SUM(${metricAlias}) OVER (${windowSpec} ROWS UNBOUNDED PRECEDING) AS "running_total"`);
                    }
                    break;
                case 'pct_of_total': {
                    // Of everything. Partitioning by the groups themselves made each one 100%.
                    calcExprs.push(`${metricAlias} / NULLIF(SUM(${metricAlias}) OVER (), 0) * 100 AS "pct_of_total"`);
                    break;
                }
                case 'moving_avg': {
                    const w = enriched.movingAvgWindow || 3;
                    if (windowSpec) {
                        calcExprs.push(onTimeline
                            ? additive
                                ? `SUM(${metricAlias}) OVER (${windowSpec} RANGE BETWEEN ${w - 1} PRECEDING AND CURRENT ROW) / LEAST(${w}, "__position" - ${first} + 1) AS "moving_avg_${w}"`
                                : `AVG(${metricAlias}) OVER (${windowSpec} RANGE BETWEEN ${w - 1} PRECEDING AND CURRENT ROW) AS "moving_avg_${w}"`
                            : `AVG(${metricAlias}) OVER (${windowSpec} ROWS BETWEEN ${w - 1} PRECEDING AND CURRENT ROW) AS "moving_avg_${w}"`);
                    }
                    break;
                }
                case 'pct_change':
                    if (windowSpec) {
                        calcExprs.push(`(${metricAlias} - (${previous})) / NULLIF(ABS(${previous}), 0) * 100 AS "pct_change"`);
                    }
                    break;
                case 'rank':
                    calcExprs.push(`RANK() OVER (ORDER BY ${metricAlias} DESC) AS "rank"`);
                    break;
                case 'rank_asc':
                    calcExprs.push(`RANK() OVER (ORDER BY ${metricAlias} ASC) AS "rank_low_to_high"`);
                    break;
                case 'difference':
                    if (windowSpec) {
                        calcExprs.push(`${metricAlias} - (${previous}) AS "difference"`);
                    }
                    break;
            }
        }

        if (calcExprs.length > 0) {
            ctes.push(`enriched AS (\n    SELECT *,\n        ${calcExprs.join(',\n        ')}\n    FROM ${currentSource}\n)`);
            currentSource = 'enriched';
            selectExprs.length = 0;
            selectExprs.push(onTimeline ? '* EXCLUDE ("__position")' : '*');
        }
    }

    // ── Final SELECT ─────────────────────────────────────────────
    const limitClause = plan.limit && plan.limit > 0
        ? `\nLIMIT ${Math.min(plan.limit, 10000)}`
        : '';

    const header = '-- Postgres/DuckDB compatible';
    const withClause = `WITH ${ctes.join(',\n')}`;
    const finalSelect = `SELECT ${selectExprs.join(',\n       ')}\nFROM ${currentSource}`;
    const finalOrder = finalOrderBy ? `\n${finalOrderBy}` : '';

    return `${header}\n${withClause}\n${finalSelect}${finalOrder}${limitClause}`;
}
