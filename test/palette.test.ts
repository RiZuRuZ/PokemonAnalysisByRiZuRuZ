import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
function vars(theme: string): Record<string, string> {
  const m = new RegExp(`\\.${theme}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`no .${theme} block`);
  return Object.fromEntries([...m[1].matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)].map((x) => [x[1], x[2]]));
}
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe.each(['dark', 'light'])('%s theme palette', (theme) => {
  const v = vars(theme);
  it('defines every colour as a literal hex value', () => {
    for (const k of ['bg', 'card', 'ink', 'muted', 'link', 'accent', 'warn', 'warnbg', 'plus', 'minus', 'chip', 'sel', 'hlbg']) expect(v[k], k).toMatch(/^#/);
  });
  it.each([
    ['ink', 'bg'], ['ink', 'card'], ['ink', 'chip'], ['ink', 'sel'], ['ink', 'hlbg'], ['muted', 'bg'], ['muted', 'card'], ['muted', 'chip'],
    ['link', 'card'], ['link', 'bg'], ['warn', 'warnbg'], ['plus', 'card'], ['minus', 'card'],
  ])('%s on %s has contrast ≥ 4.5', (fg, bg) => {
    expect(ratio(v[fg], v[bg])).toBeGreaterThanOrEqual(4.5);
  });
  it('white text on the accent button has contrast ≥ 4.5', () => {
    expect(ratio('#FFFFFF', v.accent)).toBeGreaterThanOrEqual(4.5);
  });
});
