import type { AnalysisResult, DashboardItem, Dataset } from '../types';
import { sanitizeDashboard, dashboardRecipeKey } from '../shared/dashboardPrivacy.mjs';
import { validateReadOnlySQL } from './ai-sql/sqlSafety';
import { calculatedResult, cardCalculation } from '../utils/calculatedCard';

/** A saved Question Builder question: a number to work out, with no SQL or registry ID of its own. */
export const isBuilderQuestion = (config: any): boolean => Boolean(config?.metric && !config.aiSql && (!config.questionId || config.questionId === 'custom_builder'));

/** Keep complete local answers when the cloud recipe is unchanged. */
export function restoreDashboardItems(cloudItems: DashboardItem[], localItems: DashboardItem[]): DashboardItem[] {
    const safeItems = sanitizeDashboard({ items: cloudItems }).items as DashboardItem[];
    return safeItems.map(item => {
        const local = localItems.find(candidate => candidate.id === item.id
            && candidate.result.needsLocalData !== true
            && dashboardRecipeKey(candidate) === dashboardRecipeKey(item));
        if (!local) return item;
        const cached = local.result;
        return {
            ...item,
            result: {
                ...item.result, data: cached.data, kpi: cached.kpi, growth: cached.growth,
                insight: cached.insight, validation: cached.validation, confidence: cached.confidence,
                warnings: cached.warnings, explainability: cached.explainability, needsLocalData: false,
                comparisonTotals: cached.comparisonTotals, overall: cached.overall,
            },
        };
    });
}

/** Execute a saved card locally; never ask the LLM to recreate its query. */
export async function rebuildDashboardItem(item: DashboardItem, dataset: Dataset, sourceRows: Record<string, any>[] = dataset.rows): Promise<DashboardItem> {
    const previous = item.result;
    let fresh: AnalysisResult;
    let note = item.note;
    if (previous.autoAnalysis) {
        // Auto-analysis cards recompute locally from their column choices, so
        // refreshes and dashboard filters use exactly the same logic.
        const { recomputeAutoCard } = await import('./autoAnalysis');
        const finding = recomputeAutoCard(previous.autoAnalysis, sourceRows);
        if (!finding) throw new Error('Not enough data left to compute this insight. Try widening the filters.');
        fresh = { ...previous, data: finding.card.data, xKey: finding.card.xKey, yKey: finding.card.yKey, insight: finding.title };
        note = finding.title;
    } else if (previous.aiSqlRefresh || previous.queryConfig?.aiSql) {
        const sql = previous.aiSqlRefresh?.sql || previous.queryConfig.aiSql;
        const safe = validateReadOnlySQL(sql);
        if (!safe.ok) throw new Error(safe.reason);
        const { refreshPinnedAISQLResult } = await import('./ai-sql/pinnedResult');
        fresh = await refreshPinnedAISQLResult(dataset, previous, sourceRows);
    } else if (!previous.queryConfig && previous.sql) {
        // Auto-built dashboards already store executable SQL and chart-shaped
        // column names. Their insight IDs are not Question Builder registry IDs.
        const safe = validateReadOnlySQL(previous.sql);
        if (!safe.ok) throw new Error(safe.reason);
        const { executeSQLViaDuckDB } = await import('./duckdbEngine');
        const { sanitizeRows } = await import('./autoInsightsEngine');
        const execution = await executeSQLViaDuckDB(
            sanitizeRows(sourceRows), safe.sql, dataset.timeContext, dataset.relatedTables, dataset.rows,
        );
        if (execution.error) throw new Error(execution.error);
        fresh = {
            ...previous, data: execution.data, insight: '',
            kpi: previous.vis === 'kpiCard' || previous.vis === 'kpi'
                ? execution.data[0]?.[previous.yKey] : undefined,
        };
    } else {
        const saved = previous.queryConfig || previous.config;
        // Charts pinned from Question Builder were saved without the ID that says so.
        const config = isBuilderQuestion(saved) ? { timeGrain: 'Raw Date', analysisType: 'Standard', ...saved, questionId: 'custom_builder' } as typeof saved : saved;
        if (!config?.questionId) throw new Error('This visual needs its original analysis to be pinned again.');
        const { runAnalysis } = await import('./analysisEngine');
        // Dashboard filters hand over a subset of rows: the question runs on exactly those.
        const scoped = sourceRows === dataset.rows ? dataset : { ...dataset, rows: sourceRows, totalRows: sourceRows.length };
        fresh = await runAnalysis(scoped, {
            // An "as of" date the user set stays; otherwise the card follows the newest data.
            ...config, asOfDate: (config.asOfDateFixed && config.asOfDate) || dataset.timeContext?.defaultAnchorDate || dataset.timeContext?.maxDate || '',
        });
        if (fresh.error) throw new Error(fresh.error);
        const calculation = cardCalculation(previous.yKey);
        if (calculation) fresh = calculatedResult(fresh, calculation, previous.formatting);
        fresh = { ...fresh, vis: previous.vis || fresh.vis, formatting: previous.formatting, visualizationMode: previous.visualizationMode, queryConfig: config };
    }
    return {
        ...item, ...(note !== undefined ? { note } : {}), result: { ...fresh, needsLocalData: false },
        datasetId: dataset.id, datasetName: dataset.name, datasetVersion: dataset.version, pinnedAt: Date.now(),
    };
}
