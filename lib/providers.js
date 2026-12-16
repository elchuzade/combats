// One AI call = one round's pick. Visitors never write any part of the prompt.
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { GoogleGenAI } from '@google/genai';
import { MAX_ROUNDS, WIN_HITS, ZONES } from './config.js';
import { isPick, scoreOf } from './engine.js';
import { reserve, settle } from './limits.js';

const MAX_OUTPUT_TOKENS = 2_000;
const TIMEOUT_MS = 25_000;
const HISTORY = 20;

const SCHEMA = {
  type: 'object',
  properties: {
    attack: { type: 'string', enum: ZONES },
    block: { type: 'string', enum: ZONES },
  },
  required: ['attack', 'block'],
  additionalProperties: false,
};

const SYSTEM = `You are a fighter in a simultaneous-move duel.

Each round you and your opponent secretly pick one zone to attack and one zone of your own to block. The zones are head, body and legs. Your attack lands unless your opponent blocks that zone, and theirs lands unless you block it. Each hit that lands scores 1. The first fighter to ${WIN_HITS} hits wins, and the fight stops after ${MAX_ROUNDS} rounds at the latest.

Look for patterns in what your opponent attacks and blocks, and avoid being predictable yourself. Decide quickly. Answer with JSON only, like {"attack":"head","block":"legs"}.`;

// History from this fighter's point of view.
export function buildPrompt(log, side) {
  const [l, r] = scoreOf(log);
  const [mine, theirs] = side === 'left' ? [l, r] : [r, l];
  const lines = log.slice(-HISTORY).map((round, i) => {
    const me = side === 'left' ? round.l : round.r;
    const them = side === 'left' ? round.r : round.l;
    const n = Math.max(0, log.length - HISTORY) + i + 1;
    return `${n}. You attacked ${me.attack ?? 'nothing'}, blocked ${me.block ?? 'nothing'}. Opponent attacked ${them.attack ?? 'nothing'}, blocked ${them.block ?? 'nothing'}.`;
  });
  return [
    `Round ${log.length + 1}. Score: you ${mine}, opponent ${theirs}.`,
    lines.length ? `Last rounds:\n${lines.join('\n')}` : 'No rounds played yet.',
    'Pick your attack and your block for this round.',
  ].join('\n\n');
}

const clients = {};
const client = (name, make) => (clients[name] ??= make());

// SDK retries are off everywhere: each attempt has to reserve its own budget.
// Every adapter returns { text, input, output } with output including thinking.
const ADAPTERS = {
  async anthropic(agent, prompt) {
    const api = client('anthropic', () => new Anthropic({ maxRetries: 0, timeout: TIMEOUT_MS }));
    // No fallback model on a refusal: another model would be fighting under this one's name.
    const message = await api.messages.create({
      model: agent.id,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: prompt }],
    });
    return {
      text: message.content.find((block) => block.type === 'text')?.text,
      input: message.usage.input_tokens,
      output: message.usage.output_tokens,
    };
  },

  openai: (agent, prompt) =>
    responses(client('openai', () => new OpenAI({ maxRetries: 0, timeout: TIMEOUT_MS })), agent, prompt),

  xai: (agent, prompt) =>
    responses(
      client('xai', () =>
        new OpenAI({ apiKey: process.env.XAI_API_KEY, baseURL: 'https://api.x.ai/v1', maxRetries: 0, timeout: TIMEOUT_MS })),
      agent,
      prompt,
    ),

  async google(agent, prompt) {
    const api = client('google', () => new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { timeout: TIMEOUT_MS, retryOptions: { attempts: 1 } },
    }));
    const response = await api.models.generateContent({
      model: agent.id,
      contents: prompt,
      config: {
        systemInstruction: SYSTEM,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        responseMimeType: 'application/json',
        responseJsonSchema: SCHEMA,
        thinkingConfig: { thinkingLevel: 'LOW' },
      },
    });
    const usage = response.usageMetadata;
    const input = usage?.promptTokenCount;
    return { text: response.text, input, output: usage ? usage.totalTokenCount - input : undefined };
  },

  async fake(agent, prompt) {
    const mode = process.env.FAKE_MODE;
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_DELAY_MS ?? 400)));
    if (mode === 'error') throw Object.assign(new Error('fake outage'), { status: 500 });
    const zone = () => ZONES[Math.floor(Math.random() * ZONES.length)];
    const text = mode === 'garbage' ? 'I choose peace' : JSON.stringify({ attack: zone(), block: zone() });
    return { text, input: Math.ceil((SYSTEM.length + prompt.length) / 4), output: 60 };
  },
};

async function responses(api, agent, prompt) {
  const response = await api.responses.create({
    model: agent.id,
    instructions: SYSTEM,
    input: prompt,
    max_output_tokens: MAX_OUTPUT_TOKENS,
    reasoning: { effort: 'low' },
    text: { format: { type: 'json_schema', name: 'pick', strict: true, schema: SCHEMA } },
    store: false,
  });
  const usage = response.usage;
  return {
    text: response.output_text,
    input: usage?.input_tokens,
    // Some providers leave reasoning out of output_tokens but not out of the total.
    output: usage ? Math.max(usage.output_tokens, usage.total_tokens - usage.input_tokens) : undefined,
  };
}

// Dollars per million tokens is the same number as millionths of a dollar per token.
const price = (agent, input, output) => Math.ceil(input * agent.price[0] + output * agent.price[1]);

// Counts far more input tokens than the text can hold, plus the schema.
export const worstCase = (agent, prompt) =>
  price(agent, Math.ceil((SYSTEM.length + prompt.length) / 2) + 500, MAX_OUTPUT_TOKENS);

function parsePick(text) {
  try {
    const { attack, block } = JSON.parse(text);
    return isPick({ attack, block }) ? { attack, block } : null;
  } catch {
    return null;
  }
}

// Returns { pick } or { failed: 'budget' | 'agent_error' }. A failed agent voids
// the fight; it never plays a made-up move that would distort the table.
export async function askAgent(agent, log, side) {
  const prompt = buildPrompt(log, side);
  for (let attempt = 1; attempt <= 2; attempt++) {
    const reservation = await reserve(worstCase(agent, prompt));
    if (!reservation) return { failed: 'budget' };
    try {
      const reply = await ADAPTERS[agent.provider](agent, prompt);
      if (Number.isFinite(reply.input) && Number.isFinite(reply.output)) {
        await settle(reservation, price(agent, reply.input, reply.output));
      }
      const pick = parsePick(reply.text);
      if (pick) return { pick };
      console.error(`${agent.id}: unusable answer`);
    } catch (error) {
      // An answered error isn't billed. After a timeout or a dropped connection
      // we can't know, so the reservation stays counted as spent.
      if (Number.isInteger(error?.status)) await settle(reservation, 0);
      console.error(`${agent.id}: ${error?.status ?? 'no response'} ${error?.name ?? ''}`);
      if ([400, 401, 403, 404].includes(error?.status)) return { failed: 'agent_error' };
    }
    if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, 800));
  }
  return { failed: 'agent_error' };
}
