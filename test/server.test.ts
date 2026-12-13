import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { createServer } from '../src/server';
import { addUserTeam } from '../src/meta/store';

const legal = fs.readFileSync(path.join(__dirname, 'fixtures', 'legal-team.txt'), 'utf8');
let base = '';
let server: ReturnType<typeof createServer>;
let dir = '';

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuner-srv-'));
  addUserTeam(legal, 1, dir);
  server = createServer({ dataDir: dir, threads: 1, searchOverrides: { population: 4, elite: 2, gamesPerOpponent: 2, finalGamesPerOpponent: 2 }, fetchSprite: async () => null });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });

async function events(runId: string): Promise<{ event: string; data: any }[]> {
  const res = await fetch(`${base}/api/search/${runId}/events`);
  const text = await res.text();
  return text.split('\n\n').filter(Boolean).map((b) => {
    const ev = /^event: (.*)$/m.exec(b)![1];
    return { event: ev, data: JSON.parse(/^data: (.*)$/m.exec(b)![1]) };
  });
}

describe('server', () => {
  it('rejects an illegal paste with readable messages', async () => {
    const bad = legal.replace('- Earth Power', '- Fake Move Zzz');
    const res = await fetch(`${base}/api/search`, { method: 'POST', body: JSON.stringify({ paste: bad, locks: [], timeBudgetMin: 1 }) });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors.length).toBeGreaterThan(0);
    expect(body.errors.join(' ')).toMatch(/Fake Move Zzz|move/i);
  });

  it('with all six fully locked, finishes with the baseline only', async () => {
    const res = await fetch(`${base}/api/search`, { method: 'POST', body: JSON.stringify({ paste: legal, locks: Array(6).fill('full'), timeBudgetMin: 0.05 }) });
    expect(res.status).toBe(200);
    const { runId } = await res.json();
    const evs = await events(runId);
    const done = evs.find((e) => e.event === 'done');
    expect(done).toBeDefined();
    expect(done!.data.top).toEqual([]);
    expect(done!.data.baseline.winRate).toBeGreaterThanOrEqual(0);
    expect(done!.data.baseline.perOpponent.length).toBe(1);
  }, 60000);

  it('serves a replay page that embeds the Showdown replay player', async () => {
    const res = await fetch(`${base}/api/search`, { method: 'POST', body: JSON.stringify({ paste: legal, locks: Array(6).fill('full'), timeBudgetMin: 0.05 }) });
    const { runId } = await res.json();
    const done = (await events(runId)).find((e) => e.event === 'done')!;
    const metaId = done.data.meta[0].id;
    const page = await fetch(`${base}/api/replay/${runId}/0/${encodeURIComponent(metaId)}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('replay-embed.js');
    expect(html).toContain('|turn|');
  }, 60000);

  it('gives species data, dex lists and turns sets back into a paste', async () => {
    const sp = await (await fetch(`${base}/api/species/Heatran`)).json();
    expect(sp.types).toEqual(['Fire', 'Steel']);
    expect(sp.baseStats.spa).toBe(130);
    expect(sp.abilities).toContain('Flash Fire');
    expect(sp.moves).toContain('Earth Power');
    expect((await fetch(`${base}/api/species/NotAMon`)).status).toBe(404);
    const lists = await (await fetch(`${base}/api/dexlists`)).json();
    expect(lists.items).toContain('Life Orb');
    expect(lists.natures.find((n: any) => n.name === 'Modest')).toEqual({ name: 'Modest', plus: 'spa', minus: 'atk' });
    const team = await (await fetch(`${base}/api/team`, { method: 'POST', body: JSON.stringify({ paste: legal }) })).json();
    team.sets[0].evs.spa = 30;
    const back = await fetch(`${base}/api/paste`, { method: 'POST', body: JSON.stringify({ sets: team.sets }) });
    expect(back.status).toBe(200);
    const b = await back.json();
    expect(b.errors).toEqual([]);
    expect(b.paste).toMatch(/30 SpA/);
  });

  it('warns about missing stat points and fills them for the search', async () => {
    const bare = legal.replace(/^EVs:.*\r?\n/gm, '');
    const t = await (await fetch(`${base}/api/team`, { method: 'POST', body: JSON.stringify({ paste: bare }) })).json();
    expect(t.warnings.length).toBe(6);
    const res = await fetch(`${base}/api/search`, { method: 'POST', body: JSON.stringify({ paste: bare, locks: Array(6).fill('full'), timeBudgetMin: 0.05 }) });
    const { runId } = await res.json();
    const done = (await events(runId)).find((e) => e.event === 'done')!;
    expect(done.data.notices.length).toBe(6);
    expect(done.data.notices[0]).toMatch(/Heatran/);
  }, 60000);

  it('serves the app page and 404s outside public/', async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Champions Team Tuner');
    expect((await fetch(`${base}/..%2fpackage.json`)).status).toBe(404);
  });
});
