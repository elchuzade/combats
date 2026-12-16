// The rules of the fight, with no storage or network.
import { MAX_ROUNDS, WIN_HITS, ZONES } from './config.js';

export const NO_PICK = { attack: null, block: null };

export const isPick = (pick) =>
  Boolean(pick) && ZONES.includes(pick.attack) && ZONES.includes(pick.block);

// An attack lands unless the other side guards that zone. Someone who picked
// nothing neither attacks nor guards.
export function exchange(left, right) {
  const l = left ?? NO_PICK;
  const r = right ?? NO_PICK;
  return {
    l: { attack: l.attack, block: l.block },
    r: { attack: r.attack, block: r.block },
    lHit: l.attack !== null && l.attack !== r.block,
    rHit: r.attack !== null && r.attack !== l.block,
  };
}

export const scoreOf = (log) => [
  log.filter((round) => round.lHit).length,
  log.filter((round) => round.rHit).length,
];

// 'left', 'right', 'draw', or null while the fight goes on. If both reach ten
// in the same round, neither got there first: it's a draw.
export function winnerOf(log) {
  const [l, r] = scoreOf(log);
  if (Math.max(l, r) < WIN_HITS && log.length < MAX_ROUNDS) return null;
  return l === r ? 'draw' : l > r ? 'left' : 'right';
}
