/**
 * What the voice model hears back: the answer on screen, never the rows.
 */
import { describe, expect, it } from 'vitest';
import type { ChatTurn } from '../services/ai-sql/chatStore';
import { VOICE_MAX_FIGURES, voiceToolOutput } from '../services/voice/voiceAnswer';

const turn = (answer: Partial<NonNullable<ChatTurn['answer']>>, extra: Partial<ChatTurn> = {}): ChatTurn => ({
    id: 'a', role: 'assistant', createdAt: 0, status: 'done',
    answer: {
        title: 'Riverside leads on margin', standaloneQuestion: 'Profit margin by location', sql: 'SELECT …', rowCount: 3, tokens: 1,
        analysis: {
            data: [
                { location: 'Riverside', profit_margin_pct: 68.91, total_profit: 19647.99 },
                { location: 'City Centre', profit_margin_pct: 68.68, total_profit: 26500.25 },
                { location: 'Harbour', profit_margin_pct: 68.66, total_profit: 18900.5 },
            ],
            xKey: 'location', yKey: 'total_profit',
            config: { metric: 'total_profit', aggregation: 'SUM', secondaryMetrics: ['profit_margin_pct'], seriesFormats: { profit_margin_pct: 'percent_points' } },
        } as any,
        formatting: { numberFormat: 'currency_gbp' } as any,
        ...answer,
    },
    ...extra,
});

describe('voice: what the model is told', () => {
    it('gives the headline, key points and the summarised figures with their units', () => {
        const out = voiceToolOutput(turn({ summary: 'Riverside comes first with **68.9%**.', insights: ['City Centre is close behind.'] }));
        expect(out).toMatchObject({ status: 'answered', headline: 'Riverside leads on margin', summary: 'Riverside comes first with 68.9%.', key_points: ['City Centre is close behind.'] });
        if (out.status !== 'answered') throw new Error('not answered');
        expect(out.figures?.by).toBe('Location');
        expect(out.figures?.measures).toEqual([{ name: 'Total Profit', unit: 'GBP' }, { name: 'Profit Margin', unit: 'percent' }]);
        expect(out.figures?.rows[0]).toEqual({ label: 'Riverside', values: [19647.99, 68.91] });
    });

    it('says a fraction rate as a percent', () => {
        const out = voiceToolOutput(turn({
            analysis: { data: [{ location: 'A', discount_rate: 0.0712 }, { location: 'B', discount_rate: 0.059 }], xKey: 'location', yKey: 'discount_rate', config: { metric: 'discount_rate' } } as any,
            formatting: { numberFormat: 'percent' } as any,
        }));
        if (out.status !== 'answered') throw new Error('not answered');
        expect(out.figures?.measures[0].unit).toBe('percent');
        expect(out.figures?.rows.map(row => row.values[0])).toEqual([7.12, 5.9]);
    });

    it('never sends the rows of a list answer, only how many there are', () => {
        const rows = Array.from({ length: 40 }, (_, i) => ({ customer: `PRIVATE_NAME_${i}`, email: `p${i}@x.com` }));
        const out = voiceToolOutput(turn({ listOnly: true, rowCount: 40, analysis: { data: rows, xKey: 'customer', yKey: '', config: {} } as any }));
        expect(JSON.stringify(out)).not.toContain('PRIVATE_NAME');
        expect(out).toMatchObject({ status: 'answered', on_screen: 'A list of 40 rows is on screen.' });
    });

    it('sends at most 12 figures and says how many are on screen', () => {
        const data = Array.from({ length: 30 }, (_, i) => ({ product: `P${i}`, total_revenue: 1000 - i }));
        const out = voiceToolOutput(turn({ analysis: { data, xKey: 'product', yKey: 'total_revenue', config: { metric: 'total_revenue' } } as any }));
        if (out.status !== 'answered') throw new Error('not answered');
        expect(out.figures?.rows).toHaveLength(VOICE_MAX_FIGURES);
        expect(out.figures?.total).toBe(30);
        expect(out.on_screen).toMatch(/all 30.*top 12/);
    });

    it('passes on clarifications, empty results and errors in words', () => {
        expect(voiceToolOutput({ id: 'c', role: 'assistant', createdAt: 0, status: 'done', clarify: { question: 'What does best mean?', options: [{ label: 'Revenue', question: 'q' }], original: 'best products' } }))
            .toEqual({ status: 'needs_clarification', question: 'What does best mean?', options: ['Revenue'] });
        expect(voiceToolOutput({ id: 'n', role: 'assistant', createdAt: 0, status: 'done', noData: { message: 'No rows matched.' } })).toEqual({ status: 'no_rows', message: 'No rows matched.' });
        expect(voiceToolOutput({ id: 'e', role: 'assistant', createdAt: 0, status: 'error', error: { title: 'x', message: 'AI limit reached' } })).toEqual({ status: 'error', message: 'AI limit reached' });
        expect(voiceToolOutput(undefined)).toMatchObject({ status: 'error' });
    });
});
