// The fighters, drawn in taekwondo gear, and how they kick and dodge.
// Both face right; the right corner is mirrored in CSS. A fighter is drawn from
// a pose: a few numbers saying where the feet are, how far the body bends, etc.

const FACES = {
  person: `
    <path class="skin" d="M74 56h54v26a22 22 0 0 1-22 22H96a22 22 0 0 1-22-22z"/>
    <circle class="dot" cx="98" cy="74" r="4"/><circle class="dot" cx="118" cy="74" r="4"/>
    <path class="thin" d="M101 90q8 5 15 0"/>`,
  agent: `
    <path class="white" d="M74 56h54v26a22 22 0 0 1-22 22H96a22 22 0 0 1-22-22z"/>
    <rect class="screen" x="82" y="63" width="46" height="24" rx="8"/>
    <rect class="eye" x="95" y="70" width="6" height="10" rx="3"/><rect class="eye" x="112" y="70" width="6" height="10" rx="3"/>
    <path class="thin" d="M98 96h16"/>`,
  random: `
    <rect class="white" x="72" y="52" width="56" height="52" rx="10"/>
    <circle class="dot" cx="92" cy="71" r="4"/><circle class="dot" cx="117" cy="71" r="4"/>
    <circle class="dot" cx="104.5" cy="82" r="4"/>
    <circle class="dot" cx="92" cy="93" r="4"/><circle class="dot" cx="117" cy="93" r="4"/>`,
};

const BURST = '<path class="burst" d="M50 4l10 23 23-10-9 24 24 9-24 10 9 23-23-9-10 24-10-24-23 9 9-23-24-10 24-9-9-24 23 10z"/>';

const leg = (name) => `
  <g class="leg ${name}">
    <path class="limb-edge"/><path class="limb"/>
    <path class="pad-edge"/><path class="pad"/>
    <path class="skin foot" d="M-15 -2H13L21 5Q33 8 30 18H-16Z"/>
  </g>`;

const svgFor = (kind) => `
<svg viewBox="0 0 200 372" aria-hidden="true" focusable="false">
  <ellipse class="shadow" cx="100" cy="359" rx="70" ry="9"/>
  <g class="root">
    ${leg('back')}${leg('front')}
    <g class="upper">
      <g class="breath">
        <g class="arm back"><path class="white" d="M66 122Q40 130 36 162L34 196 54 200 68 166Z"/><circle class="skin" cx="46" cy="206" r="13"/></g>
        <g class="arm front"><path class="white" d="M134 122Q158 128 168 152L178 178 160 190 134 164Z"/><circle class="skin" cx="174" cy="190" r="13"/></g>
        <path class="white jacket"/><path class="gear vest"/>
        <g class="badge"><circle class="white" cx="102" cy="166" r="17"/><circle class="gear" cx="102" cy="166" r="7"/></g>
        <path class="belt strap"/><path class="belt knot"/>
      </g>
      <g class="breath late"><g class="head"><g transform="translate(0 14)">
        ${FACES[kind]}
        <path class="gear" d="M62 78q-4-50 40-52 40 0 38 34l-58 2q-4 0-4 6v22q-14 2-16-12z"/>
        <path class="gear-line" d="M84 32q-8 12-6 30M104 27v33"/>
      </g></g></g>
    </g>
  </g>
</svg>`;

// ---------- drawing a pose

const HIP_Y = 222;
const HIPS = { back: 82, front: 120 };
const BONE = 61; // thigh and shin
const SOLE = 18; // ankle to the bottom of the foot
const REACH = BONE * 2 - 1;

const REST = {
  x: 0, y: 0, // the whole fighter
  lean: 0, // head and body together, around the hips
  headX: 0, headY: 0, headTurn: 0,
  bend: 0, // how far the belly is pulled back
  armFront: 0, armBack: 0,
  frontX: 12, frontY: 118, frontFlex: 0, // each ankle, measured from its hip;
  backX: -18, backY: 118, backFlex: 0, // flex 1 squares the foot to the shin, 0 keeps it flat
};

// The belly moves back while the neck and the hips stay where they are.
const bow = (y, bend) => bend * Math.sin(Math.PI * Math.min(1, Math.max(0, (y - 118) / 108)));
const line = (points) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
const along = (n, at) => Array.from({ length: n + 1 }, (_, i) => at(i / n));
const mix = (a, b, t) => a + (b - a) * t;

const JACKET = [...along(8, (t) => [mix(138, 144, t), mix(118, 226, t)]), ...along(8, (t) => [mix(56, 62, t), mix(226, 118, t)])];
const VEST = [
  ...along(8, (t) => [mix(66, 134, t), 128 + 24 * t * (1 - t)]),
  ...along(6, (t) => [mix(134, 142, t), mix(128, 202, t)]),
  ...along(8, (t) => [mix(142, 58, t), 202 + 28 * t * (1 - t)]),
  ...along(6, (t) => [mix(58, 66, t), mix(202, 128, t)]),
];
const STRAP = [[56, 210], [144, 210], [144, 222], [56, 222]];
const KNOT = [[98, 218], [90, 244], [100, 244], [106, 220], [114, 242], [123, 242], [112, 216]];

function drawLeg(root, name, x, y, flex) {
  const hip = [HIPS[name], HIP_Y];
  const far = Math.hypot(x, y) || 1;
  const reach = Math.min(far, REACH);
  const [ux, uy] = [x / far, y / far];
  const out = Math.sqrt(BONE ** 2 - (reach / 2) ** 2);
  // Knees always bend forwards.
  const knee = [hip[0] + ux * reach / 2 + uy * out, hip[1] + uy * reach / 2 - ux * out];
  const ankle = [hip[0] + ux * reach, hip[1] + uy * reach];
  const on = (t) => [mix(knee[0], ankle[0], t), mix(knee[1], ankle[1], t)];
  const limb = line([hip, knee, ankle]);
  const pad = line([on(0.28), on(0.74)]);
  const part = (selector) => root.querySelector(`.leg.${name} ${selector}`);
  part('.limb-edge').setAttribute('d', limb);
  part('.limb').setAttribute('d', limb);
  part('.pad-edge').setAttribute('d', pad);
  part('.pad').setAttribute('d', pad);
  const shin = Math.atan2(ankle[0] - knee[0], ankle[1] - knee[1]) * 180 / Math.PI;
  part('.foot').setAttribute('transform', `translate(${ankle[0].toFixed(1)} ${ankle[1].toFixed(1)}) rotate(${(-shin * flex).toFixed(1)})`);
}

function draw(svg, pose) {
  const set = (selector, name, value) => svg.querySelector(selector).setAttribute(name, value);
  const bent = (points) => `${line(points.map(([x, y]) => [x - bow(y, pose.bend), y]))}Z`;
  set('.root', 'transform', `translate(${pose.x} ${pose.y})`);
  drawLeg(svg, 'back', pose.backX, pose.backY, pose.backFlex);
  drawLeg(svg, 'front', pose.frontX, pose.frontY, pose.frontFlex);
  set('.upper', 'transform', `rotate(${pose.lean} 100 ${HIP_Y})`);
  set('.head', 'transform', `translate(${pose.headX} ${pose.headY}) rotate(${pose.headTurn} 100 116)`);
  set('.jacket', 'd', bent(JACKET));
  set('.vest', 'd', bent(VEST));
  set('.strap', 'd', bent(STRAP));
  set('.knot', 'd', bent(KNOT));
  set('.badge', 'transform', `translate(${-bow(166, pose.bend)} 0)`);
  const shoulder = -bow(140, pose.bend);
  set('.arm.back', 'transform', `translate(${shoulder} 0) rotate(${pose.armBack} 62 134)`);
  set('.arm.front', 'transform', `translate(${shoulder} 0) rotate(${pose.armFront} 138 134)`);
  // The shadow stays on the mat and shrinks when the feet leave it.
  const lowest = pose.y + Math.max(pose.frontY, pose.backY);
  set('.shadow', 'transform', `translate(${pose.x} 0)`);
  set('.shadow', 'rx', Math.max(34, 70 - Math.max(0, 118 - lowest) * 0.5));
}

export function mountFighter(box, kind) {
  box.innerHTML = svgFor(kind);
  draw(box.firstElementChild, REST);
}

// ---------- the moves

// Where a kick lands on the other fighter: how far in front of their centre, and how high.
const SPOT = { head: { front: 32, y: 96 }, body: { front: 42, y: 164 }, legs: { front: 34, y: 326 } };

// Everything the kicker does apart from the kicking leg, at the moment of impact.
const KICK = {
  head: { y: -40, lean: -20, armFront: 48, armBack: 30, backX: 4, backY: 92, backFlex: 0.5 },
  body: { y: -4, lean: -16, armFront: 42, armBack: 26, backX: -16, backY: 122 },
  legs: { y: 26, lean: -8, armFront: -24, armBack: 34, backX: -30, backY: 92 },
};
const CHAMBER = { head: [56, 34], body: [50, 48], legs: [26, 76] };

// Only the guarded part moves; the rest of the fighter stays put.
const DODGE = {
  head: { headX: -26, headY: 5, headTurn: -30 },
  body: { bend: 40, armFront: -34, armBack: 10 },
  legs: { frontX: -46, frontY: -74, frontFlex: 0.8, backX: -26, backY: -70, backFlex: 0.8 },
};
const HURT = {
  head: { x: -16, lean: -10, headX: -8, headTurn: -24, armFront: -30, armBack: 30 },
  body: { x: -22, lean: 15, bend: 18, headTurn: 14, armFront: -20, armBack: 8 },
  legs: { x: -6, y: 12, lean: 14, frontX: -46, frontY: -18, backX: -34, backY: -14, armFront: -50, armBack: 50 },
};

// Milliseconds into one exchange.
export const EXCHANGE_MS = 1_150;
const CHAMBER_AT = 270;
const IMPACT_AT = 440;
const HOLD_UNTIL = 700;

const smooth = (t) => t * t * (3 - 2 * t);
const span = (ms, from, to) => Math.min(1, Math.max(0, (ms - from) / (to - from)));
// Rises from `start` to `peak`, holds, then comes back down.
const swell = (ms, start, peak) => smooth(span(ms, start, peak)) * (1 - smooth(span(ms, HOLD_UNTIL, EXCHANGE_MS - 60)));

function add(pose, change, amount) {
  for (const key in change) pose[key] += change[key] * amount;
  return pose;
}
function between(a, b, t) {
  const pose = {};
  for (const key in a) pose[key] = mix(a[key], b[key], t);
  return pose;
}

// The kicker steps in until the sole of the foot reaches the target.
function kickPoses(zone, distance, missed) {
  const spot = SPOT[zone];
  const body = KICK[zone];
  // A kick that gets dodged swings on through the gap; a low one goes under the feet.
  const rise = spot.y + (missed && zone === 'legs' ? 12 : 0) - (HIP_Y + body.y);
  const across = Math.sqrt((REACH + SOLE) ** 2 - rise ** 2);
  const x = 100 + distance - spot.front + (missed ? 12 : 0) - HIPS.front - across;
  const share = REACH / (REACH + SOLE);
  const impact = { ...REST, ...body, x, frontX: across * share, frontY: rise * share, frontFlex: 1 };
  const chamber = { ...between(REST, impact, 0.7), frontX: CHAMBER[zone][0], frontY: CHAMBER[zone][1], frontFlex: 0.7 };
  return { chamber, impact };
}

function kickAt(ms, { chamber, impact }) {
  if (ms < CHAMBER_AT) return between(REST, chamber, smooth(span(ms, 0, CHAMBER_AT)));
  if (ms < IMPACT_AT) return between(chamber, impact, span(ms, CHAMBER_AT, IMPACT_AT) ** 1.6);
  if (ms < HOLD_UNTIL) return impact;
  const back = HOLD_UNTIL + 150;
  if (ms < back) return between(impact, chamber, smooth(span(ms, HOLD_UNTIL, back)));
  return between(chamber, REST, smooth(span(ms, back, EXCHANGE_MS)));
}

function defendAt(ms, guarded, struck) {
  const pose = { ...REST };
  if (guarded) add(pose, DODGE[guarded], swell(ms, 150, IMPACT_AT - 50));
  if (struck) add(pose, HURT[struck], swell(ms, IMPACT_AT, IMPACT_AT + 90));
  return pose;
}

// One kick and the other fighter's dodge, at the same time. `kicker` and
// `defender` are .fighter boxes; `onImpact` runs when the kick arrives.
export async function exchange({ kicker, defender, attack, guard, landed, still, onImpact }) {
  const [a, b] = [kicker, defender].map((box) => box.querySelector('svg'));
  const [from, to] = [kicker, defender].map((box) => box.getBoundingClientRect());
  const distance = Math.abs(to.left + to.width / 2 - from.left - from.width / 2) / (from.width / 200);
  const poses = kickPoses(attack, distance, !landed);
  const show = (ms) => {
    draw(a, kickAt(ms, poses));
    draw(b, defendAt(ms, guard, landed ? attack : null));
  };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (start, end) => {
    if (still) { // no movement wanted: show the moment of impact as a picture
      show(HOLD_UNTIL);
      return wait(end - start);
    }
    let over = false;
    const began = performance.now();
    const frame = (now) => {
      if (over) return;
      show(Math.min(end, Math.max(start, start + now - began)));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    // A timer ends it, because background tabs stop drawing frames.
    return wait(end - start).then(() => { over = true; });
  };
  kicker.parentElement.classList.add('kicking');
  await run(0, IMPACT_AT);
  onImpact?.();
  await run(IMPACT_AT, EXCHANGE_MS);
  draw(a, REST);
  draw(b, REST);
  kicker.parentElement.classList.remove('kicking');
}

// Where a kick to `zone` lands, as a share of the fighter's box, seen from the front.
export const spotOn = (zone) => ({ front: SPOT[zone].front / 200, down: SPOT[zone].y / 372 });

export const SHIELD = `<svg viewBox="0 0 64 64" aria-hidden="true"><path class="plate-shape" d="M32 6q12 8 24 8 0 32-24 44Q8 46 8 14 20 14 32 6z"/><path class="thin" d="M32 18v28M20 30h24"/></svg>`;
export const TARGET = `<svg viewBox="0 0 64 64" aria-hidden="true"><circle class="ring" cx="32" cy="32" r="19"/><path class="ring" d="M32 4v16M32 44v16M4 32h16M44 32h16"/></svg>`;
export const STAR = `<svg viewBox="0 0 100 100" aria-hidden="true">${BURST}</svg>`;
