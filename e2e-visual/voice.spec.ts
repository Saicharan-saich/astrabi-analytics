/**
 * Live voice in AI SQL, end to end, with a stand-in for the voice connection
 * (no microphone in CI). The stand-in plays the voice model: it "hears" a
 * question, calls ask_data, and gets back what QuickInsight puts on screen.
 */
import { expect, test, type Page } from '@playwright/test';
import { boot, shoot } from './boot';

async function fakeVoice(page: Page) {
    await page.addInitScript(() => {
        const w = window as any;
        w.__qiVoiceSent = [];
        w.__qiVoiceTransport = () => ({
            connect: async (key: unknown, onEvent: (event: unknown) => void) => { w.__qiVoiceKey = key; w.__qiVoiceEmit = onEvent; },
            send: (event: unknown) => { w.__qiVoiceSent.push(event); },
            setMuted: (muted: boolean) => { w.__qiVoiceMuted = muted; },
            close: () => { w.__qiVoiceClosed = true; },
        });
    });
}
const emit = (page: Page, event: Record<string, unknown>) => page.evaluate(e => (window as any).__qiVoiceEmit(e), event);
/** What the stand-in voice model was told for a call. */
async function toolOutput(page: Page, callId: string) {
    await expect.poll(() => page.evaluate(id => (window as any).__qiVoiceSent.some((e: any) => e.item?.call_id === id), callId), { timeout: 70_000 }).toBe(true);
    return page.evaluate(id => JSON.parse((window as any).__qiVoiceSent.find((e: any) => e.item?.call_id === id).item.output), callId);
}
const sessionAsks: string[] = [];
const api = (pathname: string, _method: string, body: string | null) => {
    if (pathname.endsWith('/voice/session')) { sessionAsks.push(body || ''); return { success: true, clientSecret: 'ek_test', model: 'test-voice' }; }
    return undefined;
};

for (const theme of ['light', 'dark'] as const) {
    test(`voice: talk to your data ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 1000 });
        await fakeVoice(page);
        await boot(page, theme, 'AI_SQL', { api });
        await page.getByLabel('Ask a question about your data').waitFor({ timeout: 20_000 });
        await page.locator('.qi-chat-composer-wrap').screenshot({ path: `visual-preview/36-voice-talk-button-${theme}.png` });

        await page.getByRole('button', { name: 'Talk', exact: true }).click();
        const voice = page.getByRole('region', { name: 'Voice conversation' });
        await expect(voice.getByRole('status')).toContainText('Listening');
        // Only names of columns went to the server: no values.
        const asked = JSON.parse(sessionAsks.at(-1) || '{}');
        expect(Object.keys(asked).sort()).toEqual(['columns', 'datasetName']);
        for (const column of asked.columns) expect(Object.keys(column).sort()).toEqual(['kind', 'name']);
        // It said hello first.
        expect(await page.evaluate(() => (window as any).__qiVoiceSent[0]?.type)).toBe('response.create');
        await shoot(page, `37-voice-listening-${theme}`);

        // The person asks; the voice model hands the question to QuickInsight.
        await emit(page, { type: 'input_audio_buffer.speech_started' });
        await expect(voice.getByRole('status')).toContainText('Hearing you');
        await emit(page, { type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'Can you give me a summary of my data?' });
        await expect(voice).toContainText('Can you give me a summary of my data?');
        await emit(page, { type: 'response.function_call_arguments.done', call_id: 'c1', name: 'ask_data', arguments: JSON.stringify({ question: 'Summarise my data' }) });

        // The answer appears in the chat like a typed one, marked as asked out loud.
        await expect(page.locator('.qi-chat-row.is-user').last()).toContainText('Summarise my data');
        await expect(page.locator('.qi-chat-row.is-user').last().getByLabel('Asked out loud')).toBeVisible();
        await expect(page.locator('.qi-chat-row').last()).toContainText('Overview of', { timeout: 30_000 });

        // What the voice model is told: the words on screen, no rows behind them.
        const told = await toolOutput(page, 'c1');
        expect(told.status).toBe('answered');
        expect(told.headline).toMatch(/Overview of/);
        expect(told.figures).toBeUndefined();
        expect(await page.evaluate(() => (window as any).__qiVoiceSent.at(-1))).toEqual({ type: 'response.create' });

        // It speaks; the reply is captioned.
        await emit(page, { type: 'output_audio_buffer.started' });
        await emit(page, { type: 'response.output_audio_transcript.delta', item_id: 'r1', delta: `Here's the big picture: ${String(told.headline).slice(0, 60)}` });
        await expect(voice.getByRole('status')).toContainText('Speaking');
        await expect(voice).toContainText("Here's the big picture");
        await shoot(page, `38-voice-answer-${theme}`);
        await emit(page, { type: 'output_audio_buffer.stopped' });
        await expect(voice.getByRole('status')).toContainText('Listening');

        // Mute, then end: back to typing, connection closed.
        await voice.getByRole('button', { name: 'Mute' }).click();
        expect(await page.evaluate(() => (window as any).__qiVoiceMuted)).toBe(true);
        await expect(voice.getByRole('button', { name: 'Unmute' })).toHaveAttribute('aria-pressed', 'true');
        await voice.getByRole('button', { name: 'End' }).click();
        await expect(page.getByLabel('Ask a question about your data')).toBeVisible();
        expect(await page.evaluate(() => (window as any).__qiVoiceClosed)).toBe(true);
    });
}

test('voice: a data question is answered by AI SQL and spoken from the figures on screen', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await fakeVoice(page);
    await boot(page, 'light', 'AI_SQL', { api });
    // (after boot, so it wins over the default stand-ins) A stand-in for the SQL AI; the query runs for real on the local data.
    await page.route('**/api/llm/chat', route => route.fulfill({
        status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ action: 'answer', title: 'Top products by revenue', question: 'Top 10 products by total revenue', sql: 'SELECT "product", ROUND(SUM("revenue"), 2) AS total_revenue FROM "data" GROUP BY 1 ORDER BY 2 DESC LIMIT 10', dimensions: ['product'], measures: ['total_revenue'], explanation: 'Added up revenue for each product.' }) } }], usage: { total_tokens: 900 } }),
    }));
    await page.getByLabel('Ask a question about your data').waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Talk', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Voice conversation' }).getByRole('status')).toContainText('Listening');
    await emit(page, { type: 'response.function_call_arguments.done', call_id: 'c2', name: 'ask_data', arguments: JSON.stringify({ question: 'What are my best selling products by revenue?' }) });

    const told = await toolOutput(page, 'c2');
    expect(told.status, JSON.stringify(told)).toBe('answered');
    expect(told.figures.by).toBe('Product');
    expect(told.figures.measures[0].name).toBe('Total Revenue');
    expect(told.figures.rows.length).toBeGreaterThan(0);
    expect(told.figures.rows.length).toBeLessThanOrEqual(12);
    // The figures are the chart's: each row a product with its total.
    for (const row of told.figures.rows) { expect(typeof row.label).toBe('string'); expect(typeof row.values[0]).toBe('number'); }
    await expect(page.locator('.qi-chat-row').last()).toContainText(/Top products by revenue|leads/i);
});

test('voice: says plainly when it is not switched on', async ({ page }) => {
    await fakeVoice(page);
    await boot(page, 'light', 'AI_SQL', { api });
    await page.route('**/voice/session', route => route.fulfill({
        status: 503, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ success: false, code: 'voice_not_configured', error: 'Voice is not set up yet.' }),
    }));
    await page.getByLabel('Ask a question about your data').waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Talk', exact: true }).click();
    const voice = page.getByRole('region', { name: 'Voice conversation' });
    await expect(voice.getByRole('status')).toContainText('Voice is not switched on yet');
    await voice.getByRole('button', { name: 'Back to typing' }).click();
    await expect(page.getByLabel('Ask a question about your data')).toBeVisible();
});
