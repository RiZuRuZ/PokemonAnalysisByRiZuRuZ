import { parentPort } from 'worker_threads';
import { runJob, Job } from './jobs';

parentPort!.on('message', (msg: { id: number; jobs: Job[] }) => {
  try {
    parentPort!.postMessage({ id: msg.id, results: msg.jobs.map(runJob) });
  } catch (e) {
    parentPort!.postMessage({ id: msg.id, error: String((e as Error)?.stack ?? e) });
  }
});
