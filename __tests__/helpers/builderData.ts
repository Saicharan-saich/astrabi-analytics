import type { Row } from './builderOracle';

/** A small random generator with a fixed seed, so a failure can be repeated. */
export function seeded(seed: number) {
    let s = seed >>> 0;
    const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return { next, pick: <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)], int: (n: number) => Math.floor(next() * n) };
}

/**
 * Two years of shop orders with what real exports contain: closed Sundays and a
 * closed fortnight, blank categories, amounts and dates, refunds, a product
 * that stopped selling and one that is new, a 0/1 flag, and over 100 customers.
 */
export function shopRows(seed = 7, count = 2600): Row[] {
    const r = seeded(seed);
    const rows: Row[] = [];
    const start = Date.UTC(2024, 10, 20), span = (Date.UTC(2026, 10, 30) - start) / 86_400_000 + 1;
    for (let i = 0; rows.length < count; i++) {
        const t = new Date(start + r.int(span) * 86_400_000);
        const date = t.toISOString().slice(0, 10);
        if (t.getUTCDay() === 0 || (date >= '2026-08-10' && date <= '2026-08-23')) continue;
        let product = r.pick(['Coffee', 'Tea', 'Cake', 'Mug', 'Hamper', 'Salt | Pepper']);
        if (product === 'Hamper' && date >= '2026-09-01') product = 'Tea'; // stopped selling
        if (product === 'Mug' && date < '2026-09-01') product = 'Cake'; // new
        const refund = r.next() < 0.04;
        const revenue = Math.round((2 + r.next() * 90) * 100) / 100 * (refund ? -1 : 1);
        rows.push({
            order_id: `ORD-${10000 + i}`, order_date: r.next() < 0.01 ? null : date,
            region: r.next() < 0.05 ? null : r.pick(['London', 'Wales', 'Scotland', 'Midlands']), channel: r.pick(['Online', 'Wholesale', 'In store']),
            product, customer: `Customer ${100 + r.int(160)}`, is_gift: r.int(2),
            quantity: 1 + r.int(9), revenue: r.next() < 0.03 ? null : revenue, profit: Math.round(revenue * (r.next() - 0.3) * 100) / 100,
        });
    }
    return rows;
}
