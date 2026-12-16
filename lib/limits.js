// Keeps strangers from spending the owner's money.
//
// 1. Budget: before each AI call its worst-case price is reserved in the
//    database. If that would pass the daily or monthly budget, the call isn't
//    made. Afterwards the reservation is replaced by the real price.
// 2. Fight limits per visitor, per day and at the same time.
import { createHmac } from 'node:crypto';
import { limits } from './config.js';
import { query, tx } from './db.js';

export class LimitError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// One visitor = one address. Vercel sets this header itself, so a visitor can't
// fake it. IPv6 users own a whole /64, so that counts as one address. Only a
// keyed hash is stored.
export function visitorOf(request) {
  const raw = request.headers.get('x-vercel-forwarded-for') ?? request.headers.get('x-real-ip') ?? 'local';
  const ip = raw.split(',')[0].trim();
  const network = ip.includes(':') && !ip.includes('.') ? ipv6Network(ip) : ip;
  return createHmac('sha256', process.env.DATABASE_URL ?? 'local').update(network).digest('hex').slice(0, 24);
}

function ipv6Network(ip) {
  const [head, tail] = ip.split('::');
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array(Math.max(0, 8 - front.length - back.length)).fill('0');
  return [...front, ...zeros, ...back].slice(0, 4).map((part) => parseInt(part || '0', 16).toString(16)).join(':');
}

async function count(db, bucket, max, ttl) {
  if (max < 1) return false;
  const { rowCount } = await db.query(
    `insert into hits (bucket, count, expires_at) values ($1, 1, now() + $3::interval)
     on conflict (bucket) do update set count = hits.count + 1 where hits.count < $2`,
    [bucket, max, ttl],
  );
  return rowCount === 1;
}

// Runs inside the transaction that creates the fight: if any limit is reached,
// nothing is counted and no fight is made.
export async function admitFight(db, visitor, hasAi) {
  const max = limits();
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const hour = now.slice(0, 13);
  await db.query('delete from hits where expires_at < now()');

  if (!hasAi) {
    if (!(await count(db, `free:${visitor}:${hour}`, max.freePerVisitorHour, '1 hour'))) {
      throw new LimitError('visitor_limit', 'That’s a lot of fights. Try again in an hour.');
    }
    return;
  }

  // One at a time, so two requests can't both take the last free place.
  await db.query('select pg_advisory_xact_lock(727002)');
  const { rows } = await db.query(
    `select count(*)::int as all, (count(*) filter (where visitor = $1))::int as mine
     from matches where status = 'active' and has_ai and updated_at > now() - interval '2 minutes'`,
    [visitor],
  );
  if (rows[0].mine >= max.aiAtOncePerVisitor) {
    throw new LimitError('busy', 'Finish your other agent fights first.');
  }
  if (rows[0].all >= max.aiAtOnce) {
    throw new LimitError('busy', 'All the agents are busy fighting. Try again in a minute.');
  }
  if (!(await count(db, `ai:${visitor}:${hour}`, max.aiPerVisitorHour, '1 hour'))) {
    throw new LimitError('visitor_limit', 'You’ve used your agent fights for this hour. The random bot is always free.');
  }
  if (!(await count(db, `ai:${visitor}:${day}`, max.aiPerVisitorDay, '1 day'))) {
    throw new LimitError('visitor_limit', 'You’ve used your agent fights for today. The random bot is always free.');
  }
  if (!(await count(db, `ai:all:${day}`, max.aiPerDay, '1 day'))) {
    throw new LimitError('agents_resting', 'The agents are done for today. They’re back at midnight UTC.');
  }
}

const buckets = () => {
  const day = new Date().toISOString().slice(0, 10);
  const max = limits();
  return [
    [`day:${day}`, Math.floor(max.dailyBudgetUsd * 1e6)],
    [`month:${day.slice(0, 7)}`, Math.floor(max.monthlyBudgetUsd * 1e6)],
  ];
};

class OverBudget extends Error {}

// Amounts are millionths of a dollar. Returns null when the budget is used up.
export async function reserve(micros) {
  const caps = buckets();
  try {
    await tx(async (db) => {
      for (const [bucket, cap] of caps) {
        if (micros > cap) throw new OverBudget();
        const { rowCount } = await db.query(
          `insert into spend (bucket, micros) values ($1, $2)
           on conflict (bucket) do update set micros = spend.micros + $2 where spend.micros + $2 <= $3`,
          [bucket, micros, cap],
        );
        if (rowCount !== 1) throw new OverBudget();
      }
    });
  } catch (error) {
    if (error instanceof OverBudget) return null;
    throw error;
  }
  return { micros, buckets: caps.map(([bucket]) => bucket) };
}

export async function settle(reservation, actualMicros) {
  await query('update spend set micros = greatest(0, micros + $1) where bucket = any($2)', [
    actualMicros - reservation.micros,
    reservation.buckets,
  ]);
}

export async function budgetLeft() {
  const caps = buckets();
  const { rows } = await query('select bucket, micros from spend where bucket = any($1)', [caps.map(([b]) => b)]);
  const used = new Map(rows.map((row) => [row.bucket, Number(row.micros)]));
  return Math.min(...caps.map(([bucket, cap]) => cap - (used.get(bucket) ?? 0)));
}
