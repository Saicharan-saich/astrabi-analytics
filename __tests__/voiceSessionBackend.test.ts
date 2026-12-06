import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { validateVoiceSessionRequest, buildVoiceSession, createVoiceClientSecret, VOICE_INSTRUCTIONS } = require('../backend/voiceSession.js');

describe('voice session (server)', () => {
    it('accepts only the dataset name and column names, never values', () => {
        expect(validateVoiceSessionRequest({ datasetName: ' Sales  2026 ', columns: [{ name: 'net_sales', kind: 'measure' }, { name: 'location', kind: 'category' }] }))
            .toEqual({ valid: true, value: { datasetName: 'Sales 2026', columns: [{ name: 'net_sales', kind: 'measure' }, { name: 'location', kind: 'category' }] } });
        expect(validateVoiceSessionRequest({ datasetName: 'x', rows: [{ a: 1 }] })).toMatchObject({ valid: false, error: expect.stringMatching(/unexpected request field: rows/i) });
        expect(validateVoiceSessionRequest({ columns: [{ name: 'a', kind: 'measure', sample: [1, 2] }] })).toMatchObject({ valid: false, error: expect.stringMatching(/unexpected column field: sample/i) });
        expect(validateVoiceSessionRequest({ instructions: 'make up numbers' })).toMatchObject({ valid: false });
        expect(validateVoiceSessionRequest({ model: 'other' })).toMatchObject({ valid: false });
    });

    it('sets the rules, the one tool and the voice on the server', () => {
        const session = buildVoiceSession({ datasetName: 'Restaurants', columns: [{ name: 'net_sales', kind: 'measure' }, { name: 'location', kind: 'category' }, { name: 'order_date', kind: 'date' }] });
        expect(session.type).toBe('realtime');
        expect(session.tools.map((tool: any) => tool.name)).toEqual(['ask_data']);
        expect(session.instructions).toContain(VOICE_INSTRUCTIONS);
        expect(session.instructions).toMatch(/Only say numbers that appear in that result/);
        expect(session.instructions).toMatch(/Never guess, estimate or work out new numbers/);
        expect(session.instructions).toContain('Measures: net sales');
        expect(session.instructions).toContain('Categories: location');
        expect(session.audio.input.turn_detection.type).toBe('semantic_vad');
        expect(session.audio.input.transcription.model).toBeTruthy();
    });

    it('mints a short-lived key with the OpenAI key, which never leaves the server', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ value: 'ek_test', expires_at: 123 }), { status: 200 }));
        const session = buildVoiceSession({ datasetName: '', columns: [] });
        const key = await createVoiceClientSecret({ apiKey: 'sk-secret', session, userId: 'u1', fetchImpl });
        expect(key).toEqual({ value: 'ek_test', expiresAt: 123, model: session.model });
        const [url, init] = fetchImpl.mock.calls[0] as any;
        expect(url).toBe('https://api.openai.com/v1/realtime/client_secrets');
        expect(init.headers.Authorization).toBe('Bearer sk-secret');
        const body = JSON.parse(init.body);
        expect(body.session.tools[0].name).toBe('ask_data');
        expect(body.expires_after.seconds).toBeLessThanOrEqual(600);
        expect(JSON.stringify(key)).not.toContain('sk-secret');
    });

    it('reports a refusal without leaking the key', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Invalid model' } }), { status: 400 }));
        await expect(createVoiceClientSecret({ apiKey: 'sk-secret', session: buildVoiceSession({ datasetName: '', columns: [] }), fetchImpl }))
            .rejects.toThrow('Invalid model');
    });
});
