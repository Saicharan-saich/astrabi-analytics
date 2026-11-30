/**
 * columnWords.ts — column names as people say them.
 *
 *   "gross_sales"  → "Gross sales"
 *   "CustomerID"   → "CustomerID" (left alone: already a word someone typed)
 *
 * And, for sentences written by the cleaning, every quoted column name in the
 * sentence swapped for its words: "1 unusual value in 'gross_sales'" →
 * "1 unusual value in Gross sales". Only names of real columns are touched.
 */

export function columnWords(column: string): string {
    const words = String(column ?? '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!words) return String(column ?? '');
    return words[0].toUpperCase() + words.slice(1);
}

export function withColumnWords(text: string, columns: Iterable<string>): string {
    const known = new Set<string>();
    for (const c of columns) if (c) { known.add(c); known.add(c.replace(/_/g, ' ')); }
    if (!known.size) return text;
    return text.replace(/'([^']{1,80})'/g, (whole, inner: string) => (known.has(inner) ? columnWords(inner) : whole));
}
