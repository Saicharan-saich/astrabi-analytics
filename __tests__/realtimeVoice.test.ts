/**
 * The live conversation, driven without a microphone: events in, captions and
 * states out, and each ask_data answered once through AI SQL.
 */
import { describe, expect, it, vi } from 'vitest';
import { VoiceConversation, type VoiceTransport } from '../services/voice/realtimeVoice';

function setup(answer = { status: 'answered', headline: 'Riverside leads', question: 'q', on_screen: 'A chart' } as any) {
    let emit: (event: any) => void = () => {};
    const sent: any[] = [];
    const transport: VoiceTransport = {
        connect: vi.fn(async (_key, onEvent) => { emit = onEvent; }),
        send: event => { sent.push(event); },
        setMuted: vi.fn(),
        close: vi.fn(),
    };
    const states: string[] = [];
    const captions: any[] = [];
    const onAsk = vi.fn(async () => answer);
    const voice = new VoiceConversation(transport, { onState: (s, d) => states.push(d ? `${s}:${d}` : s), onCaption: c => captions.push(c), onAsk });
    return { voice, transport, sent, states, captions, onAsk, emit: (event: any) => emit(event) };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('voice conversation', () => {
    it('connects, says hello, then listens', async () => {
        const t = setup();
        await t.voice.start({ clientSecret: 'ek', model: 'm' });
        expect(t.states).toEqual(['connecting', 'listening']);
        expect(t.sent[0]).toMatchObject({ type: 'response.create' });
    });

    it('shows what each side says, live and final', async () => {
        const t = setup();
        await t.voice.start({ clientSecret: 'ek', model: 'm' });
        t.emit({ type: 'input_audio_buffer.speech_started' });
        t.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: ' Which location has the best margin? ' });
        t.emit({ type: 'response.output_audio_transcript.delta', item_id: 'r1', delta: 'Riverside ' });
        t.emit({ type: 'response.output_audio_transcript.delta', item_id: 'r1', delta: 'leads.' });
        t.emit({ type: 'response.output_audio_transcript.done', item_id: 'r1', transcript: 'Riverside leads.' });
        t.emit({ type: 'output_audio_buffer.started' });
        t.emit({ type: 'output_audio_buffer.stopped' });
        expect(t.captions).toEqual([
            { who: 'you', id: 'u1', text: 'Which location has the best margin?', final: true },
            { who: 'assistant', id: 'r1', text: 'Riverside ', final: false },
            { who: 'assistant', id: 'r1', text: 'Riverside leads.', final: false },
            { who: 'assistant', id: 'r1', text: 'Riverside leads.', final: true },
        ]);
        expect(t.states.slice(2)).toEqual(['hearing', 'speaking', 'listening']);
    });

    it('answers ask_data once through AI SQL, then lets the model speak', async () => {
        const t = setup();
        await t.voice.start({ clientSecret: 'ek', model: 'm' });
        const call = { call_id: 'c1', name: 'ask_data', arguments: JSON.stringify({ question: 'Profit margin by location' }) };
        t.emit({ type: 'response.function_call_arguments.done', ...call });
        // The same call again at the end of the response: not asked twice.
        t.emit({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', ...call }] } });
        await settle(); await settle();
        expect(t.onAsk).toHaveBeenCalledTimes(1);
        expect(t.onAsk).toHaveBeenCalledWith('Profit margin by location');
        expect(t.states).toContain('thinking:Profit margin by location');
        const output = t.sent.find(event => event.type === 'conversation.item.create');
        expect(output.item).toMatchObject({ type: 'function_call_output', call_id: 'c1' });
        expect(JSON.parse(output.item.output)).toMatchObject({ status: 'answered', headline: 'Riverside leads' });
        expect(t.sent.at(-1)).toEqual({ type: 'response.create' });
    });

    it('refuses other tools and empty questions without asking AI SQL', async () => {
        const t = setup();
        await t.voice.start({ clientSecret: 'ek', model: 'm' });
        t.emit({ type: 'response.function_call_arguments.done', call_id: 'x', name: 'run_sql', arguments: '{"sql":"SELECT *"}' });
        t.emit({ type: 'response.function_call_arguments.done', call_id: 'y', name: 'ask_data', arguments: '{}' });
        await settle(); await settle();
        expect(t.onAsk).not.toHaveBeenCalled();
        const outputs = t.sent.filter(event => event.type === 'conversation.item.create').map(event => JSON.parse(event.item.output));
        expect(outputs.map(o => o.status)).toEqual(['error', 'error']);
    });

    it('stops everything when ended', async () => {
        const t = setup();
        await t.voice.start({ clientSecret: 'ek', model: 'm' });
        t.voice.end();
        expect(t.transport.close).toHaveBeenCalled();
        t.emit({ type: 'response.function_call_arguments.done', call_id: 'z', name: 'ask_data', arguments: '{"question":"x"}' });
        await settle();
        expect(t.onAsk).not.toHaveBeenCalled();
        expect(t.states.at(-1)).toBe('ended');
    });

    it('shows a problem from the voice service', async () => {
        const t = setup();
        await t.voice.start({ clientSecret: 'ek', model: 'm' });
        t.emit({ type: 'error', error: { message: 'Session expired' } });
        expect(t.states.at(-1)).toBe('error:Session expired');
    });
});
