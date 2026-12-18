import type { Entry } from './dashboard';
import type { Rule } from './model';

type Format = 'json' | 'md' | 'csv' | 'sarif';

function csv(value: string | number): string {
  const text = String(value);
  const safe = /^[\u0000-\u0020]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function md(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/[\\<>&|*`_\[\]#!~()]/g, '\\$&');
}

export function report(format: Format, entries: readonly Entry[], rules: readonly Rule[], title: string): string {
  const rows = entries.map(({ file, location, finding }) => ({
    file, line: location.start.line + 1, column: location.start.character + 1,
    endLine: location.end.line + 1, endColumn: location.end.character + 1,
    ruleId: finding.id, title: finding.title, category: finding.category, severity: finding.severity,
    confidence: finding.confidence, explanation: finding.explanation, conditions: finding.conditions,
    suggestion: finding.suggestion, example: finding.example ?? '', reference: finding.reference ?? ''
  }));
  if (format === 'json') return JSON.stringify({ version: 1, findings: rows }, null, 2) + '\n';
  if (format === 'md') return ['# ' + title, '', `${rows.length} findings`, '', ...rows.flatMap(row => [
    `## ${md(row.ruleId)} · ${md(row.title)}`, '',
    `${md(row.file)} · line ${row.line}, column ${row.column} · ${row.severity} · ${row.confidence}`, '',
    md(row.explanation), '', md(row.conditions), '', md(row.suggestion), '',
    ...(row.example ? [md(row.example), ''] : []), ...(row.reference ? [md(row.reference), ''] : [])
  ])].join('\n');
  if (format === 'csv') {
    const keys = ['file', 'line', 'column', 'endLine', 'endColumn', 'ruleId', 'title', 'category', 'severity',
      'confidence', 'explanation', 'conditions', 'suggestion', 'example', 'reference'] as const;
    return [keys.join(','), ...rows.map(row => keys.map(key => csv(row[key])).join(','))].join('\r\n') + '\r\n';
  }
  return JSON.stringify({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0',
    runs: [{
      tool: { driver: { name: title, rules: rules.map(rule => ({
        id: rule.id, name: rule.title, shortDescription: { text: rule.title },
        fullDescription: { text: rule.explanation }, helpUri: rule.reference
      })) } },
      results: rows.map((row, index) => ({
        ruleId: row.ruleId, level: row.severity === 'low' ? 'note' : 'warning',
        message: { text: [row.explanation, row.conditions, row.suggestion].join(' ') },
        properties: { confidence: row.confidence, priority: row.severity },
        locations: [{ physicalLocation: {
          artifactLocation: { uri: entries[index].uri.toString() },
          region: { startLine: row.line, startColumn: row.column, endLine: row.endLine, endColumn: row.endColumn }
        } }]
      }))
    }]
  }, null, 2) + '\n';
}
