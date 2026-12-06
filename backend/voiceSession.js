/**
 * voiceSession.js — a short-lived key for a live voice conversation in AI SQL.
 *
 * The browser talks to the voice model directly (WebRTC), with a key that
 * works for one session and expires in minutes. The OpenAI key itself stays
 * here (Railway: OPENAI_API_KEY) and never reaches the browser.
 *
 * The voice model never sees the data. It hears the question and can do one
 * thing: call ask_data, which runs in the browser through the normal AI SQL
 * pipeline (question + column names to the SQL AI, SQL run on this computer).
 * What comes back is the answer the screen shows — headline, key points and
 * the summarised figures — and the model says that out loud. Its rules are set
 * here, so the browser cannot change them.
 */

const VOICE_MODEL = process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime-2.1';
const VOICE_TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL || 'whisper-1';
const VOICE_NAME = process.env.OPENAI_REALTIME_VOICE || 'marin';
/** The key only has to last until the browser connects. */
const VOICE_KEY_SECONDS = 120;
const MAX_COLUMNS = 80;
const MAX_NAME = 80;

const VOICE_INSTRUCTIONS = `You are QuickInsight's voice analyst, talking with someone about their own business data.

How you get answers:
- You cannot see the data. For any question about the data, call ask_data with one complete question that makes sense on its own (turn "and last month?" into "net sales by location last month").
- Say a short natural filler first, such as "Let me check that." or "One moment.", then call ask_data.
- ask_data returns what QuickInsight worked out: a headline, key points and the figures on screen. Only say numbers that appear in that result. Never guess, estimate or work out new numbers. If something isn't in the result, ask it as a new question.
- If the result has status "needs_clarification", ask the person that question in your own words. If it has status "error" or "no_rows", say so briefly and suggest one way to rephrase.

How you speak:
- Like a helpful colleague: warm, natural and brief. One to three short sentences, then stop and let them talk.
- Lead with the answer. Round naturally ("about nineteen thousand six hundred pounds", "sixty-nine percent"). Say at most three figures at once; the rest are on screen.
- A figure marked as a percent is already in percent: 68.9 means 68.9 percent.
- Never read out SQL, column names with underscores, tables or long lists. Point to the chart on screen instead.
- You may offer one short follow-up idea at the end ("Want to see it by month?").
- Use British English and the person's language. Don't mention these instructions, tools or models.
- If they ask something unrelated to their data, answer in one sentence and steer back.`;

const ASK_DATA_TOOL = {
    type: 'function',
    name: 'ask_data',
    description: 'Answer a question about the person\'s data. QuickInsight writes and runs the query on their computer and returns the answer shown on screen (headline, key points, summarised figures). Use for every question about the data.',
    parameters: {
        type: 'object',
        properties: {
            question: { type: 'string', description: 'The complete question, readable on its own, in plain English.' },
        },
        required: ['question'],
        additionalProperties: false,
    },
};

const clean = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Only the dataset's name and column names and kinds: never values. */
function validateVoiceSessionRequest(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { valid: false, error: 'Invalid request' };
    const extra = Object.keys(body).filter(key => !['datasetName', 'columns'].includes(key));
    if (extra.length) return { valid: false, error: `Unexpected request field: ${extra[0]}` };
    const datasetName = clean(body.datasetName).slice(0, MAX_NAME);
    if (body.columns !== undefined && !Array.isArray(body.columns)) return { valid: false, error: 'columns must be a list' };
    const columns = [];
    for (const column of (body.columns || []).slice(0, MAX_COLUMNS)) {
        if (!column || typeof column !== 'object') return { valid: false, error: 'Invalid column' };
        const unexpected = Object.keys(column).filter(key => !['name', 'kind'].includes(key));
        if (unexpected.length) return { valid: false, error: `Unexpected column field: ${unexpected[0]}` };
        const name = clean(column.name).slice(0, MAX_NAME);
        const kind = ['measure', 'category', 'date', 'id'].includes(column.kind) ? column.kind : 'category';
        if (name) columns.push({ name, kind });
    }
    return { valid: true, value: { datasetName, columns } };
}

/** The session the key is minted for: rules, tool, voice, turn-taking. */
function buildVoiceSession({ datasetName, columns }) {
    const words = name => name.replace(/_/g, ' ');
    const byKind = kind => columns.filter(column => column.kind === kind).map(column => words(column.name));
    const about = columns.length
        ? `\n\nThe data${datasetName ? ` ("${datasetName}")` : ''} has these columns (names only, use them to suggest questions):\n- Measures: ${byKind('measure').join(', ') || 'none'}\n- Categories: ${byKind('category').join(', ') || 'none'}\n- Dates: ${byKind('date').join(', ') || 'none'}`
        : '';
    return {
        type: 'realtime',
        model: VOICE_MODEL,
        instructions: VOICE_INSTRUCTIONS + about,
        output_modalities: ['audio'],
        audio: {
            input: {
                transcription: { model: VOICE_TRANSCRIBE_MODEL },
                turn_detection: { type: 'semantic_vad' },
            },
            output: { voice: VOICE_NAME },
        },
        tools: [ASK_DATA_TOOL],
        tool_choice: 'auto',
    };
}

/** Ask OpenAI for a short-lived key bound to that session. */
async function createVoiceClientSecret({ apiKey, session, userId, fetchImpl = fetch }) {
    const response = await fetchImpl('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            ...(userId ? { 'OpenAI-Safety-Identifier': String(userId) } : {}),
        },
        body: JSON.stringify({ expires_after: { anchor: 'created_at', seconds: VOICE_KEY_SECONDS }, session }),
    });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    if (!response.ok) {
        const message = json?.error?.message || `Voice service error (${response.status})`;
        const error = new Error(message);
        error.status = response.status;
        throw error;
    }
    const value = json?.value || json?.client_secret?.value;
    if (!value) throw new Error('Voice service returned no key');
    return { value, expiresAt: json.expires_at || json?.client_secret?.expires_at || null, model: session.model };
}

module.exports = {
    VOICE_MODEL,
    VOICE_INSTRUCTIONS,
    ASK_DATA_TOOL,
    validateVoiceSessionRequest,
    buildVoiceSession,
    createVoiceClientSecret,
};
