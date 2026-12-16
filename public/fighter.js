// The fighters, drawn in taekwondo gear: the three zones are the three pieces
// of armour. Both face right; the right corner is mirrored in CSS.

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

export const fighterSvg = (kind) => `
<svg viewBox="0 0 200 372" aria-hidden="true" focusable="false">
  <g class="part legs">
    <path class="white" d="M66 214h68l14 124h-34l-12-76-16 76H50z"/>
    <path class="gear" d="M55 278h35l-8 46H50z"/>
    <path class="gear" d="M109 278h33l6 46h-34z"/>
    <path class="skin" d="M50 338h34l8 14q2 8-6 8H46z"/>
    <path class="skin" d="M114 338h34l12 14q3 8-5 8h-39z"/>
  </g>
  <g class="part body">
    <path class="white" d="M66 122q-26 8-30 40l-2 34 20 4 14-34z"/>
    <circle class="skin" cx="46" cy="206" r="13"/>
    <path class="white" d="M134 122q24 6 34 30l10 26-18 12-26-26z"/>
    <circle class="skin" cx="174" cy="190" r="13"/>
    <path class="white" d="M62 118h76l6 108H56z"/>
    <path class="gear" d="M66 128q34 12 68 0l8 74q-42 14-84 0z"/>
    <circle class="white" cx="102" cy="166" r="17"/><circle class="gear" cx="102" cy="166" r="7"/>
    <path class="belt" d="M56 210h88v12H56z"/><path class="belt" d="M98 218l-8 26h10l6-24 8 22h9l-11-26z"/>
  </g>
  <g class="part head"><g transform="translate(0 14)">
    ${FACES[kind]}
    <path class="gear" d="M62 78q-4-50 40-52 40 0 38 34l-58 2q-4 0-4 6v22q-14 2-16-12z"/>
    <path class="gear-line" d="M84 32q-8 12-6 30M104 27v33"/>
  </g></g>
</svg>`;

export const GLOVE = `<svg viewBox="0 0 64 64" aria-hidden="true"><path class="gear" d="M14 22h8v28h-8zM24 20q0-10 12-10h6q14 0 14 16v8q0 16-14 16H24z"/><path class="thin" d="M38 10q-6 6-4 18 1 7 10 7h6"/></svg>`;
export const SHIELD = `<svg viewBox="0 0 64 64" aria-hidden="true"><path class="plate-shape" d="M32 6q12 8 24 8 0 32-24 44Q8 46 8 14 20 14 32 6z"/><path class="thin" d="M32 18v28M20 30h24"/></svg>`;
export const TARGET = `<svg viewBox="0 0 64 64" aria-hidden="true"><circle class="ring" cx="32" cy="32" r="19"/><path class="ring" d="M32 4v16M32 44v16M4 32h16M44 32h16"/></svg>`;
