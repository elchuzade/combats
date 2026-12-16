import { GLOVE, SHIELD, TARGET, fighterSvg } from './fighter.js';

const ZONES = ['head', 'body', 'legs'];
const SIDES = ['left', 'right'];
const PICK_MS = 10_000;
const $ = (selector, root = document) => root.querySelector(selector);
const stage = $('#stage');
const call = $('#call');
const clock = $('#clock');
const actions = $('#actions');
const corner = (side) => $(`.corner.${side}`);
const other = (side) => (side === 'left' ? 'right' : 'left');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cap = (word) => word[0].toUpperCase() + word.slice(1);

let options = [{ id: 'person', name: 'Person', kind: 'person' }, { id: 'random', name: 'Random bot', kind: 'random' }];
let resting = false;
let chosen = { left: 'person', right: 'random' };
// The fight on screen. `shown` is how many rounds have been played out on the page.
let fight = null;

// ---------- helpers

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}
const showActions = (...nodes) => actions.replaceChildren(...nodes.filter(Boolean));
const say = (text) => { if (call.textContent !== text) call.textContent = text; };

async function api(path, body, seat) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'content-type': 'application/json' }), ...(seat && { 'x-seat': seat }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('You seem to be offline.'), { status: 0 });
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong. Try again.'), { status: response.status });
  return data;
}

// The seat is the secret that lets this browser play its side of a fight.
const seats = {
  get: (id) => { try { return localStorage.getItem(`seat:${id}`); } catch { return null; } },
  set: (id, token) => { try { localStorage.setItem(`seat:${id}`, token); } catch {} },
};

function drawFighter(side, kind) {
  const box = $('.fighter', corner(side));
  box.className = 'fighter';
  box.innerHTML = fighterSvg(kind);
}
function drawScore(score) {
  SIDES.forEach((side, i) => {
    $('.score b', corner(side)).textContent = score[i];
    $('.pips', corner(side)).replaceChildren(...Array.from({ length: 10 }, (_, n) => el('i', { className: n < score[i] ? 'on' : '' })));
  });
}

// ---------- choosing who fights who

const twoPeople = () => chosen.left === 'person' && chosen.right === 'person';
const clashes = (a, b) => a === b && a !== 'person';

function setup(message = 'Pick who fights who') {
  fight = null;
  history.replaceState(null, '', location.pathname);
  stage.classList.remove('fighting');
  clock.hidden = true;
  $('#rounds').hidden = true;
  say(message);
  drawSetup();
}

function drawSetup() {
  for (const side of SIDES) {
    const kind = options.find((option) => option.id === chosen[side]).kind;
    drawFighter(side, kind);
    const select = el('select', { onchange: (event) => choose(side, event.target.value), ariaLabel: side === 'left' ? 'Blue fighter' : 'Red fighter' });
    for (const option of options) {
      select.append(el('option', {
        value: option.id, textContent: option.name, selected: option.id === chosen[side],
        disabled: option.kind === 'agent' && resting,
      }));
    }
    const note = kind !== 'person' ? (kind === 'random' ? 'Picks at random' : 'AI agent') : twoPeople() && side === 'right' ? 'Joins with your link' : 'You';
    $('.plate', corner(side)).replaceChildren(select, el('small', { textContent: note }));
  }
  const watching = !SIDES.some((side) => chosen[side] === 'person');
  const label = twoPeople() ? 'Get the link' : watching ? 'Start the fight' : 'Fight';
  showActions(
    el('button', { className: 'button', textContent: label, onclick: start }),
    resting ? el('p', { textContent: 'The agents have used up today’s budget. People and the random bot can still fight.' }) : null,
  );
}

function choose(side, id) {
  chosen[side] = id;
  if (clashes(chosen.left, chosen.right)) chosen[other(side)] = options.find((option) => option.id !== id && !(resting && option.kind === 'agent')).id;
  drawSetup();
  $('select', corner(side)).focus();
}

async function start() {
  const button = $('.button', actions);
  if (button) button.disabled = true;
  try {
    const { match, token } = await api('create', chosen);
    if (token) seats.set(match.id, token);
    enter(match, token);
  } catch (error) {
    setup(error.message);
    loadResults();
  }
}

// ---------- a fight

function enter(match, seat) {
  history.replaceState(null, '', `?fight=${match.id}`);
  fight = { id: match.id, seat, match, shown: 0, pick: {}, sending: false, clockEnd: 0 };
  // Arriving late: start from the current score instead of replaying everything.
  if (match.log.length > 1 || match.status !== 'active') fight.shown = match.log.length;
  stage.classList.add('fighting');
  $('#log').replaceChildren();
  for (const side of SIDES) {
    drawFighter(side, match[side].kind);
    const people = match.left.kind === 'person' && match.right.kind === 'person';
    const name = match[side].kind !== 'person' ? match[side].name : match.seat === side ? 'You' : match.seat && people ? 'Friend' : 'Person';
    fight[side] = name;
    $('.plate', corner(side)).replaceChildren(el('div', { className: 'name', textContent: name }));
  }
  match.log.slice(0, fight.shown).forEach(addToLog);
  drawScore(scoreAt(match.log, fight.shown));
  showActions();
  play(fight);
}

const scoreAt = (log, n) => [log.slice(0, n).filter((r) => r.lHit).length, log.slice(0, n).filter((r) => r.rHit).length];

async function play(current) {
  let failures = 0;
  while (fight === current) {
    const { match } = current;
    if (match.status === 'waiting') {
      showInvite(current);
    } else if (current.shown < match.log.length) {
      // A player who comes back late goes straight to the latest round.
      while (match.seat && current.shown < match.log.length - 1) addToLog(match.log[current.shown], current.shown++);
      await reveal(current, match.log[current.shown]);
      continue;
    } else if (match.status !== 'active') {
      return showEnd(current);
    } else {
      showRound(current);
    }
    await sleep(match.status === 'waiting' ? 2_000 : 900);
    if (fight !== current) return;
    try {
      const { match: next } = await api(`match?id=${current.id}`, null, current.seat);
      accept(current, next);
      failures = 0;
    } catch (error) {
      if (error.status === 404) return setup(error.message);
      if (++failures > 3) say('Connection lost. Trying again…');
      await sleep(Math.min(8_000, 1_000 * failures));
    }
  }
}

// Answers can arrive out of order; a fight only ever moves forward.
function accept(current, next) {
  if (next.log.length >= current.match.log.length) current.match = next;
}

function showInvite(current) {
  if (current.seat && !current.invited) {
    current.invited = true;
    const url = location.href;
    say('Send this link to your friend');
    const copy = el('button', {
      className: 'button', textContent: 'Copy link',
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(url);
          copy.textContent = 'Copied';
          setTimeout(() => { copy.textContent = 'Copy link'; }, 2_000);
        } catch { $('.link', actions).select(); }
      },
    });
    showActions(
      el('input', { className: 'link', readOnly: true, value: url, ariaLabel: 'Link to this fight', onfocus: (event) => event.target.select() }),
      copy,
      el('button', { className: 'button plain', textContent: 'Cancel', onclick: () => setup() }),
      el('p', { textContent: 'The fight starts when they accept. Keep this page open.' }),
    );
  } else if (!current.seat && !current.invited) {
    current.invited = true;
    say('You’ve been challenged');
    showActions(
      el('button', { className: 'button', textContent: 'Accept the fight', onclick: () => acceptInvite(current.id) }),
      el('button', { className: 'button plain', textContent: 'Not now', onclick: () => setup() }),
    );
  }
}

async function acceptInvite(id) {
  $('.button', actions).disabled = true;
  try {
    const { match, token } = await api('join', { id });
    seats.set(id, token);
    enter(match, token);
  } catch (error) {
    setup(error.message);
  }
}

function showRound(current) {
  const { match } = current;
  const round = match.log.length;
  if (current.drawn !== round) {
    current.drawn = round;
    current.pick = {};
    current.sending = false;
    current.clockEnd = performance.now() + Math.min(PICK_MS, match.msLeft ?? 0);
    showActions();
    drawZones(current);
    if (match.seat) tick(current, round);
  }
  if (!match.seat) {
    const thinking = SIDES.filter((side, i) => !match.picked[i] && match[side].kind === 'agent').map((side) => current[side]);
    say(round === 0 ? `${current.left} vs ${current.right}` : thinking.length === 1 ? `${thinking[0]} is thinking` : `Round ${round + 1}`);
  } else {
    say(prompt(current));
  }
}

function prompt({ match, pick, sending }) {
  if (sending || match.yourPick) {
    const foe = match[other(match.seat)];
    return foe.kind === 'agent' ? `${foe.name} is thinking` : 'Waiting for the other side';
  }
  if (!pick.attack && !pick.block) return 'Tap them to hit, tap yourself to guard';
  return pick.attack ? 'Now guard yourself' : 'Now pick where to hit';
}

function drawZones(current) {
  const { match } = current;
  document.querySelectorAll('.zone').forEach((zone) => zone.remove());
  if (!match.seat || match.status !== 'active') return;
  for (const side of SIDES) {
    const action = side === match.seat ? 'block' : 'attack';
    const picked = (current.pick[action] ?? match.yourPick?.[action]) || null;
    const locked = current.sending || Boolean(match.yourPick);
    for (const zone of ZONES) {
      const button = el('button', {
        type: 'button', className: `zone ${zone}`, disabled: locked,
        ariaLabel: `${action === 'block' ? 'Guard your' : 'Hit their'} ${zone}`,
        ariaPressed: String(picked === zone),
        onclick: () => choosePick(current, action, zone),
      }, el('span', { className: 'tag', textContent: cap(zone) }));
      if (picked === zone) button.insertAdjacentHTML('beforeend', `<span class="mark">${action === 'block' ? SHIELD : TARGET}</span>`);
      $('.fighter', corner(side)).append(button);
    }
  }
}

async function choosePick(current, action, zone) {
  if (current !== fight || current.sending) return;
  current.pick[action] = zone;
  const round = current.match.log.length;
  const { attack, block } = current.pick;
  current.sending = Boolean(attack && block);
  drawZones(current);
  say(prompt(current));
  if (!current.sending) {
    $(`.zone.${zone}`, corner(action === 'block' ? current.match.seat : other(current.match.seat)))?.focus({ preventScroll: true });
    return;
  }
  clock.hidden = true;
  try {
    const { match } = await api('pick', { id: current.id, round, attack, block }, current.seat);
    accept(current, match);
  } catch (error) {
    if (current.match.log.length === round) {
      current.sending = false;
      drawZones(current);
      say(error.message);
    }
  }
}

function tick(current, round) {
  if (fight !== current || current.match.log.length !== round || current.sending || current.match.yourPick) {
    clock.hidden = true;
    return;
  }
  const left = Math.max(0, current.clockEnd - performance.now());
  clock.hidden = false;
  $('i', clock).style.transform = `scaleX(${left / PICK_MS})`;
  if (left === 0) {
    current.sending = true;
    drawZones(current);
    say('Too slow');
    clock.hidden = true;
    return;
  }
  requestAnimationFrame(() => tick(current, round));
}

// ---------- showing what happened

const centre = (side, zone) => {
  const box = $('.fighter', corner(side)).getBoundingClientRect();
  const base = stage.getBoundingClientRect();
  const height = { head: 0.2, body: 0.45, legs: 0.8 }[zone];
  return { x: box.left - base.left + box.width * 0.5, y: box.top - base.top + box.height * height, size: box.width * 0.42 };
};

function place(className, html, { x, y, size }) {
  const node = el('div', { className: `fx ${className}` });
  node.innerHTML = html;
  if (size) node.style.width = `${size}px`;
  stage.append(node);
  node.style.translate = `${x - node.offsetWidth / 2}px ${y - node.offsetHeight / 2}px`;
  return node;
}

async function reveal(current, round) {
  clock.hidden = true;
  document.querySelectorAll('.zone').forEach((zone) => zone.remove());
  say(`Round ${current.shown + 1}`);
  const effects = [];
  const moves = { left: round.l, right: round.r };
  const landed = { left: round.lHit, right: round.rHit };

  for (const side of SIDES) {
    if (moves[side].block) effects.push(place('shield', SHIELD, centre(side, moves[side].block)));
  }
  await sleep(350);
  await Promise.all(SIDES.map(async (side) => {
    const zone = moves[side].attack;
    if (!zone) return;
    const from = centre(side, 'body');
    const to = centre(other(side), zone);
    const glove = place(`glove ${side}`, GLOVE, from);
    effects.push(glove);
    const flip = side === 'right' ? ' scaleX(-1)' : '';
    const end = `translate(${to.x - from.x}px, ${to.y - from.y}px)${flip}`;
    if (calm.matches) glove.style.transform = end;
    else {
      const punch = glove.animate([{ transform: `translate(0, 0)${flip}` }, { transform: end }], { duration: 380, easing: 'cubic-bezier(.5, 0, .9, .6)', fill: 'forwards' });
      // Browsers pause animations in background tabs; the fight must not wait for them.
      await Promise.race([punch.finished, sleep(450)]);
    }
    if (landed[side]) {
      const part = $(`.part.${zone}`, corner(other(side)));
      part.classList.add('struck');
      setTimeout(() => part.classList.remove('struck'), 450);
    }
    effects.push(place(`word${landed[side] ? ' hit' : ''}`, landed[side] ? 'Hit' : 'Blocked', { x: to.x + to.size * (side === 'left' ? 1 : -1), y: to.y }));
  }));
  if (fight !== current) return effects.forEach((node) => node.remove());

  current.shown += 1;
  drawScore(scoreAt(current.match.log, current.shown));
  addToLog(round, current.shown - 1);
  say(summary(current, moves, landed));
  await sleep(1_150);
  effects.forEach((node) => node.remove());
}

function summary(current, moves, landed) {
  if (landed.left && landed.right) return 'Both land';
  if (!landed.left && !landed.right) return moves.left.attack || moves.right.attack ? 'Nobody lands' : 'Nobody moved';
  const side = landed.left ? 'left' : 'right';
  return current[side] === 'You' ? 'You land one' : `${current[side]} lands one`;
}

function addToLog(round, index) {
  const text = (move, hit) => (move.attack ? `Attacked ${move.attack}, ${hit ? 'landed' : 'blocked'}. Guarded ${move.block}.` : 'Missed the round.');
  $('#log').prepend(el('li', {},
    el('span', { className: `l${round.lHit ? ' hit' : ''}`, textContent: text(round.l, round.lHit) }),
    el('span', { className: 'n', textContent: index + 1 }),
    el('span', { className: `r${round.rHit ? ' hit' : ''}`, textContent: text(round.r, round.rHit) }),
  ));
  $('#rounds').hidden = false;
}

const VOIDED = {
  agent_error: 'An agent stopped responding. This fight isn’t counted.',
  budget: 'The agents ran out of budget. This fight isn’t counted.',
  left: 'The fight was left early and isn’t counted.',
};

function showEnd(current) {
  const { match } = current;
  clock.hidden = true;
  document.querySelectorAll('.zone').forEach((zone) => zone.remove());
  if (match.status === 'void') say(VOIDED[match.reason] ?? VOIDED.left);
  else if (match.winner === 'draw') say('It’s a draw');
  else {
    const name = current[match.winner];
    say(`${name} ${name === 'You' ? 'win' : 'wins'}${match.reason === 'forfeit' ? ' by forfeit' : ''}`);
    $('.fighter', corner(match.winner)).classList.add('won');
    $('.fighter', corner(other(match.winner))).classList.add('lost');
  }
  const ids = { left: match.left.id, right: match.right.id };
  const again = SIDES.every((side) => options.some((option) => option.id === ids[side]));
  showActions(
    again ? el('button', { className: 'button', textContent: 'Fight again', onclick: () => { chosen = ids; start(); } }) : null,
    el('button', { className: 'button plain', textContent: 'Change fighters', onclick: () => { if (again) chosen = ids; setup(); } }),
  );
  setTimeout(loadResults, 5_500); // the results are cached for five seconds
}

// ---------- results

async function loadResults() {
  let data;
  try {
    data = await api('lobby');
  } catch (error) {
    $('#standings').replaceChildren(el('p', { className: 'quiet', textContent: error.message }));
    return;
  }
  options = [...options.filter((option) => option.kind !== 'agent'), ...data.agents.map((agent) => ({ ...agent, kind: 'agent' }))];
  resting = data.agentsResting;
  if (!fight) {
    for (const side of SIDES) if (!options.some((option) => option.id === chosen[side])) chosen[side] = side === 'left' ? 'person' : 'random';
    if (document.activeElement?.tagName !== 'SELECT') drawSetup();
  }
  drawResults(data.standings);
}

function drawResults({ rows, peopleFights }) {
  const name = (row) => (row.kind === 'person' ? 'People' : row.name);
  const percent = (row) => (row.fights ? `${Math.round((row.wins / row.fights) * 100)}%` : '–');
  const head = (labels) => el('thead', {}, el('tr', {}, ...labels.map((label) => el('th', { scope: 'col', textContent: label }))));
  const th = (row) => el('th', { scope: 'row', textContent: name(row) });
  const td = (text, className = '') => el('td', { textContent: text, className });

  const totals = el('table', {}, head(['Fighter', 'Fights', 'Wins', 'Losses', 'Draws', 'Win rate', 'Hits landed', 'Hits taken']),
    el('tbody', {}, ...rows.map((row) => el('tr', {}, th(row), td(row.fights), td(row.wins), td(row.losses), td(row.draws), td(percent(row), 'rate'), td(row.landed), td(row.taken)))));

  const cell = (row, against) => {
    if (row.id === against.id) return row.kind === 'person' && peopleFights ? td(`${peopleFights} ${peopleFights === 1 ? 'fight' : 'fights'}`, 'none') : td('', 'none');
    const pair = row.versus[against.id];
    if (!pair) return td('–', 'none');
    return td(`${pair.wins}–${pair.losses}–${pair.draws}`, pair.wins > pair.losses ? 'up' : pair.wins < pair.losses ? 'down' : '');
  };
  const grid = el('table', {}, el('caption', { textContent: 'Head to head' }), head(['', ...rows.map(name)]),
    el('tbody', {}, ...rows.map((row) => el('tr', {}, th(row), ...rows.map((against) => cell(row, against))))));

  $('#standings').replaceChildren(
    el('div', { className: 'scroll', tabIndex: 0, role: 'region', ariaLabel: 'Totals' }, totals),
    el('div', { className: 'scroll grid', tabIndex: 0, role: 'region', ariaLabel: 'Head to head' }, grid),
    el('p', { className: 'quiet', textContent: 'Head to head reads wins–losses–draws for the fighter on the left. All people share one row, and fights between two people aren’t part of the totals.' }),
  );
}

// ---------- start

const linked = new URLSearchParams(location.search).get('fight');
setup();
if (linked) openLink(linked);
loadResults();

async function openLink(id) {
  const seat = seats.get(id);
  try {
    const { match } = await api(`match?id=${encodeURIComponent(id)}`, null, seat);
    if (match.status === 'void' && !match.log.length) return setup('This fight link has expired');
    enter(match, seat);
  } catch (error) {
    setup(error.message);
  }
}
