// SIRE 2.0's mark: a clipboard of ticked lines on layered dark, copper accent.
// Rendered to PNG by tools/make-sire-icons.mjs.

const INK = '#070809';
const INK_HI = '#1a1f24';
const COPPER = '#c98a4b';
const COPPER_HI = '#e2a566';
const PARCHMENT = '#e8e4dc';
const SAGE = '#6f9e86';

function row(y, ticked) {
  const box = ticked
    ? `<rect x="160" y="${y - 20}" width="40" height="40" rx="8" fill="${SAGE}"/>
       <path d="M168 ${y} l9 10 l17 -20" stroke="${INK}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
    : `<rect x="162" y="${y - 18}" width="36" height="36" rx="7" fill="none" stroke="${INK}" stroke-width="5" opacity="0.55"/>`;
  return `${box}<rect x="222" y="${y - 7}" width="${ticked ? 132 : 110}" height="14" rx="7" fill="${INK}" opacity="${ticked ? 0.75 : 0.45}"/>`;
}

export function sireSVG({ size = 512, scale = 1 } = {}) {
  const art = `
    <rect x="124" y="104" width="264" height="324" rx="26" fill="${PARCHMENT}"/>
    <rect x="196" y="82" width="120" height="50" rx="14" fill="${COPPER}"/>
    <rect x="226" y="92" width="60" height="14" rx="7" fill="${INK}" opacity="0.6"/>
    ${row(196, true)}
    ${row(272, true)}
    ${row(348, false)}
    <rect x="124" y="104" width="264" height="324" rx="26" fill="none" stroke="${COPPER_HI}" stroke-width="6"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}">
    <defs><radialGradient id="g" cx="50%" cy="38%" r="74%">
      <stop offset="0%" stop-color="${INK_HI}"/><stop offset="100%" stop-color="${INK}"/>
    </radialGradient></defs>
    <rect width="512" height="512" fill="url(#g)"/>
    <g transform="translate(256,256) scale(${scale}) translate(-256,-256)">${art}</g>
  </svg>`;
}
