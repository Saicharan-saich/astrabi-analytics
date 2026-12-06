/**
 * VoiceChat — talk to your data, live.
 *
 * Shown in place of the AI SQL composer while a voice conversation is on.
 * The person talks; the voice model asks QuickInsight (ask_data), the answer
 * appears in the chat as usual, and the model says it in a natural way.
 * It never sees rows: only the question and the answer the screen shows.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, RotateCcw } from 'lucide-react';
import { ColumnType, type Dataset } from '../types';
import type { VoiceToolOutput } from '../services/voice/voiceAnswer';
import { VoiceConversation, defaultVoiceTransport, requestVoiceKey, type VoiceState } from '../services/voice/realtimeVoice';

/** A conversation ends on its own after this long, or after this long without speech. */
export const VOICE_MAX_MS = 15 * 60_000;
export const VOICE_QUIET_MS = 3 * 60_000;

interface VoiceChatProps {
    dataset: Dataset;
    onAsk: (question: string) => Promise<VoiceToolOutput>;
    onClose: () => void;
}

const KIND: Partial<Record<ColumnType, 'measure' | 'category' | 'date' | 'id'>> = {
    [ColumnType.METRIC]: 'measure', [ColumnType.DIMENSION]: 'category', [ColumnType.DATE]: 'date', [ColumnType.ID]: 'id', [ColumnType.BOOLEAN]: 'category',
};

function stateLabel(state: VoiceState, detail?: string): string {
    switch (state) {
        case 'connecting': return 'Connecting…';
        case 'listening': return 'Listening. Ask anything about your data.';
        case 'hearing': return 'Hearing you…';
        case 'thinking': return detail ? `Looking into: “${detail}”` : 'Thinking…';
        case 'speaking': return 'Speaking…';
        case 'ended': return 'Voice ended';
        default: return detail || 'Something went wrong.';
    }
}

export const VoiceChat: React.FC<VoiceChatProps> = ({ dataset, onAsk, onClose }) => {
    const [state, setState] = useState<VoiceState>('connecting');
    const [detail, setDetail] = useState<string | undefined>();
    const [you, setYou] = useState('');
    const [reply, setReply] = useState('');
    const [muted, setMuted] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [endNote, setEndNote] = useState<string | null>(null);
    const conversation = useRef<VoiceConversation | null>(null);
    const askRef = useRef(onAsk);
    askRef.current = onAsk;
    // The same data can be re-saved while talking: only another dataset restarts the call.
    const datasetRef = useRef(dataset);
    datasetRef.current = dataset;
    const lastHeard = useRef(Date.now());

    useEffect(() => {
        let cancelled = false;
        setState('connecting'); setDetail(undefined); setYou(''); setReply(''); setMuted(false); setEndNote(null);
        lastHeard.current = Date.now();
        const voice = new VoiceConversation(defaultVoiceTransport(), {
            onState: (next, info) => {
                if (cancelled) return;
                if (next === 'hearing') lastHeard.current = Date.now();
                setState(next);
                setDetail(info);
            },
            onCaption: caption => {
                if (cancelled) return;
                if (caption.who === 'you') { setYou(caption.text); lastHeard.current = Date.now(); } else setReply(caption.text);
            },
            onAsk: question => askRef.current(question),
        });
        conversation.current = voice;
        const current = datasetRef.current;
        const columns = current.columns
            .filter(column => KIND[column.type])
            .map(column => ({ name: column.name, kind: KIND[column.type]! }));
        requestVoiceKey(current.name, columns)
            .then(key => (cancelled ? undefined : voice.start(key)))
            .catch((error: any) => {
                if (cancelled) return;
                voice.end();
                setState('error');
                setDetail(String(error?.message || 'Voice could not start.'));
            });

        const started = Date.now();
        const timer = window.setInterval(() => {
            if (Date.now() - started > VOICE_MAX_MS) { setEndNote('Ended after 15 minutes. Start again any time.'); voice.end(); }
            else if (Date.now() - lastHeard.current > VOICE_QUIET_MS) { setEndNote('Ended after a few quiet minutes.'); voice.end(); }
        }, 5_000);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
            voice.end();
        };
    }, [dataset.id, attempt]);

    const toggleMute = () => {
        const next = !muted;
        setMuted(next);
        conversation.current?.setMuted(next);
    };
    const live = state !== 'error' && state !== 'ended';

    return (
        <section className={`qi-voice is-${state}`} aria-label="Voice conversation">
            <div className="qi-voice-orb" aria-hidden><span /><span /><span /></div>
            <div className="qi-voice-body">
                <p className="qi-voice-state" role="status" aria-live="polite">{state === 'ended' && endNote ? endNote : stateLabel(state, detail)}</p>
                {you && <p className="qi-voice-caption is-you"><span>You</span> {you}</p>}
                {reply && <p className="qi-voice-caption is-reply"><span>QuickInsight</span> {reply}</p>}
                {live && !you && !reply && <p className="qi-voice-note">It hears your question and says the answer shown on screen. Your rows never leave this computer.</p>}
            </div>
            <div className="qi-voice-actions">
                {live ? (
                    <>
                        <button type="button" className="qi-voice-btn" aria-pressed={muted} onClick={toggleMute} disabled={state === 'connecting'}>
                            {muted ? <MicOff className="h-4 w-4" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />} {muted ? 'Unmute' : 'Mute'}
                        </button>
                        <button type="button" className="qi-voice-btn is-end" onClick={() => { conversation.current?.end(); onClose(); }}>
                            <PhoneOff className="h-4 w-4" aria-hidden /> End
                        </button>
                    </>
                ) : (
                    <>
                        <button type="button" className="qi-voice-btn" onClick={() => setAttempt(n => n + 1)}>
                            <RotateCcw className="h-4 w-4" aria-hidden /> {state === 'ended' ? 'Talk again' : 'Try again'}
                        </button>
                        <button type="button" className="qi-voice-btn" onClick={onClose}>Back to typing</button>
                    </>
                )}
            </div>
        </section>
    );
};
