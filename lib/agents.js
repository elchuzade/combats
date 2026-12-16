// The AI agents people can pick. An agent appears on the site once its
// provider's key is set. Results are stored under `id`, so a new model version
// should be a new entry rather than an edit of an old one.
//
// `price` is US dollars per million tokens (input, output). The budget is
// enforced with these numbers, so update them when a provider changes prices.
// Checked 2026-12-16 on each provider's pricing page.

export const KEYS = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GEMINI_API_KEY',
  xai: 'XAI_API_KEY',
};

const ROSTER = [
  { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', provider: 'openai', price: [8, 40] },
  { id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'openai', price: [0.1, 0.5] },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic', price: [4, 20] },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', provider: 'anthropic', price: [0.1, 0.5] },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', provider: 'google', price: [4, 20] },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', provider: 'google', price: [0.3, 2.5] },
  { id: 'grok-4.7', name: 'Grok 4.7', provider: 'xai', price: [2, 6] },
];

// Stand-ins for local work and tests. They never exist on Vercel.
const FAKES = [
  { id: 'fake-a', name: 'Fake Agent A', provider: 'fake', price: [4, 20] },
  { id: 'fake-b', name: 'Fake Agent B', provider: 'fake', price: [4, 20] },
];

const fakesOn = () => process.env.FAKE_AGENTS === 'true' && !process.env.VERCEL;
const all = () => (fakesOn() ? [...ROSTER, ...FAKES] : ROSTER);

const isReady = (agent) =>
  process.env.AGENTS_ENABLED !== 'false' &&
  (agent.provider === 'fake' || Boolean(process.env[KEYS[agent.provider]]));

export const PERSON = 'person';
export const RANDOM = 'random';

export const availableAgents = () => all().filter(isReady);
export const findAgent = (id) => availableAgents().find((agent) => agent.id === id);

export function kindOf(id) {
  if (id === PERSON || id === RANDOM) return id;
  return 'agent';
}

// Also names agents that were removed from the roster but still have results.
export function nameOf(id) {
  if (id === PERSON) return 'Person';
  if (id === RANDOM) return 'Random bot';
  return [...ROSTER, ...FAKES].find((agent) => agent.id === id)?.name ?? id;
}
