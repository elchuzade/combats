import test from 'node:test';
import assert from 'node:assert/strict';
import { exchange, scoreOf, winnerOf } from '../lib/engine.js';
import { buildPrompt } from '../lib/providers.js';

const p = (attack, block) => ({ attack, block });
const round = (lHit, rHit) => ({ l: p('head', 'legs'), r: p('body', 'legs'), lHit, rHit });

test('an attack lands only where the opponent does not block', () => {
  const result = exchange(p('head', 'legs'), p('legs', 'body'));
  assert.equal(result.lHit, true);
  assert.equal(result.rHit, false);
});

test('a missing pick neither attacks nor guards', () => {
  const result = exchange(null, p('head', 'head'));
  assert.equal(result.lHit, false);
  assert.equal(result.rHit, true);
});

test('first to ten wins, both at once is a draw, and long fights end', () => {
  assert.equal(winnerOf(Array(9).fill(round(true, true))), null);
  assert.equal(winnerOf(Array(10).fill(round(true, false))), 'left');
  assert.equal(winnerOf(Array(10).fill(round(true, true))), 'draw');
  assert.equal(winnerOf(Array(40).fill(round(false, false))), 'draw');
  assert.deepEqual(scoreOf([round(true, false), round(true, true)]), [2, 1]);
});

test('an agent reads the history from its own side', () => {
  const log = [exchange(p('head', 'legs'), p('legs', 'body'))];
  assert.match(buildPrompt(log, 'left'), /you 1, opponent 0[\s\S]*You attacked head, blocked legs/);
  assert.match(buildPrompt(log, 'right'), /you 0, opponent 1[\s\S]*You attacked legs, blocked body/);
});
