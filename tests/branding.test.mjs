// Run: node --test tests/*.test.mjs
// Brand checks: no leftover names from other projects, manifest matches the env theme, colours pass WCAG AA.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url);
const read = p => readFileSync(new URL(p, ROOT), 'utf8');
// Built from pieces so this file does not match itself.
const FORBIDDEN = [['class', 'hq'], ['mu', 'dra']].map(p => p.join(''));

const envOf = name => {
  const ctx = { window: {} };
  vm.runInNewContext(read(`env/${name}.js`), ctx);
  return ctx.window.KRATOS_ENV;
};

const lum = hex => {
  const c = hex.replace('#', '').match(/../g).map(x => parseInt(x, 16) / 255)
    .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('no forbidden names in any tracked or new file, contents or paths', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(Boolean);
  assert.ok(files.length > 10);
  for (const f of files) {
    for (const bad of FORBIDDEN) {
      assert.ok(!f.toLowerCase().includes(bad), `file name ${f} contains a forbidden name`);
      const text = readFileSync(new URL(f, ROOT)).toString('latin1').toLowerCase();
      assert.ok(!text.includes(bad), `${f} contains a forbidden name`);
    }
  }
});

test('env files carry the Kratos theme and the right firebase project', () => {
  const projects = { test: 'kratos-gym-test', prod: 'kratos-gym-e5cf4' };
  // prod is served from its own Hosting site; test uses the project's default site.
  assert.equal(envOf('prod').hostingSite, 'kratosgym');
  assert.equal(envOf('test').hostingSite, undefined);
  for (const name of ['test', 'prod']) {
    const env = envOf(name);
    assert.equal(env.name, name);
    assert.equal(env.firebase.projectId, projects[name]);
    if (name === 'test') assert.ok(Object.values(env.firebase).every(v => !v.includes('REPLACE_ME')), 'test config fully filled');
    assert.deepEqual(Object.keys(env.theme).sort(), ['accent', 'accentDark', 'accentText', 'logoText', 'name']);
    assert.equal(env.theme.name, 'Kratos Gym');
  }
});

test('manifest matches the theme', () => {
  const m = JSON.parse(read('public/manifest.json'));
  assert.equal(m.name, 'Kratos Gym');
  assert.equal(m.short_name, 'Kratos');
  assert.equal(m.theme_color.toLowerCase(), envOf('prod').theme.accent.toLowerCase());
  assert.equal(m.theme_color.toLowerCase(), envOf('test').theme.accent.toLowerCase());
});

test('theme colours meet WCAG AA (4.5:1) where they carry text', () => {
  const t = envOf('prod').theme, BG = '#121212', CARD = '#1e1e1e';
  assert.ok(contrast('#ffffff', t.accent) >= 4.5, 'white text on accent buttons');
  assert.ok(contrast('#ffffff', t.accentDark) >= 4.5, 'white text on hover');
  assert.ok(contrast(t.accentDark, '#ffffff') >= 4.5, 'accent-dark text on light surfaces');
  assert.ok(contrast(t.accentText, BG) >= 4.5, 'accent text on page background');
  assert.ok(contrast(t.accentText, CARD) >= 4.5, 'accent text on cards');
  assert.ok(contrast(t.accent, BG) < 4.5, 'sanity: raw accent is not used as small text on dark');
});

test('light mode: every text colour meets WCAG AA on every surface it sits on', () => {
  const css = read('public/index.html').match(/prefers-color-scheme:light\)\{:root\{([^}]*)\}/)[1];
  const v = Object.fromEntries([...css.matchAll(/--([a-z-]+):(#[0-9a-f]{6})/gi)].map(m => [m[1], m[2]]));
  for (const fg of ['ink', 'muted', 'ok', 'due', 'up']) for (const bg of ['bg', 'card', 'raise', 'tile']) assert.ok(contrast(v[fg], v[bg]) >= 4.5, `${fg} on ${bg}: ${contrast(v[fg], v[bg]).toFixed(2)}`);
  for (const k of ['ok', 'due', 'up']) assert.ok(contrast(v[k], v[k + '-bg']) >= 4.5, `${k} on its tint`);
  for (const k of ['due-bg', 'up-bg']) assert.ok(contrast(v.ink, v[k]) >= 4.5, `ink on ${k}`);
  assert.ok(contrast(envOf('prod').theme.accentDark, v.raise) >= 4.5, 'links');
});

test('the heading font is ours to serve: file, licence, every page, and offline', () => {
  assert.equal(readFileSync('public/fonts/barlow-condensed-700.woff2').subarray(0, 4).toString(), 'wOF2');
  assert.match(read('public/fonts/OFL.txt'), /Barlow Project Authors[\s\S]*SIL OPEN FONT LICENSE/);
  for (const p of ['index', 'join', 'checkin']) {
    const html = read(`public/${p}.html`);
    assert.match(html, /@font-face\{[^}]*url\(fonts\/barlow-condensed-700\.woff2\)/, p);
    assert.match(html, /--font-display:"Barlow Condensed"/, p);
  }
  assert.ok(read('public/sw.js').includes("'./fonts/barlow-condensed-700.woff2'"));
});

test('manifest icons exist, include a maskable 512, and the app uses the logo', () => {
  const m = JSON.parse(read('public/manifest.json'));
  for (const i of m.icons) assert.ok(readFileSync('public/' + i.src).length > 500, i.src);
  assert.ok(m.icons.some(i => i.purpose === 'maskable' && i.sizes === '512x512'), 'maskable 512');
  assert.ok(m.icons.every(i => i.purpose !== 'any maskable'), 'any and maskable are separate files');
  for (const f of ['public/logo.svg', 'public/logo-small.svg']) assert.match(read(f), /<title>Kratos Gym<\/title>/, f);
  assert.match(read('public/index.html'), /rel="icon" href="logo-small\.svg"/);
});

test('the large logo has no tile of its own, so no square shows on any background, and stays small', () => {
  const svg = read('public/logo.svg');
  assert.doesNotMatch(svg, /<rect|clipPath/);
  const png = Buffer.from(svg.match(/base64,([^"]+)/)[1], 'base64');
  // PNG colour type 3 (palette) or 6 (RGBA): both carry transparency
  assert.ok([3, 6].includes(png[25]), 'PNG with transparency');
  assert.ok(svg.length < 30000, svg.length + ' bytes');
});
