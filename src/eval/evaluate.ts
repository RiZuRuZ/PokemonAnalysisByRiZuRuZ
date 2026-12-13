import * as os from 'os';
import * as path from 'path';
import { Worker } from 'worker_threads';
import { pathToFileURL } from 'url';
import { PokemonSet } from '../engine/showdown';
import { teamKey } from '../team/team';
import { MetaTeam } from '../meta/types';
import { Job, JobResult, runJob } from './jobs';

export interface EvalResult { teamKey: string; winRate: number; ci95: [number, number]; perOpponent: { metaId: string; winRate: number; games: number }[] }

/** Wilson score interval (95%) for a proportion p over n games. */
export function wilson(p: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96, z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Seeds depend only on (seedBase, opponent index, game index): every candidate plays the same dice (common random numbers). */
export function seedFor(seedBase: number, opp: number, game: number): number[] {
  return [seedBase & 0xffff, (opp * 131 + 17) & 0xffff, (game * 257 + 3) & 0xffff, ((seedBase >>> 16) ^ 0x5bd1) & 0xffff];
}

const CHUNK = 16;

export class Evaluator {
  private workers: Worker[] = [];
  private free: Worker[] = [];
  private queue: { jobs: Job[]; resolve: (r: JobResult[]) => void; reject: (e: Error) => void }[] = [];
  private pending = new Map<number, { jobs: Job[]; resolve: (r: JobResult[]) => void; reject: (e: Error) => void; worker: Worker }>();
  private nextId = 1;
  private cache = new Map<string, EvalResult>();
  readonly threads: number;

  constructor(threads?: number) {
    this.threads = Math.max(1, threads ?? (os.availableParallelism() - 1));
    if (this.threads > 1) for (let i = 0; i < this.threads; i++) this.spawn();
  }

  /** tsx is resolved from this package, not the current folder, so `npm start` works from anywhere. */
  private spawn() {
    const w = new Worker(path.join(__dirname, 'worker.ts'), { execArgv: ['--import', pathToFileURL(require.resolve('tsx')).href] });
    w.on('message', (m: { id: number; results?: JobResult[]; error?: string }) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error)); else p.resolve(m.results!);
      this.free.push(w); this.pump();
    });
    const dead = () => this.retire(w);
    w.on('error', dead);
    w.on('exit', dead);
    this.workers.push(w); this.free.push(w);
  }

  /** A worker that crashed or exited: forget it and finish its chunk (and, with no workers left, the queue) in this thread. */
  private retire(w: Worker) {
    if (!this.workers.includes(w)) return;
    this.workers = this.workers.filter((x) => x !== w);
    this.free = this.free.filter((x) => x !== w);
    for (const [id, p] of this.pending) if (p.worker === w) { this.pending.delete(id); this.runInline(p.jobs, p.resolve, p.reject); }
    if (!this.workers.length) for (const t of this.queue.splice(0)) this.runInline(t.jobs, t.resolve, t.reject);
  }

  private runInline(jobs: Job[], resolve: (r: JobResult[]) => void, reject: (e: Error) => void) {
    setImmediate(() => { try { resolve(jobs.map(runJob)); } catch (e) { reject(e as Error); } });
  }

  private pump() {
    while (this.free.length && this.queue.length) {
      const w = this.free.pop()!, task = this.queue.shift()!;
      const id = this.nextId++;
      this.pending.set(id, { jobs: task.jobs, resolve: task.resolve, reject: task.reject, worker: w });
      w.postMessage({ id, jobs: task.jobs });
    }
  }

  /** Runs jobs (in parallel when threads > 1); results come back in job order. */
  async run(jobs: Job[]): Promise<JobResult[]> {
    if (this.threads <= 1) return jobs.map(runJob);
    const chunks: Job[][] = [];
    for (let i = 0; i < jobs.length; i += CHUNK) chunks.push(jobs.slice(i, i + CHUNK));
    const parts = await Promise.all(chunks.map((c) => new Promise<JobResult[]>((resolve, reject) => {
      if (!this.workers.length) return this.runInline(c, resolve, reject);
      this.queue.push({ jobs: c, resolve, reject }); this.pump();
    })));
    return parts.flat();
  }

  async evaluate(team: PokemonSet[], meta: MetaTeam[], gamesPerOpponent: number, seedBase: number, lookahead = false): Promise<EvalResult> {
    const key = `${teamKey(team)}|${meta.map((m) => m.id + ':' + m.weight).join(',')}|${gamesPerOpponent}|${seedBase}|${lookahead}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const jobs: Job[] = [];
    meta.forEach((m, o) => { for (let g = 0; g < gamesPerOpponent; g++) jobs.push({ a: team, b: m.sets, seed: seedFor(seedBase, o, g), flip: g % 2 === 1, lookahead }); });
    const results = await this.run(jobs);
    const perOpponent = meta.map((m, o) => {
      const rs = results.slice(o * gamesPerOpponent, (o + 1) * gamesPerOpponent);
      return { metaId: m.id, winRate: rs.reduce((s, r) => s + r.result, 0) / Math.max(1, rs.length), games: rs.length };
    });
    const totalW = meta.reduce((s, m) => s + m.weight, 0) || 1;
    const winRate = perOpponent.reduce((s, p, i) => s + p.winRate * meta[i].weight, 0) / totalW;
    const out: EvalResult = { teamKey: teamKey(team), winRate, ci95: wilson(winRate, results.length), perOpponent };
    this.cache.set(key, out);
    return out;
  }

  async close(): Promise<void> {
    const ws = this.workers; this.workers = [];
    await Promise.all(ws.map((w) => w.terminate()));
    this.workers = []; this.free = [];
  }
}
