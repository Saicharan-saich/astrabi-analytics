/**
 * realtimeVoice.ts — a live voice conversation about the data.
 *
 *   browser ──(1) dataset name + column names──▶ our server ──▶ OpenAI: short-lived key
 *   browser ◀════(2) WebRTC: microphone audio in, spoken reply out══════▶ voice model
 *   voice model ──(3) ask_data("net sales by location")──▶ browser
 *   browser: the normal AI SQL pipeline answers it here (SQL run on this computer)
 *   browser ──(4) the answer on screen (headline, key points, summarised figures)──▶ voice model, which says it
 *
 * The voice model never receives rows. The connection is behind a small
 * transport, so tests drive the whole conversation without a microphone.
 */
import type { VoiceToolOutput } from './voiceAnswer';

export type VoiceState = 'connecting' | 'listening' | 'hearing' | 'thinking' | 'speaking' | 'ended' | 'error';

export interface VoiceCaption {
    who: 'you' | 'assistant';
    /** One spoken turn (user utterance or reply). */
    id: string;
    text: string;
    final: boolean;
}

export interface VoiceHandlers {
    onState: (state: VoiceState, detail?: string) => void;
    onCaption: (caption: VoiceCaption) => void;
    /** Answer a data question the way AI SQL does; resolves with what the screen shows. */
    onAsk: (question: string) => Promise<VoiceToolOutput>;
}

export interface VoiceKey { clientSecret: string; model: string }

/** The pipe to the voice model: events in and out, audio handled inside. */
export interface VoiceTransport {
    connect(key: VoiceKey, onEvent: (event: any) => void): Promise<void>;
    send(event: Record<string, unknown>): void;
    setMuted(muted: boolean): void;
    close(): void;
}

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5002/api';
const CALLS_URL = 'https://api.openai.com/v1/realtime/calls';
const MAX_QUESTION = 500;

export class VoiceSetupError extends Error {
    constructor(message: string, readonly code?: string) { super(message); }
}

/** A short-lived key from our server. Only names of columns go: never values. */
export async function requestVoiceKey(datasetName: string, columns: { name: string; kind: 'measure' | 'category' | 'date' | 'id' }[]): Promise<VoiceKey> {
    const token = localStorage.getItem('qi_token') || '';
    if (!token) throw new VoiceSetupError('Please sign in to talk to your data.', 'signed_out');
    const response = await fetch(`${API_BASE}/voice/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ datasetName, columns }),
    });
    const payload = await response.json().catch(() => ({} as any));
    if (!response.ok || !payload.clientSecret) {
        throw new VoiceSetupError(
            payload.code === 'voice_not_configured' ? 'Voice is not switched on yet. An admin needs to add the voice key on the server.' : (payload.error || `Voice could not start (${response.status}).`),
            payload.code,
        );
    }
    return { clientSecret: payload.clientSecret, model: payload.model };
}

/** The real connection: microphone + speaker over WebRTC, events on a data channel. */
export class WebRTCVoiceTransport implements VoiceTransport {
    private pc?: RTCPeerConnection;
    private channel?: RTCDataChannel;
    private mic?: MediaStream;
    private speaker?: HTMLAudioElement;

    async connect(key: VoiceKey, onEvent: (event: any) => void): Promise<void> {
        if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
            throw new VoiceSetupError('This browser cannot do live voice. Try a recent Chrome, Edge or Safari.', 'unsupported');
        }
        try {
            this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        } catch {
            throw new VoiceSetupError('Microphone access was blocked. Allow the microphone for this site and try again.', 'mic_blocked');
        }
        const pc = new RTCPeerConnection();
        this.pc = pc;
        const speaker = document.createElement('audio');
        speaker.autoplay = true;
        speaker.setAttribute('data-qi-voice-speaker', '');
        speaker.style.display = 'none';
        document.body.appendChild(speaker);
        this.speaker = speaker;
        pc.ontrack = event => { speaker.srcObject = event.streams[0]; };
        this.mic.getTracks().forEach(track => pc.addTrack(track, this.mic!));

        const channel = pc.createDataChannel('oai-events');
        this.channel = channel;
        channel.addEventListener('message', message => {
            try { onEvent(JSON.parse(String(message.data))); } catch { /* not an event */ }
        });
        const opened = new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new VoiceSetupError('The voice service did not answer. Please try again.')), 15_000);
            channel.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
        });

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const response = await fetch(CALLS_URL, {
            method: 'POST',
            body: offer.sdp,
            headers: { Authorization: `Bearer ${key.clientSecret}`, 'Content-Type': 'application/sdp' },
        });
        if (!response.ok) throw new VoiceSetupError(`The voice service refused the call (${response.status}). Please try again.`);
        await pc.setRemoteDescription({ type: 'answer', sdp: await response.text() });
        await opened;
    }

    send(event: Record<string, unknown>): void {
        if (this.channel?.readyState === 'open') this.channel.send(JSON.stringify(event));
    }

    setMuted(muted: boolean): void {
        this.mic?.getAudioTracks().forEach(track => { track.enabled = !muted; });
    }

    close(): void {
        try { this.channel?.close(); } catch { /* already closed */ }
        this.mic?.getTracks().forEach(track => track.stop());
        try { this.pc?.close(); } catch { /* already closed */ }
        if (this.speaker) { this.speaker.srcObject = null; this.speaker.remove(); }
        this.pc = undefined; this.channel = undefined; this.mic = undefined; this.speaker = undefined;
    }
}

/** Tests put a stand-in here to drive the conversation without audio. */
export function defaultVoiceTransport(): VoiceTransport {
    const fake = (window as any).__qiVoiceTransport as (() => VoiceTransport) | undefined;
    return typeof fake === 'function' ? fake() : new WebRTCVoiceTransport();
}

/**
 * One conversation: reads the model's events, shows captions and states, and
 * answers its ask_data calls one at a time through AI SQL.
 */
export class VoiceConversation {
    private calls = new Set<string>();
    private queue: Promise<void> = Promise.resolve();
    private captions = new Map<string, string>();
    private speaking = false;
    private asking = 0;
    private ended = false;

    constructor(private transport: VoiceTransport, private handlers: VoiceHandlers) {}

    async start(key: VoiceKey): Promise<void> {
        this.handlers.onState('connecting');
        await this.transport.connect(key, event => this.handle(event));
        if (this.ended) return;
        this.handlers.onState('listening');
        // A short hello, so people know it's live.
        this.transport.send({ type: 'response.create', response: { instructions: 'Greet the person in one short sentence and ask what they would like to know about their data.' } });
    }

    setMuted(muted: boolean) { this.transport.setMuted(muted); }

    end() {
        if (this.ended) return;
        this.ended = true;
        this.transport.close();
        this.handlers.onState('ended');
    }

    /** Server events → what the person sees; tool calls → AI SQL. */
    handle(event: any): void {
        if (this.ended || !event || typeof event.type !== 'string') return;
        switch (event.type) {
            case 'input_audio_buffer.speech_started':
                this.handlers.onState('hearing');
                break;
            case 'input_audio_buffer.speech_stopped':
                if (!this.asking) this.handlers.onState('thinking');
                break;
            case 'conversation.item.input_audio_transcription.delta': {
                const id = String(event.item_id || 'you');
                const text = (this.captions.get(id) || '') + String(event.delta || '');
                this.captions.set(id, text);
                this.handlers.onCaption({ who: 'you', id, text, final: false });
                break;
            }
            case 'conversation.item.input_audio_transcription.completed': {
                const id = String(event.item_id || 'you');
                this.captions.delete(id);
                const text = String(event.transcript || '').trim();
                if (text) this.handlers.onCaption({ who: 'you', id, text, final: true });
                break;
            }
            case 'response.output_audio_transcript.delta': {
                const id = String(event.item_id || event.response_id || 'assistant');
                const text = (this.captions.get(id) || '') + String(event.delta || '');
                this.captions.set(id, text);
                this.handlers.onCaption({ who: 'assistant', id, text, final: false });
                break;
            }
            case 'response.output_audio_transcript.done': {
                const id = String(event.item_id || event.response_id || 'assistant');
                const text = String(event.transcript ?? this.captions.get(id) ?? '').trim();
                this.captions.delete(id);
                if (text) this.handlers.onCaption({ who: 'assistant', id, text, final: true });
                break;
            }
            case 'output_audio_buffer.started':
                this.speaking = true;
                this.handlers.onState('speaking');
                break;
            case 'output_audio_buffer.stopped':
            case 'output_audio_buffer.cleared':
                this.speaking = false;
                if (!this.asking) this.handlers.onState('listening');
                break;
            case 'response.function_call_arguments.done':
                this.call(event.call_id, event.name, event.arguments);
                break;
            case 'response.done':
                for (const item of event.response?.output || []) {
                    if (item?.type === 'function_call') this.call(item.call_id, item.name, item.arguments);
                }
                if (event.response?.status === 'failed') {
                    this.handlers.onState('error', event.response?.status_details?.error?.message || 'The voice reply failed. Try asking again.');
                } else if (!this.speaking && !this.asking) {
                    this.handlers.onState('listening');
                }
                break;
            case 'error':
                this.handlers.onState('error', String(event.error?.message || 'The voice service reported a problem.'));
                break;
            default:
                break;
        }
    }

    /** Each tool call once, one at a time, answered by AI SQL. */
    private call(callId: unknown, name: unknown, args: unknown) {
        const id = String(callId || '');
        if (!id || this.calls.has(id)) return;
        this.calls.add(id);
        this.asking += 1;
        this.queue = this.queue.then(async () => {
            let output: VoiceToolOutput;
            let question = '';
            try {
                const parsed = typeof args === 'string' ? JSON.parse(args || '{}') : (args || {});
                question = String(parsed?.question || '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION);
            } catch { /* handled below */ }
            if (name !== 'ask_data') output = { status: 'error', message: 'That tool does not exist. Use ask_data.' };
            else if (!question) output = { status: 'error', message: 'No question was given. Ask the person what they would like to know.' };
            else {
                this.handlers.onState('thinking', question);
                try { output = await this.handlers.onAsk(question); } catch (error: any) { output = { status: 'error', message: String(error?.message || 'The question could not be answered.') }; }
            }
            this.asking -= 1;
            if (this.ended) return;
            this.transport.send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: id, output: JSON.stringify(output) } });
            this.transport.send({ type: 'response.create' });
        });
    }
}
