export type Severity = 'high' | 'medium' | 'low';
export type Confidence = 'confirmed' | 'potential';

export interface Rule {
  id: string;
  category: string;
  title: string;
  severity: Severity;
  confidence: Confidence;
  explanation: string;
  conditions: string;
  suggestion: string;
  example?: string;
  reference?: string;
}

export interface Finding extends Rule {
  start: number;
  end: number;
  removal?: { start: number; end: number };
}

export interface ModuleFacts {
  explicitModule: boolean;
  opaque: boolean;
  imports: { specifier: string; names: string[] | '*' }[];
  exports: { name: string; start: number; end: number }[];
}

export interface Analysis {
  module?: ModuleFacts;
  findings: Finding[];
  invalid?: string;
  limited?: boolean;
}

export function finding(rule: Rule, start: number, end: number): Finding {
  return { ...rule, start, end };
}
