import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { dex, PokemonSet, validateTeam } from './engine/showdown';
import { parsePaste, toPaste, LockMode, TunerTeam, statPointNotes, spTotal } from './team/team';
import { fillStatPoints } from './meta/spreads';
import { loadMeta, refreshMeta, addUserTeam, removeMetaTeam, defaultDataDir, MetaData } from './meta/store';
import { Evaluator } from './eval/evaluate';
import { runSearch, DEFAULT_SEARCH, Candidate, SearchOptions } from './search/search';
import { explain, matchupLines } from './search/explain';
import { listSaved, saveTeam, renameSaved, deleteSaved, saveRun, defaultName } from './history/store';
import { readableLog } from './battle/readable';
import { runJob } from './eval/jobs';
import { seedFor } from './eval/evaluate';

export interface CandidateView { paste: string; sets: PokemonSet[]; winRate: number; ci95: [number, number]; perOpponent: { metaId: string; winRate: number; games: number }[]; changes: Candidate['lineage'] }
interface Run { id: string; startedAt: string; status: 'running' | 'done' | 'error'; abort: AbortController; listeners: Set<http.ServerResponse>;
  events: { event: string; data: unknown }[]; meta: MetaData['teams']; summary?: any; minutes: number; baselineLocks: LockMode[] }

const PUBLIC = path.join(__dirname, '..', 'public');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };
const LOCKS: LockMode[] = ['none', 'species', 'full'];

const view = (c: Candidate): CandidateView => ({ paste: toPaste(c.team.sets), sets: c.team.sets, winRate: c.result.winRate, ci95: c.result.ci95, perOpponent: c.result.perOpponent, changes: c.lineage });

export function createServer(opts: { dataDir?: string; threads?: number; searchOverrides?: Partial<SearchOptions>; fetchSprite?: (url: string) => Promise<Buffer | null> } = {}) {
  const dataDir = opts.dataDir ?? defaultDataDir();
  const ev = new Evaluator(opts.threads);
  const runs = new Map<string, Run>();

  const send = (res: http.ServerResponse, code: number, body: unknown, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const readBody = (req: http.IncomingMessage) => new Promise<any>((resolve, reject) => {
    let s = ''; req.on('data', (c) => { s += c; if (s.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('Body is not valid JSON')); } });
  });
  const emit = (run: Run, event: string, data: unknown) => {
    run.events.push({ event, data });
    for (const res of run.listeners) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (event === 'done' || event === 'error') { for (const res of run.listeners) res.end(); run.listeners.clear(); }
  };

  async function startSearch(body: any): Promise<{ code: number; body: unknown }> {
    const parsed = parsePaste(body.paste ?? '');
    if (!parsed.team || parsed.errors.length) return { code: 400, body: { errors: parsed.errors } };
    const locks: LockMode[] = Array.from({ length: 6 }, (_v, i) => (LOCKS.includes(body.locks?.[i]) ? body.locks[i] : 'none'));
    const meta = loadMeta(dataDir);
    if (!meta || !meta.teams.length) return { code: 400, body: { errors: ['No opponent teams yet. Refresh from pokemon-zone or paste an opponent team first.'] } };
    const minutes = Math.min(240, Math.max(0.05, Number(body.timeBudgetMin) || 30));
    const run: Run = { id: randomUUID(), startedAt: new Date().toISOString(), status: 'running', abort: new AbortController(), listeners: new Set(), events: [], meta: meta.teams, minutes, baselineLocks: locks };
    runs.set(run.id, run);
    // Pastes from pokemon-zone carry no stat points; meta teams get filled to 66, so do the same for free slots and say so.
    const notices: string[] = [];
    const sets = parsed.team.map((set, i) => {
      const total = spTotal(set);
      if (total >= 66) return set;
      if (total === 0 && locks[i] !== 'full') {
        const f = fillStatPoints(set, meta.usage);
        const desc = Object.entries(f.evs).filter(([, v]) => v).map(([k, v]) => `${v} ${k === 'hp' ? 'HP' : k.charAt(0).toUpperCase() + k.slice(1)}`).join(' / ');
        notices.push(`${set.species} had no stat points, so it started with ${desc} (the tuner may change this).`);
        return f;
      }
      notices.push(`${set.species} uses only ${total} of 66 stat points${locks[i] === 'full' ? ' and is locked, so it was left as is' : ''}.`);
      return set;
    });
    const baseline: TunerTeam = { sets, locks };
    const sOpts: SearchOptions = { ...DEFAULT_SEARCH, timeBudgetMs: minutes * 60000, seed: Date.now() & 0xffff, ...opts.searchOverrides };
    (async () => {
      try {
        let battles = 0;
        const r = await runSearch(baseline, meta.teams, meta.usage, ev, sOpts, (p) => {
          battles = p.battles;
          emit(run, 'progress', { generation: p.generation, bestWinRate: p.best.result.winRate, elapsedMs: p.elapsedMs, battles: p.battles, budgetMs: sOpts.timeBudgetMs, phase: p.phase ?? 'search', step: p.step, steps: p.steps });
        }, run.abort.signal);
        const best = r.top[0];
        emit(run, 'progress', { generation: 0, bestWinRate: best?.result.winRate ?? 0, elapsedMs: 0, battles, budgetMs: sOpts.timeBudgetMs, phase: 'explain' });
        const explanations = best === r.baseline || !best.lineage.length ? [] : await explain(r.baseline, best, meta.teams, ev, Math.max(4, Math.round(sOpts.gamesPerOpponent)));
        run.summary = { runId: run.id, startedAt: run.startedAt, minutes, battles, metaCachedAt: meta.cachedAt,
          meta: meta.teams.map((m) => ({ id: m.id, label: m.label, weight: m.weight })), baseline: view(r.baseline),
          top: r.top.filter((c) => c !== r.baseline).map(view), explanations: explanations.map((e) => e.text),
          matchups: best ? matchupLines(r.baseline, best, meta.teams) : [], locks, notices };
        if (!run.summary.top.length) run.summary.top = [];
        saveRun({ startedAt: run.startedAt, summary: run.summary }, dataDir);
        run.status = 'done';
        emit(run, 'done', run.summary);
      } catch (e) {
        run.status = 'error';
        emit(run, 'error', { message: (e as Error).message });
      }
    })();
    return { code: 200, body: { runId: run.id } };
  }

  function replayPage(run: Run, cand: number, metaId: string): string | null {
    const s = run.summary; if (!s) return null;
    const c: CandidateView | undefined = cand === 0 ? s.baseline : s.top[cand - 1];
    const o = run.meta.findIndex((m) => m.id === metaId);
    if (!c || o < 0) return null;
    const r = runJob({ a: c.sets, b: run.meta[o].sets, seed: seedFor(7, o, 0), flip: false, keepLog: true, lookahead: true });
    const log = (r.log ?? '').replace(/<\//g, '<\\/');
    const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const ours = cand === 0 ? 'Your team' : '#' + cand;
    const title = esc(`${cand === 0 ? 'Your original team' : '#' + cand} vs ${run.meta[o].label}`);
    // a plain turn-by-turn log that needs nothing online, in case the animated viewer is blocked or slow to load
    const turns = readableLog(r.log ?? '', { p1: ours, p2: 'opponent' });
    const text = turns.map((t) => `<h3>${t.turn ? 'Turn ' + t.turn : 'Start'}</h3><ul>${t.lines.map((l) => `<li${l.startsWith('  ') ? ' class="sub"' : ''}>${esc(l.trim())}</li>`).join('')}</ul>`).join('');
    return `<!DOCTYPE html><meta charset="utf-8"><title>${title}</title>
<style>body{background:#0F1216;color:#E6E8EC;font-family:Inter,system-ui,sans-serif;margin:16px}
#text{max-width:1180px;margin:24px auto;line-height:1.5}#text h3{font-size:15px;margin:16px 0 4px;color:#9DB4FF}#text ul{margin:0;padding-left:18px}
#text li.sub{color:#A9B0BB;list-style:none;margin-left:12px}.note{color:#A9B0BB;font-size:13px;max-width:1180px;margin:8px auto}</style>
<h1 style="font-size:18px">${title} · ${r.result === 1 ? 'won' : r.result === 0 ? 'lost' : 'draw'} in ${r.turns} turns</h1>
<div class="wrapper replay-wrapper" style="max-width:1180px;margin:0 auto"><div class="battle"></div><div class="battle-log"></div><div class="replay-controls"></div></div>
<p class="note">The animated viewer loads from play.pokemonshowdown.com. If it stays blank, read the battle below, or turn off the browser's ad/tracker shield for localhost.</p>
<section id="text"><h2 style="font-size:16px">Turn by turn</h2>${text}</section>
<script type="text/plain" class="battle-log-data">${log}</script>
<script src="https://play.pokemonshowdown.com/js/replay-embed.js"></script>`;
  }

  let lists: { items: string[]; natures: { name: string; plus?: string; minus?: string }[] } | null = null;
  function dexLists() {
    lists ??= { items: dex.items.all().filter((i: any) => !i.isNonstandard).map((i: any) => i.name).sort(),
      natures: dex.natures.all().map((n: any) => ({ name: n.name, plus: n.plus, minus: n.minus })).sort((a: any, b: any) => a.name.localeCompare(b.name)) };
    return lists;
  }

  async function sprite(species: string): Promise<Buffer | null> {
    const sp = dex.species.get(species);
    if (!sp.exists || !sp.num) return null;
    const f = path.join(dataDir, 'sprites', `${sp.num}.png`);
    if (fs.existsSync(f)) return fs.readFileSync(f);
    const url = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${sp.num}.png`;
    const get = opts.fetchSprite ?? (async (u: string) => { const r = await fetch(u); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; });
    const buf = await get(url).catch(() => null);
    if (buf) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); }
    return buf;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const p = url.pathname, m = req.method ?? 'GET';
    try {
      if (m === 'POST' && p === '/api/team') { const b = await readBody(req); const r = parsePaste(b.paste ?? ''); return send(res, r.errors.length ? 400 : 200, { sets: r.team ?? [], errors: r.errors, warnings: r.team ? statPointNotes(r.team) : [] }); }
      if (m === 'POST' && p === '/api/paste') { const b = await readBody(req); const sets: PokemonSet[] = Array.isArray(b.sets) ? b.sets : []; const errors = sets.length === 6 ? validateTeam(sets) : ['A team needs exactly 6 Pokémon']; return send(res, errors.length ? 400 : 200, { paste: toPaste(sets), errors }); }
      if (m === 'GET' && p === '/api/dexlists') { return send(res, 200, dexLists()); }
      if (m === 'GET' && p.startsWith('/api/species/')) {
        const sp = dex.species.get(decodeURIComponent(p.slice('/api/species/'.length)));
        if (!sp.exists) return send(res, 404, { error: 'unknown species' });
        const pool = [...(dex.species as any).getMovePool(sp.id)].map((id: string) => dex.moves.get(id).name).sort();
        return send(res, 200, { name: sp.name, types: sp.types, baseStats: sp.baseStats, abilities: Object.values(sp.abilities), moves: pool });
      }
      if (m === 'GET' && p === '/api/meta') { const d = loadMeta(dataDir); return send(res, 200, { teams: (d?.teams ?? []).map((t) => ({ id: t.id, label: t.label, weight: t.weight, source: t.source })), cachedAt: d?.cachedAt ?? '', warnings: [] }); }
      if (m === 'POST' && p === '/api/meta/refresh') { const r = await refreshMeta({ maxTournaments: 8, dataDir }); return send(res, 200, { teams: r.teams.map((t) => ({ id: t.id, label: t.label, weight: t.weight, source: t.source })), cachedAt: r.cachedAt, warnings: r.warnings }); }
      if (m === 'POST' && p === '/api/meta/user') { const b = await readBody(req); try { const t = addUserTeam(b.paste ?? '', Number(b.weight) || 1, dataDir); return send(res, 200, { id: t.id, label: t.label }); } catch (e) { return send(res, 400, { errors: [(e as Error).message] }); } }
      if (m === 'DELETE' && p.startsWith('/api/meta/')) { removeMetaTeam(decodeURIComponent(p.slice('/api/meta/'.length)), dataDir); return send(res, 200, { ok: true }); }
      if (m === 'GET' && p.startsWith('/api/usage/')) { const id = dex.toID(decodeURIComponent(p.slice('/api/usage/'.length))); return send(res, 200, loadMeta(dataDir)?.usage[id] ?? { items: {}, moves: {}, abilities: {}, natures: {}, spreads: {} }); }
      if (m === 'GET' && p.startsWith('/api/sprite/')) { const b = await sprite(decodeURIComponent(p.slice('/api/sprite/'.length))); return b ? send(res, 200, b, 'image/png') : send(res, 404, { error: 'no sprite' }); }
      if (m === 'POST' && p === '/api/search') { const r = await startSearch(await readBody(req)); return send(res, r.code, r.body); }
      let mm = p.match(/^\/api\/search\/([^/]+)\/events$/);
      if (m === 'GET' && mm) {
        const run = runs.get(mm[1]); if (!run) return send(res, 404, { error: 'unknown run' });
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        for (const e of run.events) res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
        if (run.status !== 'running') return res.end();
        run.listeners.add(res); req.on('close', () => run.listeners.delete(res)); return;
      }
      mm = p.match(/^\/api\/search\/([^/]+)\/stop$/);
      if (m === 'POST' && mm) { const run = runs.get(mm[1]); run?.abort.abort(); return send(res, run ? 200 : 404, { ok: !!run }); }
      mm = p.match(/^\/api\/replay\/([^/]+)\/(\d+)\/([^/]+)$/);
      if (m === 'GET' && mm) { const run = runs.get(mm[1]); const html = run && replayPage(run, Number(mm[2]), decodeURIComponent(mm[3])); return html ? send(res, 200, html, MIME['.html']) : send(res, 404, { error: 'not found' }); }
      if (m === 'GET' && p === '/api/saved') return send(res, 200, listSaved(dataDir));
      if (m === 'POST' && p === '/api/saved') {
        const b = await readBody(req);
        const parsed = parsePaste(b.paste ?? ''); if (!parsed.team) return send(res, 400, { errors: parsed.errors });
        const t = saveTeam({ name: b.name || defaultName(parsed.team.map((s) => s.species)), paste: b.paste, locks: b.locks ?? Array(6).fill('none'),
          winRate: Number(b.winRate) || 0, ci95: b.ci95 ?? [0, 1], baselineWinRate: Number(b.baselineWinRate) || 0, changes: b.changes ?? [],
          run: b.run ?? { startedAt: '', minutes: 0, battles: 0, metaCachedAt: '', metaCount: 0 } }, dataDir);
        return send(res, 200, t);
      }
      mm = p.match(/^\/api\/saved\/([^/]+)$/);
      if (m === 'PATCH' && mm) { const b = await readBody(req); renameSaved(mm[1], String(b.name ?? ''), dataDir); return send(res, 200, { ok: true }); }
      if (m === 'DELETE' && mm) { deleteSaved(mm[1], dataDir); return send(res, 200, { ok: true }); }
      if (m === 'GET' && !p.startsWith('/api/')) {
        const file = path.normalize(path.join(PUBLIC, p === '/' ? 'index.html' : p));
        if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
        return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] ?? 'application/octet-stream');
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      return send(res, 500, { error: (e as Error).message });
    }
  });
  server.on('close', () => { ev.close(); });
  return server;
}
