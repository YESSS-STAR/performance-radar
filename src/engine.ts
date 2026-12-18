import * as vs from 'vscode';
import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Analysis } from './model';
import type { Request, Response } from './worker';

export class AnalysisEngine implements vs.Disposable {
  private worker?: Worker;
  private busy = false;
  private readonly cache = new Map<string, { result: Analysis; weight: number }>();
  private bytes = 0;

  async analyze(request: Request, token: vs.CancellationToken): Promise<Analysis | undefined> {
    if (token.isCancellationRequested) return;
    const envelope = JSON.stringify([request.file, request.disabled]);
    const key = createHash('sha256').update(envelope + request.source).digest('hex');
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached.result;
    }
    if (this.busy) throw new Error('The previous worker request is still running.');
    if (!this.worker) {
      const spawned = new Worker(join(__dirname, 'worker.js'), { resourceLimits: { maxYoungGenerationSizeMb: 16 } });
      const retire = () => {
        if (this.worker === spawned) this.worker = undefined;
      };
      spawned.on('error', retire).on('exit', retire);
      this.worker = spawned;
    }
    const worker = this.worker;
    this.busy = true;
    const result = await new Promise<Analysis | undefined>((resolve, reject) => {
      const release = () => {
        this.busy = false;
        subscription.dispose();
        worker.removeListener('message', message);
        worker.removeListener('error', fail);
        worker.removeListener('exit', exit);
      };
      const discard = () => {
        if (this.worker === worker) this.worker = undefined;
        void worker.terminate();
      };
      const fail = (error: Error) => {
        release();
        discard();
        reject(error);
      };
      const exit = (code: number) => fail(new Error(`Analysis worker exited (code ${code}).`));
      const message = (data: unknown) => {
        release();
        const response = data as Response;
        if ('error' in response) reject(new Error(response.error));
        else resolve(response.result);
      };
      const cancel = () => {
        release();
        discard();
        resolve(undefined);
      };
      const subscription = token.onCancellationRequested(cancel);
      worker.once('message', message).once('error', fail).once('exit', exit);
      if (token.isCancellationRequested) cancel();
      else {
        try { worker.postMessage(request); } catch (error) { fail(error as Error); }
      }
    });
    if (!result || token.isCancellationRequested) return;
    const weight = JSON.stringify(result).length * 2;
    if (weight > 8_000_000) return result;
    this.cache.set(key, { result, weight });
    this.bytes += weight;
    for (const [oldest, value] of this.cache) {
      if (this.bytes <= 8_000_000 && this.cache.size <= 1024) break;
      this.cache.delete(oldest);
      this.bytes -= value.weight;
    }
    return result;
  }

  dispose(): void {
    void this.worker?.terminate();
    this.worker = undefined;
    this.cache.clear();
    this.bytes = 0;
  }
}
