/**
 * Categorical charts draw a mark per category. Thousands of customer names
 * would freeze the tab, so only the largest are drawn. Time axes are never cut:
 * leaving out the quietest days, and drawing the rest by size, is a wrong chart.
 */
const CATEGORICAL_CHART_TYPES = new Set([
    'bar', 'horizontalBar', 'stackedBar', 'groupedBar', 'pie', 'doughnut',
    'polarArea', 'lollipop', 'funnel', 'treemap', 'waterfall', 'radar',
]);
const MAX_RENDER_CATEGORIES = 100;
const TIME_KEY = /^time_(day|week|month|quarter|year)$/;
const TIME_VALUE = /^\d{4}(-(Q[1-4]|W\d{2}|\d{2}(-\d{2})?))?$/;

export function capCategoriesForRender(rows: any[], chartType: string, xKey: string, yKey: string, maxCategories?: number): { rows: any[]; truncatedFrom: number } {
    const cap = Math.min(maxCategories && maxCategories > 0 ? maxCategories : MAX_RENDER_CATEGORIES, MAX_RENDER_CATEGORIES);
    if (!CATEGORICAL_CHART_TYPES.has(chartType) || rows.length <= cap) return { rows, truncatedFrom: 0 };
    if (TIME_KEY.test(xKey) || rows.every(row => TIME_VALUE.test(String(row[xKey] ?? '')))) return { rows, truncatedFrom: 0 };
    // Count categories, not rows: with a second split each category has several rows and keeps them all.
    const size = new Map<string, number>();
    for (const row of rows) size.set(String(row[xKey]), (size.get(String(row[xKey])) || 0) + (Math.abs(Number(row[yKey])) || 0));
    if (size.size <= cap) return { rows, truncatedFrom: 0 };
    const kept = new Set([...size].sort((a, b) => b[1] - a[1]).slice(0, cap).map(([name]) => name));
    return { rows: rows.filter(row => kept.has(String(row[xKey]))), truncatedFrom: size.size };
}
