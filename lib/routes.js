import { waitUntil } from '@vercel/functions';
import { availableAgents } from './agents.js';
import { hasDatabase } from './db.js';
import { isPick } from './engine.js';
import { LimitError, visitorOf } from './limits.js';
import { BadRequest, agentsResting, createMatch, joinMatch, run, standings, step, submitPick, view } from './match.js';

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

// A quick brake on floods from one address. It lives in one server's memory, so
// it is only a first line; the limits that protect money are in the database.
const recent = new Map();
function tooFast(visitor) {
  const second = Math.floor(Date.now() / 10_000);
  if (recent.size > 5_000) recent.clear();
  const seen = recent.get(visitor);
  if (seen?.second !== second) {
    recent.set(visitor, { second, count: 1 });
    return false;
  }
  return ++seen.count > 80;
}

const handle = (work) => async (request) => {
  try {
    if (!hasDatabase()) return json({ error: 'The game isn’t connected to its database yet.' }, 503);
    const visitor = visitorOf(request);
    if (tooFast(visitor)) return json({ error: 'Slow down a little.' }, 429);
    return await work(request, visitor);
  } catch (error) {
    if (error instanceof BadRequest) return json({ error: error.message }, 400);
    if (error instanceof LimitError) return json({ error: error.message, code: error.code }, 429);
    console.error(error);
    return json({ error: 'Something went wrong. Try again.' }, 500);
  }
};

// Only this site's own pages may change anything, and only with small JSON.
async function bodyOf(request) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== host) throw new BadRequest('Wrong origin.');
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new BadRequest('Send JSON.');
  const text = await request.text();
  if (text.length > 1_000) throw new BadRequest('Too large.');
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object') return body;
  } catch {}
  throw new BadRequest('Send JSON.');
}

const isId = (value) => typeof value === 'string' && /^[a-z0-9]{10}$/.test(value);
const tokenOf = (request) => request.headers.get('x-seat') || null;

async function advance(id, token) {
  const { match, jobs } = await step(id);
  if (!match) return null;
  if (jobs.length) waitUntil(run(id, jobs).catch((error) => console.error(error)));
  return view(match, token);
}

export const lobby = handle(async () =>
  json(
    {
      agents: availableAgents().map(({ id, name }) => ({ id, name })),
      agentsResting: await agentsResting(),
      standings: await standings(),
    },
    200,
    { 'cache-control': 'public, max-age=0, s-maxage=5, stale-while-revalidate=30' },
  ));

export const create = handle(async (request, visitor) => {
  const { left, right } = await bodyOf(request);
  const { id, seat, token } = await createMatch({ left, right, visitor });
  return json({ match: await advance(id, token), seat, token });
});

export const join = handle(async (request) => {
  const { id } = await bodyOf(request);
  const joined = isId(id) ? await joinMatch(id) : null;
  if (!joined) return json({ error: 'This fight already has two players, or the link has expired.' }, 409);
  return json({ match: await advance(id, joined.token), seat: joined.seat, token: joined.token });
});

export const pick = handle(async (request) => {
  const { id, round, attack, block } = await bodyOf(request);
  if (!isId(id) || !Number.isInteger(round) || !isPick({ attack, block })) throw new BadRequest('That isn’t a valid pick.');
  const token = tokenOf(request);
  const accepted = await submitPick({ id, token, round, pick: { attack, block } });
  return json({ accepted, match: await advance(id, token) });
});

export const match = handle(async (request) => {
  const id = new URL(request.url, 'http://localhost').searchParams.get('id');
  const found = isId(id) ? await advance(id, tokenOf(request)) : null;
  return found ? json({ match: found }) : json({ error: 'There’s no fight at this link.' }, 404);
});
