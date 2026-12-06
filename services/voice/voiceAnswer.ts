/**
 * voiceAnswer.ts — what the voice model is told after it asks a question.
 *
 * Exactly what the screen shows, in a small shape it can speak from: the
 * headline, key points, cautions and the summarised figures of the chart (at
 * most 12, each marked as a percent or an amount). Never the rows behind it:
 * a list answer (rows the query returned) is described by its size only, and
 * the overview by its words only.
 */
import type { ChatTurn } from '../ai-sql/chatStore';
import { isRateName } from '../../utils/numberKind';
import { seriesName } from '../../utils/seriesName';

export const VOICE_MAX_FIGURES = 12;

export type VoiceToolOutput =
    | { status: 'answered'; question: string; headline: string; summary?: string; key_points?: string[]; cautions?: string[]; figures?: VoiceFigures; on_screen: string }
    | { status: 'reply'; message: string }
    | { status: 'needs_clarification'; question: string; options: string[] }
    | { status: 'no_rows'; message: string }
    | { status: 'error'; message: string }
    | { status: 'stopped' };

export interface VoiceFigures {
    /** What each row is ("Location", "Month"). */
    by: string;
    /** Each measure: its spoken name and unit. */
    measures: { name: string; unit: 'percent' | 'number' | string }[];
    rows: { label: string; values: (number | null)[] }[];
    shown: number;
    total: number;
}

const plain = (text?: string) => String(text || '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
const CURRENCY: Record<string, string> = { currency_gbp: 'GBP', currency_eur: 'EUR', currency_usd: 'USD' };

function figuresOf(turn: ChatTurn): VoiceFigures | undefined {
    const answer = turn.answer!;
    const { analysis, formatting } = answer;
    const data = Array.isArray(analysis?.data) ? analysis.data : [];
    const xKey = analysis?.xKey;
    if (!data.length || !xKey || !analysis.yKey) return undefined;
    const keys = [analysis.yKey, ...(analysis.config?.secondaryMetrics || [])].filter((key, i, all) => key && all.indexOf(key) === i);
    const known = analysis.config?.seriesFormats || {};
    const mainPercent = /percent/.test(String(formatting?.numberFormat || ''));
    const money = CURRENCY[String(formatting?.numberFormat || '')];
    const measures = keys.map(key => {
        const percent = Boolean(known[key]) || (key === analysis.yKey && mainPercent) || isRateName(key);
        const values = data.map(row => Number(row[key])).filter(Number.isFinite);
        // A fraction (0.071) is said as a percent (7.1).
        const fraction = percent && known[key] !== 'percent_points' && values.length > 0 && values.every(v => Math.abs(v) <= 1);
        return { key, percent, fraction, unit: percent ? 'percent' : (key === analysis.yKey && money ? String(money) : 'number') };
    });
    const round = (n: number) => Math.round(n * 100) / 100;
    const rows = data.slice(0, VOICE_MAX_FIGURES).map(row => ({
        label: String(row[xKey] ?? ''),
        values: measures.map(m => {
            const n = Number(row[m.key]);
            if (row[m.key] === null || row[m.key] === undefined || row[m.key] === '' || !Number.isFinite(n)) return null;
            return round(m.fraction ? n * 100 : n);
        }),
    }));
    return {
        by: seriesName(xKey),
        measures: measures.map(m => ({ name: seriesName(m.key), unit: m.unit })),
        rows,
        shown: rows.length,
        total: data.length,
    };
}

/** The tool result for one finished assistant turn. */
export function voiceToolOutput(turn: ChatTurn | undefined): VoiceToolOutput {
    if (!turn) return { status: 'error', message: 'No answer came back.' };
    if (turn.status === 'stopped') return { status: 'stopped' };
    if (turn.status === 'error' || turn.error) return { status: 'error', message: plain(turn.error?.message) || 'Something went wrong.' };
    if (turn.clarify) {
        return { status: 'needs_clarification', question: plain(turn.clarify.question), options: (turn.clarify.options || []).slice(0, 4).map(option => plain(option.label)) };
    }
    if (turn.noData) return { status: 'no_rows', message: plain(turn.noData.message) || 'No rows matched that question.' };
    const answer = turn.answer;
    if (!answer) return turn.reply ? { status: 'reply', message: plain(turn.reply.message) } : { status: 'error', message: 'No answer came back.' };

    const figures = answer.listOnly || answer.overview ? undefined : figuresOf(turn);
    return {
        status: 'answered',
        question: plain(answer.standaloneQuestion),
        headline: plain(answer.title),
        ...(answer.summary ? { summary: plain(answer.summary) } : {}),
        ...(answer.insights?.length ? { key_points: answer.insights.slice(0, 4).map(plain) } : {}),
        ...(answer.cautions?.length ? { cautions: answer.cautions.slice(0, 3).map(plain) } : {}),
        ...(figures ? { figures } : {}),
        on_screen: answer.listOnly
            ? `A list of ${answer.rowCount.toLocaleString('en-GB')} rows is on screen.`
            : figures && figures.total > figures.shown
                ? `A chart of all ${figures.total} is on screen; the top ${figures.shown} are listed here.`
                : 'A chart of this answer is on screen.',
    };
}
