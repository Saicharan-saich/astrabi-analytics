/**
 * Percentages, as drawn. Each answer shape (e2e-visual/numberShapes.ts) is put
 * on a dashboard; every chart describes its values in words, with the same
 * formatter as its tooltips, labels and axes. Each percentage must read "68.9%"
 * and nothing else may carry a "%" (the 30 Nov report: profit "19647.99%").
 */
import { readFileSync } from 'fs';
import { expect, test } from '@playwright/test';
import { boot, shoot } from './boot';
import { NUMBER_SHAPES, PRESENTED_FILE, drawnName } from './numberShapes';

// Presented by the real answer pipeline in __tests__/percentFormats.test.ts.
const PRESENTED: Record<string, { analysis: any; formatting: any }> = JSON.parse(readFileSync(PRESENTED_FILE, 'utf8'));

// An answer pinned or saved before the fix: the lead measure (the margin) named as the
// main metric while the bars show profit, and nothing said about which column is a %.
const reported = NUMBER_SHAPES.find(shape => shape.id === 'margin-pct-beside-profit')!;
const SHAPES = [...NUMBER_SHAPES, { ...reported, id: 'saved-before-the-fix' }];
{
    const fresh = PRESENTED[reported.id];
    const { seriesFormats: _dropped, ...config } = fresh.analysis.config;
    PRESENTED['saved-before-the-fix'] = { formatting: fresh.formatting, analysis: { ...fresh.analysis, config: { ...config, metric: reported.measures![0] } } };
}
const presentShape = (shape: { id: string }) => PRESENTED[shape.id];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Total Profit: Riverside 19,647.99; City Centre 26,500.25." → ['19,647.99', '26,500.25'] */
function valuesOf(description: string, label: string): string[] | null {
    const match = new RegExp(`(?:^|\\. )${escape(label)}: (.*?)\\.(?= [A-Z][^;]*?: | Left axis| Right axis|$)`).exec(description);
    if (!match) return null;
    return match[1].split('; ').map(item => item.slice(item.lastIndexOf(' ') + 1));
}

/** The first series' values, whatever it is called. */
function firstValues(description: string): string[] {
    const first = description.split(/\.(?= [A-Z][^;]*?: | Left axis| Right axis|$)/)[0];
    return first.slice(first.indexOf(': ') + 2).split('; ').map(item => item.slice(item.lastIndexOf(' ') + 1));
}

function dashboard() {
    const items = SHAPES.map(shape => {
        const { analysis, formatting } = presentShape(shape);
        // No SQL: the card shows these rows as they are (nothing re-runs in the browser).
        return { id: `pct-${shape.id}`, title: shape.id, width: 'half', datasetId: 'visual-sales', datasetName: 'Restaurant', result: { ...analysis, sql: '', aiSqlRefresh: undefined, formatting } };
    });
    return {
        id: 'percent-check', name: 'Percent check', createdAt: 1767398400000, items, filters: [],
        layout: items.map((item, index) => ({ i: item.id, x: (index % 2) * 6, y: Math.floor(index / 2) * 6, w: 6, h: 6 })),
    };
}

for (const theme of ['light', 'dark'] as const) {
    test(`percentages read right on every chart ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 1000 });
        await boot(page, theme, 'DASHBOARD', { dashboards: [dashboard()], activeDashboardId: 'percent-check' });
        const problems: string[] = [];
        for (const shape of SHAPES) {
            const { analysis } = presentShape(shape);
            const card = page.locator('.react-grid-item').filter({ hasText: shape.id }).first();
            await card.scrollIntoViewIfNeeded();
            const chart = card.locator('[role="img"]').first();
            await chart.waitFor({ timeout: 15000 });
            const description = (await chart.getAttribute('aria-label')) || '';
            const plotted = [analysis.yKey, ...(analysis.config.secondaryMetrics || [])];
            for (const key of plotted) {
                // The main series comes first (on a dashboard it is named after the question).
                const values = key === analysis.yKey ? firstValues(description) : valuesOf(description, drawnName(key));
                if (!values) { problems.push(`${shape.id}: "${drawnName(key)}" not found in "${description}"`); continue; }
                if (shape.percent.includes(key) && values.some(v => !v.endsWith('%'))) problems.push(`${shape.id}: ${key} should be a percentage: ${values.join(', ')}`);
                if (shape.notPercent.includes(key) && values.some(v => v.includes('%'))) problems.push(`${shape.id}: ${key} must not be a percentage: ${values.join(', ')}`);
            }
            // Axes: a "%" only on an axis that holds percentages.
            const left = /Left axis up to about (\S+)\./.exec(description)?.[1];
            const right = /Right axis up to about (\S+)\./.exec(description)?.[1];
            const leftPercent = shape.percent.includes(analysis.yKey);
            if (left && left.includes('%') !== leftPercent) problems.push(`${shape.id}: left axis reads "${left}"`);
            const rightKey = analysis.config.secondaryMetrics?.[0];
            if (right && rightKey && analysis.config.axisMode === 'dual' && right.includes('%') !== shape.percent.includes(rightKey)) problems.push(`${shape.id}: right axis reads "${right}"`);
        }
        await shoot(page, `96-percent-check-${theme}`);
        expect(problems, problems.join('\n')).toEqual([]);
    });
}
