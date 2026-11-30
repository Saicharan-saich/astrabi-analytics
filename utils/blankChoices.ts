/**
 * blankChoices.ts — the choices for one column's blank cells, each with what it
 * does to the numbers, worked out from the cleaning's measurement of that
 * column (BlankProfile). Pure: any column, any file.
 *
 * Each choice says, in plain words:
 *   what it does   ("Count a blank as 0")
 *   the result     the total and average you would get, or the rows you lose
 *   the catch      what goes wrong with it, so nobody picks it blind
 * and one choice is recommended, with the reason.
 */

import type { BlankChoice, BlankProfile } from '../types';
import { decimalsFor } from './numberKind';
import { columnWords } from './columnWords';

export interface BlankOption {
    choice: BlankChoice;
    label: string;
    /** The numbers this choice gives, e.g. "Total 12,340 · average 4.21". */
    result: string;
    /** What it means for every answer. */
    effect: string;
    recommended: boolean;
}

export interface BlankCard {
    column: string;
    /** "312 of 3,900 tickets have no CSAT score (8%)". */
    headline: string;
    /** Why blanks matter for this column. */
    why: string;
    /** Why the recommended choice is recommended. */
    because: string;
    options: BlankOption[];
    /** The choice in force now. */
    current: BlankChoice;
    share: number;
}

const label = (column: string) => column.replace(/_/g, ' ').trim();
const count = (n: number) => n.toLocaleString('en-GB');
const pct = (share: number) => (share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);

/** 4.6712 → "4.67", 1200 → "1,200", with the column's currency when known. */
export function amount(value: number, currency?: string): string {
    const d = decimalsFor(Math.round(value * 100) / 100);
    const text = Math.abs(value).toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
    const symbol = currency === 'GBP' ? '£' : currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '';
    return `${value < 0 ? '−' : ''}${symbol}${text}`;
}

/** Amounts left out when rows go: "revenue falls by £4,210". */
function lostText(profile: BlankProfile, currencyOf: (column: string) => string | undefined): string {
    const lost = (profile.onBlankRows || []).slice(0, 2);
    if (!lost.length) return '';
    return ` ${lost.map(m => `${columnWords(m.column)} drops by ${amount(Math.abs(m.amount), currencyOf(m.column))}`).join(', ')}.`;
}

/**
 * Optional amounts: a blank usually means "none" (no discount, no refund).
 * Recommended only when the column also never records a 0, so blank is how
 * "none" was written.
 */
const OPTIONAL_AMOUNT = /\b(discount|refund|rebate|fee|fees|tip|tips|bonus|commission|overtime|return|returns|adjustment|adjustments|penalty|penalties|surcharge|credit|credits|voucher|coupon|donation|extra|extras|allowance|claims?)\b/i;

export function recommendedChoice(profile: BlankProfile): { choice: BlankChoice; because: string } {
    const name = label(profile.column);
    if (profile.kind === 'number') {
        if (OPTIONAL_AMOUNT.test(name) && (profile.zeros ?? 0) === 0) {
            return { choice: 'zero', because: `${columnWords(profile.column)} never has a 0, so a blank most likely means none.` };
        }
        return { choice: 'leave', because: 'A blank most likely means "not recorded", so totals should use only real values.' };
    }
    if (profile.kind === 'category') {
        return { choice: 'leave', because: 'The rows still count, and the blanks stay easy to spot.' };
    }
    return { choice: 'leave', because: 'The rows still count in every total.' };
}

export function blankCard(profile: BlankProfile, currencyOf: (column: string) => string | undefined = () => undefined): BlankCard {
    const share = profile.rows ? profile.blanks / profile.rows : 0;
    const money = currencyOf(profile.column);
    const rec = recommendedChoice(profile);
    const headline = `${columnWords(profile.column)} is empty in ${count(profile.blanks)} of ${count(profile.rows)} rows (${pct(share)})`;
    const lost = lostText(profile, currencyOf);
    const options: BlankOption[] = [];

    if (profile.kind === 'number') {
        const n = profile.filled ?? 0;
        const sum = profile.sum ?? 0;
        const b = profile.blanks;
        const med = profile.median ?? 0;
        const result = (total: number, avg: number | null) => `Total ${amount(total, money)} · average ${avg === null ? '—' : amount(avg, money)}`;
        options.push({
            choice: 'leave', label: 'Leave blank',
            result: result(sum, n ? sum / n : null),
            effect: `Totals and averages use only the ${count(n)} rows with a value.`,
            recommended: rec.choice === 'leave',
        });
        options.push({
            choice: 'zero', label: 'Count as 0',
            result: result(sum, n + b ? sum / (n + b) : null),
            effect: n && sum ? `Right if blank means none. The average drops from ${amount(sum / n, money)} to ${amount(sum / (n + b), money)}.` : 'Right if blank means none.',
            recommended: rec.choice === 'zero',
        });
        options.push({
            choice: 'typical', label: `Fill with the typical value (${amount(med, money)})`,
            result: result(sum + b * med, n + b ? (sum + b * med) / (n + b) : null),
            effect: `Adds ${count(b)} guessed values, so the total grows by ${amount(b * med, money)}.`,
            recommended: false,
        });
        options.push({
            choice: 'remove', label: 'Remove these rows',
            result: `${count(profile.rows - b)} rows left`,
            effect: `The whole row leaves every answer.${lost}`,
            recommended: false,
        });
    } else if (profile.kind === 'category') {
        const word = profile.fillWord || 'Unknown';
        options.push({
            choice: 'leave', label: `Show as "${word}"`,
            result: `${count(profile.rows)} rows kept`,
            effect: `Charts get a "${word}" group of ${count(profile.blanks)} rows. Totals stay the same.`,
            recommended: rec.choice === 'leave',
        });
        options.push({
            choice: 'remove', label: 'Remove these rows',
            result: `${count(profile.rows - profile.blanks)} rows left`,
            effect: `The whole row leaves every answer.${lost}`,
            recommended: false,
        });
    } else if (profile.kind === 'date') {
        options.push({
            choice: 'leave', label: 'Leave blank',
            result: `${count(profile.rows)} rows kept`,
            effect: 'Still counted in totals, but missing from charts over time.',
            recommended: rec.choice === 'leave',
        });
        options.push({
            choice: 'remove', label: 'Remove these rows',
            result: `${count(profile.rows - profile.blanks)} rows left`,
            effect: `Charts over time then match the totals, but the whole row leaves every answer.${lost}`,
            recommended: false,
        });
    }

    const why = profile.kind === 'number'
        ? 'What a blank means changes the totals and averages.'
        : profile.kind === 'category'
            ? 'These rows have no group yet.'
            : 'These rows have no date.';
    return { column: profile.column, headline, why, because: rec.because, options, current: profile.choice, share };
}

/** Columns worth a decision, most blanks first. */
export function blankCards(profiles: BlankProfile[] | undefined, currencyOf?: (column: string) => string | undefined): BlankCard[] {
    return (profiles || [])
        .filter(p => p.kind !== 'other' && p.blanks > 0)
        .map(p => blankCard(p, currencyOf))
        .sort((a, b) => b.share - a.share);
}
