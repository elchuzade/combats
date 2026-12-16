// Runs against a real Postgres (`npm run db`), with stand-in agents.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://postgres:combats@localhost:5433/postgres';
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) throw new Error('Tests empty the database: local only.');
process.env.FAKE_AGENTS = 'true';
process.env.FAKE_DELAY_MS = '5';

const { query, closeDatabase } = await import('../lib/db.js');
const { budgetLeft, reserve, settle, visitorOf } = await import('../lib/limits.js');
const { run, standings, step } = await import('../lib/match.js');
const api = await import('../lib/routes.js');

const SITE = 'http://combats.test';
let ip = '10.0.0.1';
const post = (handler, body, { seat, origin = SITE } = {}) =>
  handler(new Request(`${SITE}/api/x`, {
    method: 'POST',
    headers: { origin, host: 'combats.test', 'content-type': 'application/json', 'x-real-ip': ip, ...(seat && { 'x-seat': seat }) },
    body: JSON.stringify(body),
  })).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const get = (id, seat) =>
  api.match(new Request(`${SITE}/api/match?id=${id}`, { headers: { 'x-real-ip': ip, ...(seat && { 'x-seat': seat }) } })).then((r) => r.json());
const until = async (check, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const ended = (id) => until(async () => {
  const { match } = await get(id);
  return match.status !== 'active' && match.status !== 'waiting' && match;
});

let visitors = 0;
beforeEach(async () => {
  ip = `10.1.0.${++visitors}`;
  for (const key of ['FAKE_MODE', 'DAILY_BUDGET_USD', 'AGENTS_ENABLED', 'AI_FIGHTS_AT_ONCE_PER_VISITOR', 'AI_FIGHTS_PER_DAY']) delete process.env[key];
  await query('truncate matches, spend, hits');
});
after(closeDatabase);

test('two agents fight to the end with nobody watching, once per round each', async () => {
  const { match } = await post(api.create, { left: 'fake-a', right: 'fake-b' });
  const done = await ended(match.id);
  assert.equal(done.status, 'finished');
  assert.ok(Math.max(...done.score) === 10 || done.log.length === 40);
  const { rows } = await query("select micros from spend where bucket like 'day:%'");
  const spent = Number(rows[0].micros);
  // Two calls a round, each a few thousandths of a dollar: no reservation is left behind.
  assert.ok(spent > 0 && spent / (done.log.length * 2) < 5_000, `spent ${spent}`);
});

test('a person never sees the opponent’s pick before the round ends', async () => {
  const { match, token } = await post(api.create, { left: 'person', right: 'fake-a' });
  const seen = await until(async () => {
    const { match: now } = await get(match.id, token);
    return now.picked[1] && now;
  });
  const { rows } = await query('select right_pick from matches where id = $1', [match.id]);
  assert.ok(rows[0].right_pick);
  assert.equal(seen.yourPick, null);
  assert.equal(seen.log.length, 0);
  assert.ok(!('right_pick' in seen) && !JSON.stringify(seen).includes('attack'));
});

test('two people play through a link; a third can’t join or move for them', async () => {
  const one = await post(api.create, { left: 'person', right: 'person' });
  assert.equal(one.match.status, 'waiting');
  const two = await post(api.join, { id: one.match.id });
  assert.equal(two.seat, 'right');
  assert.equal((await post(api.join, { id: one.match.id })).status, 409);
  const move = { id: one.match.id, round: 0, attack: 'head', block: 'legs' };
  assert.equal((await post(api.pick, move)).status, 400);
  await post(api.pick, move, { seat: one.token });
  const waiting = await get(one.match.id, two.token);
  assert.deepEqual(waiting.match.picked, [true, false]);
  assert.equal(waiting.match.yourPick, null);
  assert.equal((await post(api.pick, { ...move, attack: 'body' }, { seat: one.token })).accepted, false);
  const { match } = await post(api.pick, { ...move, attack: 'legs', block: 'head' }, { seat: two.token });
  assert.deepEqual(match.score, [0, 0]);
  assert.equal(match.log.length, 1);
  assert.equal((await post(api.pick, move, { seat: one.token })).accepted, false, 'old round');
});

test('a person against the random bot ends and lands in the table', async () => {
  let { match, token } = await post(api.create, { left: 'person', right: 'random' });
  while (match.status === 'active') {
    ({ match } = await post(api.pick, { id: match.id, round: match.log.length, attack: 'head', block: 'body' }, { seat: token }));
  }
  assert.equal(match.status, 'finished');
  const { rows } = await standings();
  const person = rows.find((row) => row.id === 'person');
  const bot = rows.find((row) => row.id === 'random');
  assert.equal(person.fights, 1);
  assert.equal(person.wins, bot.losses);
  assert.equal(person.landed, bot.taken);
  assert.equal(person.versus.random.fights, 1);
});

test('missing rounds forfeits, and leaving early counts for nobody', async () => {
  const { match, token } = await post(api.create, { left: 'person', right: 'random' });
  const skip = async () => {
    await query("update matches set deadline = now() - interval '5 seconds' where id = $1", [match.id]);
    return (await get(match.id, token)).match;
  };
  await post(api.pick, { id: match.id, round: 0, attack: 'head', block: 'body' }, { seat: token });
  assert.equal((await skip()).status, 'active');
  const over = await skip();
  assert.deepEqual([over.status, over.winner, over.reason], ['finished', 'right', 'forfeit']);

  const second = await post(api.create, { left: 'person', right: 'random' });
  await query("update matches set updated_at = now() - interval '1 hour' where id = $1", [second.match.id]);
  await standings();
  assert.equal((await get(second.match.id)).match.status, 'void');
});

test('leaving a running fight is a loss', async () => {
  let { match, token } = await post(api.create, { left: 'random', right: 'person' });
  for (let round = 0; round < 3; round++) {
    await post(api.pick, { id: match.id, round, attack: 'head', block: 'body' }, { seat: token });
  }
  await query("update matches set updated_at = now() - interval '1 hour' where id = $1", [match.id]);
  await standings();
  ({ match } = await get(match.id));
  assert.deepEqual([match.status, match.winner, match.reason], ['finished', 'left', 'forfeit']);
});

test('the budget holds when many calls arrive at once', async () => {
  process.env.DAILY_BUDGET_USD = '1';
  const results = await Promise.all(Array.from({ length: 50 }, () => reserve(90_000)));
  assert.equal(results.filter(Boolean).length, 11);
  assert.equal(await budgetLeft(), 10_000);
  await settle(results.find(Boolean), 1_000);
  assert.equal(await budgetLeft(), 99_000);
});

test('agents stop when the budget is used up; free fights go on', async () => {
  process.env.DAILY_BUDGET_USD = '0.1';
  const refused = await post(api.create, { left: 'fake-a', right: 'random' });
  assert.deepEqual([refused.status, refused.code], [429, 'agents_resting']);
  assert.equal((await post(api.create, { left: 'person', right: 'random' })).status, 200);
});

test('running out of budget mid-fight voids it', async () => {
  process.env.DAILY_BUDGET_USD = '0.2';
  const { match } = await post(api.create, { left: 'fake-a', right: 'fake-b' });
  process.env.DAILY_BUDGET_USD = '0.01';
  const done = await ended(match.id);
  assert.deepEqual([done.status, done.reason], ['void', 'budget']);
});

test('one visitor can’t start more agent fights than allowed, even in parallel', async () => {
  process.env.AI_FIGHTS_AT_ONCE_PER_VISITOR = '100';
  const tries = await Promise.all(Array.from({ length: 20 }, () => post(api.create, { left: 'person', right: 'fake-a' })));
  assert.equal(tries.filter((t) => t.status === 200).length, 6);
  delete process.env.AI_FIGHTS_AT_ONCE_PER_VISITOR;
  ip = '10.9.9.9';
  const atOnce = await Promise.all(Array.from({ length: 10 }, () => post(api.create, { left: 'person', right: 'fake-a' })));
  assert.equal(atOnce.filter((t) => t.status === 200).length, 2);
});

test('the daily cap holds across visitors', async () => {
  process.env.AI_FIGHTS_PER_DAY = '3';
  const tries = [];
  for (let i = 0; i < 6; i++) {
    ip = `10.8.0.${i}`;
    tries.push((await post(api.create, { left: 'person', right: 'fake-a' })).status);
  }
  assert.equal(tries.filter((status) => status === 200).length, 3);
});

test('many pollers never pay for the same round twice', async () => {
  process.env.FAKE_DELAY_MS = '150';
  const { match } = await post(api.create, { left: 'person', right: 'fake-a' });
  const steps = await Promise.all(Array.from({ length: 20 }, () => step(match.id)));
  assert.equal(steps.flatMap((s) => s.jobs).length, 0);
  process.env.FAKE_DELAY_MS = '5';
});

for (const mode of ['error', 'garbage']) {
  test(`an agent that fails (${mode}) voids the fight instead of losing it`, async () => {
    process.env.FAKE_MODE = mode;
    const { match } = await post(api.create, { left: 'fake-a', right: 'random' });
    const done = await ended(match.id);
    assert.deepEqual([done.status, done.reason], ['void', 'agent_error']);
    assert.ok((await standings()).rows.every((row) => row.fights === 0));
  });
}

test('only valid pairs from this site are accepted', async () => {
  const bad = [['fake-a', 'fake-a'], ['random', 'random'], ['person', 'claude-nope'], ['person', { x: 1 }], [null, 'person']];
  for (const [left, right] of bad) assert.equal((await post(api.create, { left, right })).status, 400, `${left} ${right}`);
  assert.equal((await post(api.create, { left: 'person', right: 'random' }, { origin: 'https://evil.example' })).status, 400);
  process.env.AGENTS_ENABLED = 'false';
  assert.equal((await post(api.create, { left: 'person', right: 'fake-a' })).status, 400);
});

test('addresses in one IPv6 network count as one visitor', () => {
  const v = (address) => visitorOf(new Request(SITE, { headers: { 'x-vercel-forwarded-for': address } }));
  assert.equal(v('2001:db8:1:2:aaaa::1'), v('2001:db8:1:2:bbbb:1:2:3'));
  assert.notEqual(v('2001:db8:1:2::1'), v('2001:db8:1:3::1'));
  assert.notEqual(v('1.2.3.4'), v('1.2.3.5'));
});
