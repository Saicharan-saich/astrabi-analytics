/**
 * Every percentage in an AI SQL answer is known as one, and nothing beside it
 * (an amount, a count) is: the chart is told per column, from the SQL, so a
 * name like "profit_margin" or a friendly label like "Profit Margin" can't
 * decide it. Browser check of the drawn values: e2e-visual/numberFormats.spec.ts.
 */
import { readFileSync, writeFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { NUMBER_SHAPES, PRESENTED_FILE, restaurant, type NumberShape } from '../e2e-visual/numberShapes';
import { buildLeanAnswer } from '../services/ai-sql/leanPipeline';
import { resolveAISQLSemanticModel } from '../services/ai-sql/semanticLayer';
import { presentLeanAnswer } from '../utils/aiSqlAnswerPresentation';
import { seriesFormatsFor } from '../utils/aiSqlAnswerPresentation';
import { isRateName } from '../utils/numberKind';

/** The chart each shape produces, exactly as the chat and pins draw it. */
function presentShape(shape: NumberShape) {
    const model = resolveAISQLSemanticModel(restaurant).model;
    const result = buildLeanAnswer({
        question: shape.question, sql: shape.sql, rows: shape.rows,
        reply: { title: shape.question, dimensions: shape.dimensions || [], measures: shape.measures, explanation: 'Worked out from the data.' },
        model, dataset: restaurant, started: 0, repairAttempts: 0, tokens: 1, aiModel: 'test', cautions: [],
    });
    const { analysis, formatting } = presentLeanAnswer(result, shape.question);
    // Stable for the fixture: no time-based ids.
    return { analysis: { ...analysis, config: { ...analysis.config, questionId: `ai_sql_${shape.id}` } }, formatting };
}

describe('percentages in answers', () => {
    it('keeps the browser check\'s charts up to date (UPDATE_PERCENT_FIXTURE=1 rewrites them)', () => {
        const presented = Object.fromEntries(NUMBER_SHAPES.map(shape => [shape.id, presentShape(shape)]));
        const text = `${JSON.stringify(presented, null, 1)}\n`;
        if (process.env.UPDATE_PERCENT_FIXTURE) writeFileSync(PRESENTED_FILE, text);
        expect(readFileSync(PRESENTED_FILE, 'utf8'), 'Run UPDATE_PERCENT_FIXTURE=1 npx vitest run __tests__/percentFormats.test.ts').toBe(text);
    });

    for (const shape of NUMBER_SHAPES) {
        it(shape.id, () => {
            const { analysis, formatting } = presentShape(shape);
            const plotted = [analysis.yKey, ...(analysis.config.secondaryMetrics || [])];
            const known = analysis.config.seriesFormats || {};
            // Nothing invented: every drawn column came from the SQL.
            for (const key of plotted) expect(Object.keys(shape.rows[0])).toContain(key);
            // The main axis is read from the column drawn on it.
            expect(analysis.config.metric).toBe(analysis.yKey);
            for (const key of plotted) {
                const primaryPercent = key === analysis.yKey && /percent/.test(String(formatting.numberFormat));
                const isPercent = Boolean(known[key]) || primaryPercent || isRateName(key);
                if (shape.percent.includes(key)) expect(isPercent, `${key} should read as a percentage`).toBe(true);
                if (shape.notPercent.includes(key)) expect(isPercent, `${key} must not read as a percentage`).toBe(false);
            }
        });
    }

    // The words: the leading value reads as a percentage exactly when it is one.
    for (const shape of NUMBER_SHAPES) {
        it(`${shape.id}: the sentences`, () => {
            const model = resolveAISQLSemanticModel(restaurant).model;
            const result: any = buildLeanAnswer({
                question: shape.question, sql: shape.sql, rows: shape.rows,
                reply: { title: shape.question, dimensions: shape.dimensions || [], measures: shape.measures }, model, dataset: restaurant, started: 0, repairAttempts: 0, tokens: 1, aiModel: 'test', cautions: [],
            });
            const words = [result.narrative?.summary, ...(result.narrative?.insights || [])].join(' ');
            const lead = shape.measures?.[0];
            if (!lead || shape.dimensions?.[0] === 'period') return;
            const top = Math.max(...shape.rows.map(row => Number(row[lead])));
            const points = Math.abs(top) <= 1 ? top * 100 : top;
            const asPercent = `${Number(points.toFixed(1)).toLocaleString('en-GB', { maximumFractionDigits: 1 })}%`;
            if (shape.percent.includes(lead)) expect(words).toContain(asPercent);
            else expect(words).not.toContain(asPercent);
            expect(words).not.toMatch(/top 3 make up 100%/);
        });
    }

    it('reads a percentage from the SQL, not the name', () => {
        const sql = 'SELECT "location", ROUND(100.0 * SUM("profit") / NULLIF(SUM("net_sales"), 0), 2) AS profit_margin, SUM("profit") * 100 AS pence, AVG("net_sales") AS average_sale FROM "data" GROUP BY 1';
        expect(seriesFormatsFor(sql, ['profit_margin', 'pence', 'average_sale'])).toEqual({ profit_margin: 'percent_points' });
    });
});
