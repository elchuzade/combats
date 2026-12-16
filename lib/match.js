// A fight's whole life. Every change happens in a transaction that locks the
// fight's row, so it doesn't matter how many requests touch it at once.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { MAX_MISSED, MIN_COUNTED_ROUNDS, PICK_MS, REVEAL_MS, ZONES } from './config.js';
import { PERSON, RANDOM, availableAgents, findAgent, kindOf, nameOf } from './agents.js';
import { exchange, scoreOf, winnerOf } from './engine.js';
import { query, tx } from './db.js';
import { LimitError, admitFight, budgetLeft } from './limits.js';
import { askAgent } from './providers.js';

const SIDES = ['left', 'right'];
const LEASE_MS = 60_000;
const RUN_MS = 240_000;
// Enough for a typical fight, so agents aren't sent into a fight they can't finish.
const MIN_BUDGET_MICROS = 150_000;

const newToken = () => randomBytes(24).toString('base64url');
const hash = (token) => createHash('sha256').update(token).digest('hex');
const other = (side) => (side === 'left' ? 'right' : 'left');
const randomZone = () => ZONES[randomInt(ZONES.length)];
const nextDeadline = () => new Date(Date.now() + REVEAL_MS + PICK_MS);

// Short enough to share, long enough that nobody guesses one.
function newId() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 10 }, () => letters[randomInt(letters.length)]).join('');
}

export class BadRequest extends Error {}

export async function createMatch({ left, right, visitor }) {
  for (const id of [left, right]) {
    if (id !== PERSON && id !== RANDOM && !findAgent(id)) throw new BadRequest('That fighter isn’t available.');
  }
  if (left === right && left !== PERSON) throw new BadRequest('Pick two different fighters.');

  const ids = [left, right];
  const hasAi = ids.some((id) => kindOf(id) === 'agent');
  const twoPeople = left === PERSON && right === PERSON;
  if (hasAi && (await budgetLeft()) < MIN_BUDGET_MICROS) {
    throw new LimitError('agents_resting', 'The agents have used up their budget. They’ll be back soon.');
  }
  await sweep();

  const id = newId();
  const seat = left === PERSON ? 'left' : right === PERSON ? 'right' : null;
  const token = seat ? newToken() : null;
  await tx(async (db) => {
    await admitFight(db, visitor, hasAi);
    await db.query(
      `insert into matches (id, status, left_id, right_id, has_ai, left_token, right_token, visitor, deadline)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id, twoPeople ? 'waiting' : 'active', left, right, hasAi,
        seat === 'left' ? hash(token) : null, seat === 'right' ? hash(token) : null,
        visitor, twoPeople || !seat ? null : nextDeadline(),
      ],
    );
  });
  return { id, seat, token };
}

export async function joinMatch(id) {
  const token = newToken();
  const { rowCount } = await query(
    `update matches set status = 'active', right_token = $2, deadline = $3, updated_at = now()
     where id = $1 and status = 'waiting' and right_token is null`,
    [id, hash(token), nextDeadline()],
  );
  return rowCount === 1 ? { id, seat: 'right', token } : null;
}

const seatOf = (match, token) => {
  if (!token) return null;
  const hashed = hash(token);
  return SIDES.find((side) => match[`${side}_token`] === hashed) ?? null;
};

// A pick can't be changed once it's in, and a late one is refused because its
// round is already over.
export async function submitPick({ id, token, round, pick }) {
  return tx(async (db) => {
    const { rows: [match] } = await db.query('select * from matches where id = $1 for update', [id]);
    const side = match && seatOf(match, token);
    if (!side) throw new BadRequest('This isn’t your fight.');
    if (match.status !== 'active' || match.log.length !== round || match[`${side}_pick`]) return false;
    await db.query(`update matches set ${side}_pick = $2 where id = $1`, [id, JSON.stringify(pick)]);
    return true;
  });
}

// Moves a fight forward as far as it can go right now. Returns the agents that
// have to think next. Each job is leased, so no round is ever paid for twice
// by two requests arriving together.
export async function step(id) {
  return tx(async (db) => {
    const { rows: [match] } = await db.query('select * from matches where id = $1 for update', [id]);
    if (!match) return { match: null, jobs: [] };

    while (match.status === 'active') {
      for (const side of SIDES) {
        if (match[`${side}_id`] === RANDOM) {
          match[`${side}_pick`] ??= { attack: randomZone(), block: randomZone() };
        }
      }
      const late = match.deadline && Date.now() > match.deadline.getTime() + 1_000;
      const done = (side) => match[`${side}_pick`] || (match[`${side}_id`] === PERSON && late);
      if (!done('left') || !done('right')) break;
      resolve(match);
    }

    const jobs = [];
    if (match.status === 'active') {
      for (const side of SIDES) {
        const agentId = match[`${side}_id`];
        const lease = match[`${side}_lease`];
        if (kindOf(agentId) !== 'agent' || match[`${side}_pick`] || (lease && lease > new Date())) continue;
        match[`${side}_lease`] = new Date(Date.now() + LEASE_MS);
        jobs.push({ id, side, agentId, round: match.log.length, log: match.log });
      }
    }
    if (match.changed || jobs.length) await save(db, match);
    return { match, jobs };
  });
}

function resolve(match) {
  for (const side of SIDES) {
    match[`${side}_missed`] = match[`${side}_pick`] ? 0 : match[`${side}_missed`] + 1;
  }
  match.log = [...match.log, exchange(match.left_pick, match.right_pick)];
  match.left_pick = match.right_pick = match.left_lease = match.right_lease = null;
  match.deadline = SIDES.some((side) => match[`${side}_id`] === PERSON) ? nextDeadline() : null;
  match.changed = true;

  const winner = winnerOf(match.log);
  const gone = SIDES.filter((side) => match[`${side}_missed`] >= MAX_MISSED);
  if (winner) finish(match, winner, 'score');
  else if (gone.length === 2) cancel(match, 'left');
  else if (gone.length === 1) {
    if (match.log.length < MIN_COUNTED_ROUNDS) cancel(match, 'left');
    else finish(match, other(gone[0]), 'forfeit');
  }
}

const finish = (match, winner, reason) => Object.assign(match, { status: 'finished', winner, reason });
const cancel = (match, reason) => Object.assign(match, { status: 'void', reason });

async function save(db, match) {
  const [leftHits, rightHits] = scoreOf(match.log);
  const json = (value) => (value ? JSON.stringify(value) : null);
  await db.query(
    `update matches set status = $2, log = $3, left_pick = $4, right_pick = $5, left_lease = $6, right_lease = $7,
       left_missed = $8, right_missed = $9, left_hits = $10, right_hits = $11, deadline = $12, winner = $13,
       reason = $14, updated_at = now()
     where id = $1`,
    [
      match.id, match.status, JSON.stringify(match.log), json(match.left_pick), json(match.right_pick),
      match.left_lease, match.right_lease, match.left_missed, match.right_missed, leftHits, rightHits,
      match.deadline, match.winner, match.reason,
    ],
  );
}

async function think({ id, side, agentId, round, log }) {
  const agent = findAgent(agentId);
  const answer = agent ? await askAgent(agent, log, side) : { failed: 'agent_error' };
  if (answer.pick) {
    await query(
      `update matches set ${side}_pick = $2, updated_at = now()
       where id = $1 and status = 'active' and jsonb_array_length(log) = $3 and ${side}_pick is null`,
      [id, JSON.stringify(answer.pick), round],
    );
  } else {
    await query(
      `update matches set status = 'void', reason = $2, updated_at = now()
       where id = $1 and status = 'active' and jsonb_array_length(log) = $3`,
      [id, answer.failed, round],
    );
  }
}

// Keeps agents thinking until the fight ends or waits for a person. It runs
// after the response is sent, so a result never depends on somebody watching.
export async function run(id, jobs) {
  const stopAt = Date.now() + RUN_MS;
  while (jobs.length) {
    await Promise.all(jobs.map(think));
    if (Date.now() > stopAt) return; // the next page poll picks it up
    ({ jobs } = await step(id));
  }
}

// Closes fights that everyone left. Leaving a running fight against an agent
// or the bot is a loss, so closing the page doesn't keep a loss off the table.
async function sweep() {
  await query(
    `update matches set
       status = case when counted then 'finished' else 'void' end,
       winner = case when not counted then null when left_id = '${PERSON}' then 'right' else 'left' end,
       reason = case when counted then 'forfeit' else 'left' end
     from (
       select id as stale_id,
         status = 'active' and (left_id = '${PERSON}') <> (right_id = '${PERSON}')
           and jsonb_array_length(log) >= ${MIN_COUNTED_ROUNDS} as counted
       from matches
       where (status = 'waiting' and updated_at < now() - interval '30 minutes')
          or (status = 'active' and updated_at < now() -
                case when '${PERSON}' in (left_id, right_id) then interval '2 minutes' else interval '10 minutes' end)
       for update skip locked
     ) stale
     where id = stale_id`,
  );
}

// What a browser may know. Picks of the current round stay hidden until the
// round is over; a player only sees their own.
export function view(match, token) {
  const seat = seatOf(match, token);
  const side = (name) => ({ id: match[`${name}_id`], name: nameOf(match[`${name}_id`]), kind: kindOf(match[`${name}_id`]) });
  return {
    id: match.id,
    status: match.status,
    left: side('left'),
    right: side('right'),
    seat,
    log: match.log,
    score: scoreOf(match.log),
    picked: SIDES.map((name) => Boolean(match[`${name}_pick`])),
    yourPick: seat ? match[`${seat}_pick`] : null,
    msLeft: match.deadline && match.status === 'active' ? Math.max(0, match.deadline.getTime() - Date.now()) : null,
    winner: match.winner,
    reason: match.reason,
  };
}

// Cumulative results. People fighting people are one shared row, where a win is
// always also a loss, so those fights are only counted, not scored.
export async function standings() {
  await sweep();
  const { rows } = await query(
    `select left_id, right_id, count(*)::int as fights,
       (count(*) filter (where winner = 'left'))::int as left_wins,
       (count(*) filter (where winner = 'right'))::int as right_wins,
       (count(*) filter (where winner = 'draw'))::int as draws,
       sum(left_hits)::int as left_hits, sum(right_hits)::int as right_hits
     from matches where status = 'finished' group by left_id, right_id`,
  );
  const table = new Map();
  const entry = (id) => {
    if (!table.has(id)) {
      table.set(id, { id, name: nameOf(id), kind: kindOf(id), fights: 0, wins: 0, losses: 0, draws: 0, landed: 0, taken: 0, versus: {} });
    }
    return table.get(id);
  };
  for (const id of [PERSON, RANDOM, ...availableAgents().map((agent) => agent.id)]) entry(id);

  const add = (id, opponent, fights, wins, losses, draws, landed, taken) => {
    const row = entry(id);
    const pair = (row.versus[opponent] ??= { fights: 0, wins: 0, losses: 0, draws: 0 });
    for (const [key, value] of Object.entries({ fights, wins, losses, draws })) {
      row[key] += value;
      pair[key] += value;
    }
    row.landed += landed;
    row.taken += taken;
  };
  let peopleFights = 0;
  for (const r of rows) {
    if (r.left_id === r.right_id) {
      peopleFights += r.fights;
      continue;
    }
    add(r.left_id, r.right_id, r.fights, r.left_wins, r.right_wins, r.draws, r.left_hits, r.right_hits);
    add(r.right_id, r.left_id, r.fights, r.right_wins, r.left_wins, r.draws, r.right_hits, r.left_hits);
  }
  const rate = (row) => (row.fights ? row.wins / row.fights : -1);
  return {
    peopleFights,
    rows: [...table.values()].sort((a, b) => rate(b) - rate(a) || b.fights - a.fights || a.name.localeCompare(b.name)),
  };
}

export async function agentsResting() {
  return availableAgents().length > 0 && (await budgetLeft()) < MIN_BUDGET_MICROS;
}
