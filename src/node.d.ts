declare const __dirname: string;

declare module 'node:worker_threads' {
  export class Worker {
    constructor(filename: string, options?: { resourceLimits: { maxYoungGenerationSizeMb: number } });
    postMessage(message: unknown): void;
    once(event: 'message', listener: (message: unknown) => void): this;
    on(event: 'error', listener: (error: Error) => void): this;
    on(event: 'exit', listener: (code: number) => void): this;
    once(event: 'error', listener: (error: Error) => void): this;
    once(event: 'exit', listener: (code: number) => void): this;
    on(event: 'message', listener: (message: never) => void): this;
    removeListener(event: 'message', listener: (message: unknown) => void): this;
    removeListener(event: 'error', listener: (error: Error) => void): this;
    removeListener(event: 'exit', listener: (code: number) => void): this;
    terminate(): Promise<number>;
  }
  export const parentPort: Pick<Worker, 'on' | 'postMessage'> | null;
}

declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): {
    update(data: string): { digest(encoding: 'hex'): string };
  };
}

declare module 'node:path' {
  export function join(...segments: string[]): string;
}
