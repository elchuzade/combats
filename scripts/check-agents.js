// Asks every agent that has a key for one pick and prints what it cost.
// Usage: npm run check-agents   (reads .env.local)
import { availableAgents } from '../lib/agents.js';
import { closeDatabase, query } from '../lib/db.js';
import { askAgent } from '../lib/providers.js';

process.env.DATABASE_URL ??= 'postgres://postgres:combats@localhost:5433/postgres';

async function spent() {
  const { rows } = await query("select coalesce(sum(micros), 0) as total from spend where bucket like 'day:%'");
  return Number(rows[0].total);
}

const agents = availableAgents();
if (!agents.length) console.log('No keys found. Add them to .env.local first.');
for (const agent of agents) {
  const before = await spent();
  const start = Date.now();
  const answer = await askAgent(agent, [], 'left');
  const cost = ((await spent()) - before) / 1e6;
  const result = answer.pick ? `attack ${answer.pick.attack}, block ${answer.pick.block}` : `FAILED: ${answer.failed}`;
  console.log(`${agent.name.padEnd(24)} ${result}  ${Date.now() - start} ms  $${cost.toFixed(5)}`);
}
await closeDatabase();
