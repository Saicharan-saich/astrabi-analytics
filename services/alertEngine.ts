/**
 * alertEngine.ts — QueryPlan-Powered Alert Evaluation Engine
 * 
 * Alerts generate QueryPlans → evaluateLocally() → compare against conditions.
 * NO separate SQL generation — reuses the existing semantic query pipeline.
 */
import { AlertRule, AlertEvent, AlertCondition, AlertTimeRange, Dataset, AggregationType } from '../types';
import { buildQueryPlan, UIQueryConfig } from './queryPlan/buildQueryPlan';
import { executeQueryPlan } from './queryPlan/executeQueryPlan';
import { getDates } from './dateHelpers';
import { comparisonWindow } from './comparisonPeriod';
import { resolveTimeRange } from './resolveTimeRange';
import { pruneRowsForQuery } from './queryPruner';

// ── TIME RANGE RESOLVER ──────────────────────────────────────────
// Maps AlertTimeRange → the timeFilter string used by buildQueryPlan

function resolveAlertTimeFilter(range: AlertTimeRange): string {
    switch (range.type) {
        case 'today': return 'today';
        case 'yesterday': return 'yesterday';
        case 'last_n_days': return `last_${range.value}_days`;
        case 'this_month': return 'this_month';
        case 'this_quarter': return 'this_quarter';
        case 'this_year': return 'this_year';
        case 'all_time': return 'all_time';
        default: return 'all_time';
    }
}

// For trend alerts: the alert's own dates, moved back. ("The last 30 days" stood in
// for "last month", which overlaps this month and reported a drop early in every one.)
const PERIOD_GRAIN = { previous_day: 'day', previous_week: 'week', previous_month: 'month', previous_quarter: 'quarter' } as const;

// ── ALERT → QUERY CONFIG ────────────────────────────────────────
// Converts an AlertRule into a UIQueryConfig that buildQueryPlan understands

function buildAlertQueryConfig(rule: AlertRule, timeFilterOverride?: string): UIQueryConfig {
    // Convert alert filters to the format QueryPlan expects
    const filters: Record<string, string[]> = {};
    if (rule.filters) {
        for (const f of rule.filters) {
            if (!filters[f.column]) filters[f.column] = [];
            filters[f.column].push(f.value);
        }
    }

    return {
        metric: rule.metric,
        aggregation: rule.aggregation,
        filters: Object.keys(filters).length > 0 ? filters : undefined,
        timeFilter: timeFilterOverride || resolveAlertTimeFilter(rule.timeRange),
        // No dimension — we want a single aggregate scalar
    };
}

// ── CONDITION EVALUATOR ─────────────────────────────────────────

function meetsThresholdCondition(
    value: number,
    condition: { operator: '>' | '<' | '>=' | '<=' | '==' | '!='; value: number }
): boolean {
    switch (condition.operator) {
        case '>': return value > condition.value;
        case '<': return value < condition.value;
        case '>=': return value >= condition.value;
        case '<=': return value <= condition.value;
        case '==': return value === condition.value;
        case '!=': return value !== condition.value;
        default: return false;
    }
}

// ── HUMAN-READABLE MESSAGE BUILDER ──────────────────────────────

function formatValue(value: number): string {
    if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
    if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
    if (Number.isInteger(value)) return value.toLocaleString();
    return value.toFixed(2);
}

function buildThresholdMessage(rule: AlertRule, currentValue: number): string {
    const cond = rule.condition as { type: 'threshold'; operator: string; value: number };
    const metricName = rule.metric.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    const aggLabel: Record<string, string> = {
        'SUM': 'Total', 'AVG': 'Average', 'COUNT': 'Count of',
        'COUNT_DISTINCT': 'Unique', 'MIN': 'Lowest', 'MAX': 'Highest'
    };
    const agg = aggLabel[rule.aggregation] || rule.aggregation;
    const opLabels: Record<string, string> = {
        '>': 'exceeded', '<': 'dropped below', '>=': 'reached or exceeded',
        '<=': 'dropped to or below', '==': 'equals', '!=': 'changed from'
    };
    const opLabel = opLabels[cond.operator] || cond.operator;
    return `${agg} ${metricName} ${opLabel} ${formatValue(cond.value)} — current value is ${formatValue(currentValue)}`;
}

function buildTrendMessage(rule: AlertRule, currentValue: number, previousValue: number, changePct: number): string {
    const metricName = rule.metric.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    const aggLabel: Record<string, string> = {
        'SUM': 'Total', 'AVG': 'Average', 'COUNT': 'Count of',
        'COUNT_DISTINCT': 'Unique', 'MIN': 'Lowest', 'MAX': 'Highest'
    };
    const agg = aggLabel[rule.aggregation] || rule.aggregation;
    const cond = rule.condition as { type: 'trend'; direction: string; comparisonPeriod: string };
    const periodLabels: Record<string, string> = {
        'previous_day': 'yesterday', 'previous_week': 'last week',
        'previous_month': 'last month', 'previous_quarter': 'last quarter'
    };
    const periodLabel = periodLabels[cond.comparisonPeriod] || cond.comparisonPeriod;
    const direction = changePct >= 0 ? 'increased' : 'decreased';
    return `${agg} ${metricName} ${direction} by ${Math.abs(changePct).toFixed(1)}% vs ${periodLabel} — ${formatValue(previousValue)} → ${formatValue(currentValue)}`;
}

/** No matching rows is 0 for a total or count ("sales today fell below £100" must fire), and no answer for an average. */
function valueOf(value: unknown, aggregation: string): number | null {
    if (value === null || value === undefined) return ['SUM', 'COUNT', 'COUNT_DISTINCT'].includes(String(aggregation).toUpperCase()) ? 0 : null;
    return Number.isFinite(Number(value)) ? Number(value) : null;
}

// ── SINGLE RULE EVALUATOR ───────────────────────────────────────

export async function evaluateAlertRule(
    rule: AlertRule,
    dataset: Dataset
): Promise<{ event: AlertEvent | null; currentValue?: number }> {
    try {
        // Skip if disabled, snoozed (and not expired), or dataset mismatch
        if (rule.status === 'disabled') return { event: null };
        if (rule.status === 'snoozed' && rule.snoozedUntil && Date.now() < rule.snoozedUntil) {
            return { event: null };
        }
        if (rule.datasetId !== dataset.id) return { event: null };

        // Resolve date context
        const dateCol = dataset.timeContext?.anchorDateColumn || '';
        const asOfDate = dataset.timeContext?.defaultAnchorDate || dataset.timeContext?.maxDate || '';
        const dates = getDates(asOfDate);

        if (!dateCol && rule.timeRange.type !== 'all_time') {
            // No date column available but time filter requested — skip gracefully
            return { event: null };
        }

        // The alert checks exactly the aggregation its owner chose.
        const effectiveAggregation = rule.aggregation;

        // Build QueryPlan
        // "Sales fell against last month" over all time means this month against last month.
        const ownPeriod = rule.condition.type === 'trend' && rule.timeRange.type === 'all_time'
            ? { previous_day: 'today', previous_week: 'this_week', previous_month: 'this_month', previous_quarter: 'this_quarter' }[rule.condition.comparisonPeriod] : undefined;
        const timeFilter = ownPeriod || resolveAlertTimeFilter(rule.timeRange);
        const config = buildAlertQueryConfig({ ...rule, aggregation: effectiveAggregation }, timeFilter);
        const plan = buildQueryPlan(config, dateCol, dates, dataset.name);

        // ── QUERY PRUNING (dimension-table dedup) ────────────────
        // If all queried columns belong to a dimension table, dedup
        // joined rows to prevent fan-out inflation (e.g., 29 → 10)
        let activeRows = dataset.rows;
        const pruneResult = pruneRowsForQuery(
            dataset.rows,
            { metric: rule.metric },
            dataset.sourceSchema
        );
        if (pruneResult.pruned) {
            activeRows = pruneResult.rows;
            console.log(`[Alerts] 🔀 QUERY PRUNING: ${pruneResult.log}`);
        }

        const result = executeQueryPlan(plan, activeRows);

        // Extract the scalar metric value
        const metricAlias = plan.metrics[0]?.alias;
        if (!metricAlias) return { event: null };
        const currentValue = valueOf(result.data[0]?.[metricAlias], effectiveAggregation);
        if (currentValue === null) return { event: null };

        // ── THRESHOLD evaluation ─────────────────────────────────
        if (rule.condition.type === 'threshold') {
            if (meetsThresholdCondition(currentValue, rule.condition)) {
                return {
                    currentValue,
                    event: {
                        id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        ruleId: rule.id,
                        ruleName: rule.name,
                        severity: rule.severity,
                        triggeredAt: Date.now(),
                        currentValue,
                        thresholdValue: rule.condition.value,
                        message: buildThresholdMessage(rule, currentValue),
                        acknowledged: false,
                    }
                };
            }
            return { currentValue, event: null };
        }

        // ── TREND evaluation ─────────────────────────────────────
        if (rule.condition.type === 'trend') {
            const now = resolveTimeRange(timeFilter, dates);
            if (!now || !dateCol) return { currentValue, event: null };
            const before = comparisonWindow({ comparison: 'same_period_last_n', start: now.start, end: now.end, grain: PERIOD_GRAIN[rule.condition.comparisonPeriod] || 'month' });
            const prevPlan = buildQueryPlan({
                ...buildAlertQueryConfig(rule, 'all_time'),
                dateFilters: [{ column: dateCol, timeGrain: 'day', values: [`${before.start}__${before.end}`] }],
            }, dateCol, dates, dataset.name);
            const previousValue = valueOf(executeQueryPlan(prevPlan, activeRows).data[0]?.[metricAlias], effectiveAggregation);
            if (!previousValue) return { currentValue, event: null };

            const changePct = ((currentValue - previousValue) / Math.abs(previousValue)) * 100;

            const triggered =
                (rule.condition.direction === 'decreases' && changePct <= -rule.condition.changePercent) ||
                (rule.condition.direction === 'increases' && changePct >= rule.condition.changePercent);

            if (triggered) {
                return {
                    currentValue,
                    event: {
                        id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        ruleId: rule.id,
                        ruleName: rule.name,
                        severity: rule.severity,
                        triggeredAt: Date.now(),
                        currentValue,
                        previousValue,
                        changePercent: changePct,
                        message: buildTrendMessage(rule, currentValue, previousValue, changePct),
                        acknowledged: false,
                    }
                };
            }
            return { currentValue, event: null };
        }

        return { currentValue, event: null };
    } catch (err) {
        console.warn(`[AlertEngine] Error evaluating rule "${rule.name}":`, err);
        return { event: null };
    }
}

// ── BATCH EVALUATOR ─────────────────────────────────────────────
// Evaluate all active rules against all loaded datasets

export async function evaluateAllAlerts(
    rules: AlertRule[],
    datasets: Dataset[]
): Promise<{ events: AlertEvent[]; updatedRules: AlertRule[] }> {
    const events: AlertEvent[] = [];
    const updatedRules = [...rules];
    const datasetMap = new Map(datasets.map(d => [d.id, d]));

    for (let i = 0; i < updatedRules.length; i++) {
        const rule = updatedRules[i];
        const dataset = datasetMap.get(rule.datasetId);
        if (!dataset) continue;

        const { event, currentValue } = await evaluateAlertRule(rule, dataset);

        // Update rule metadata
        updatedRules[i] = {
            ...rule,
            lastEvaluatedAt: Date.now(),
            lastValue: currentValue ?? rule.lastValue,
            ...(event ? { lastTriggeredAt: Date.now() } : {}),
            // Auto-unsnoose expired rules
            ...(rule.status === 'snoozed' && rule.snoozedUntil && Date.now() >= rule.snoozedUntil
                ? { status: 'active' as const, snoozedUntil: undefined }
                : {}),
        };

        if (event) {
            events.push(event);
        }
    }

    return { events, updatedRules };
}
