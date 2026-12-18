import { parentPort } from 'node:worker_threads';
import { analyze } from './analyzer';
import { Analysis } from './model';

export interface Request {
  file: string;
  source: string;
  disabled: string[];
}

export type Response = { result: Analysis } | { error: string };

const port = parentPort;
port?.on('message', (request: Request) => {
  let response: Response;
  try {
    const result = analyze(request.file, request.source, request.disabled);
    if (result.findings.length > 250) {
      result.findings.length = 250;
      result.limited = true;
    }
    response = { result };
  } catch (error) {
    response = { error: error instanceof Error ? error.message : 'Unexpected parser failure' };
  }
  port.postMessage(response);
});
