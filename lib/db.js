import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

const SCHEMA = `
create table if not exists matches (
  id text primary key,
  status text not null,
  left_id text not null,
  right_id text not null,
  has_ai boolean not null,
  left_token text,
  right_token text,
  visitor text not null,
  log jsonb not null default '[]',
  left_pick jsonb,
  right_pick jsonb,
  left_lease timestamptz,
  right_lease timestamptz,
  left_missed int not null default 0,
  right_missed int not null default 0,
  left_hits int not null default 0,
  right_hits int not null default 0,
  deadline timestamptz,
  winner text,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists matches_open on matches (updated_at) where status in ('waiting', 'active');
create index if not exists matches_done on matches (left_id, right_id) where status = 'finished';
create table if not exists spend (bucket text primary key, micros bigint not null);
create table if not exists hits (bucket text primary key, count int not null, expires_at timestamptz not null);
`;

let pool;
let ready;

export const hasDatabase = () => Boolean(process.env.DATABASE_URL);

function getPool() {
  if (!pool) {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 5_000 });
    pool.on('error', (error) => console.error('database connection lost:', error.message));
    if (process.env.VERCEL) attachDatabasePool(pool);
  }
  return pool;
}

async function transaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Creates the tables the first time the app meets an empty database. The lock
// keeps two cold starts from creating them at once.
function ensureSchema() {
  ready ??= transaction(async (db) => {
    await db.query('select pg_advisory_xact_lock(727001)');
    await db.query(SCHEMA);
  }).catch((error) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

export async function tx(work) {
  await ensureSchema();
  return transaction(work);
}

export async function query(text, params) {
  await ensureSchema();
  return getPool().query(text, params);
}

export async function closeDatabase() {
  await pool?.end();
  pool = ready = undefined;
}
