import type { ModuleFacts, Rule } from './model';

export const projectRules: Rule[] = [];
export function projectCandidates(_inputs: readonly { path: string; facts: ModuleFacts }[]): Map<string,
  { index: 0 | 1; start: number; end: number }[]> {
  return new Map();
}
