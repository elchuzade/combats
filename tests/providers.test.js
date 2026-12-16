// The real SDKs against a stand-in server that answers in each provider's format.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

process.env.DATABASE_URL ??= 'postgres://postgres:combats@localhost:5433/postgres';
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) throw new Error('Tests empty the database: local only.');

const seen = [];
const PICK = '{"attack":"head","block":"legs"}';
const server = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  seen.push({ url: req.url, body: JSON.parse(body) });
  const reply = req.url.includes('/messages')
    ? {
        id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn',
        content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: PICK }],
        usage: { input_tokens: 300, output_tokens: 100 },
      }
    : req.url.includes('/responses')
      ? {
          id: 'r', object: 'response', status: 'completed',
          output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: PICK, annotations: [] }] }],
          usage: { input_tokens: 300, output_tokens: 20, total_tokens: 400 },
        }
      : {
          candidates: [{ content: { role: 'model', parts: [{ text: PICK }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 20, thoughtsTokenCount: 80, totalTokenCount: 400 },
        };
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
});

let askAgent;
let query;
let closeDatabase;
before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://localhost:${server.address().port}`;
  Object.assign(process.env, {
    ANTHROPIC_BASE_URL: base,
    OPENAI_BASE_URL: `${base}/v1`,
    GOOGLE_GEMINI_BASE_URL: base,
    ANTHROPIC_API_KEY: 'test',
    OPENAI_API_KEY: 'test',
    GEMINI_API_KEY: 'test',
  });
  ({ askAgent } = await import('../lib/providers.js'));
  ({ query, closeDatabase } = await import('../lib/db.js'));
});
after(async () => {
  server.close();
  await closeDatabase();
});

for (const provider of ['anthropic', 'openai', 'google']) {
  test(`${provider}: sends a valid request, reads the pick and books the real price`, async () => {
    await query('truncate spend');
    const answer = await askAgent({ id: 'some-model', provider, price: [4, 20] }, [], 'left');
    assert.deepEqual(answer, { pick: { attack: 'head', block: 'legs' } });
    const { rows } = await query('select micros from spend');
    // 300 input and 100 output tokens, thinking included, in the daily and monthly totals.
    assert.deepEqual(rows.map((row) => Number(row.micros)), [3_200, 3_200]);
    const sent = JSON.stringify(seen.at(-1));
    assert.match(sent, /some-model/);
    assert.match(sent, /2000/);
    assert.match(sent, /"enum":\["head","body","legs"\]/);
    assert.match(sent, /low/i);
  });
}
