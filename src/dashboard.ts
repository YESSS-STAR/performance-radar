import * as vs from 'vscode';
import { Finding, Severity } from './model';

export interface Entry {
  uri: vs.Uri;
  key: string;
  location: vs.Range;
  file: string;
  finding: Finding;
  fingerprint: string;
}

interface Row {
  label: string;
  detail?: string;
  icon?: string;
  children?: Row[];
  entry?: Entry;
}

export class Dashboard implements vs.TreeDataProvider<Row>, vs.Disposable {
  private readonly changes = new vs.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changes.event;
  filter = '';
  severity?: Severity;
  confidence?: Finding['confidence'];
  grouping: 'file' | 'category' = 'file';
  entries: Entry[] = [];
  summaries: string[] = [];
  progress = '';

  constructor(private readonly namespace: string) {}

  refresh(): void { this.changes.fire(); }
  dispose(): void { this.changes.dispose(); }

  getTreeItem(row: Row): vs.TreeItem {
    const item = new vs.TreeItem(row.label, row.children?.length ? vs.TreeItemCollapsibleState.Collapsed : vs.TreeItemCollapsibleState.None);
    item.description = row.detail;
    if (row.icon) item.iconPath = new vs.ThemeIcon(row.icon);
    if (row.entry) {
      const entry = row.entry;
      const { finding } = entry;
      item.command = { command: this.namespace + '.openFinding', title: 'Open Finding', arguments: [entry] };
      item.contextValue = 'finding';
      item.tooltip = [
        `${finding.id} · ${finding.severity} · ${finding.confidence}`,
        finding.explanation, finding.conditions, finding.suggestion, finding.example, finding.reference
      ].filter(Boolean).join('\n\n');
    }
    return item;
  }

  getChildren(row?: Row): Row[] {
    if (row) return row.children ?? [];
    const rows = new Map<string, Row[]>();
    const query = this.filter.toLowerCase();
    const filtered = this.entries.filter(entry => {
      const finding = entry.finding;
      return (!this.severity || finding.severity === this.severity) &&
        (!this.confidence || finding.confidence === this.confidence) &&
        (!query || [entry.file, finding.id, finding.title, finding.category].some(value => value.toLowerCase().includes(query)));
    });
    for (const entry of filtered) {
      const label = this.grouping === 'file' ? entry.file : entry.finding.category;
      const children = rows.get(label) ?? [];
      const { finding } = entry;
      children.push({
        label: finding.title, entry,
        detail: `${finding.severity} · ${finding.confidence} · ${this.grouping === 'category' ? entry.file + ':' : 'line '}${entry.location.start.line + 1}`,
        icon: finding.severity === 'high' ? 'warning' : finding.severity === 'medium' ? 'info' : 'circle-outline'
      });
      rows.set(label, children);
    }
    const confirmed = this.entries.filter(entry => entry.finding.confidence === 'confirmed').length;
    const count = (severity: Severity) => this.entries.filter(entry => entry.finding.severity === severity).length;
    const hotspots = new Map<string, number>();
    for (const entry of this.entries) hotspots.set(entry.file, (hotspots.get(entry.file) ?? 0) + 1);
    return [
      { label: this.progress || `${this.entries.length} findings`, icon: this.progress ? 'sync' : 'list-unordered' },
      this.namespace === 'deadCodeDetector'
        ? { label: `${confirmed} confirmed · ${this.entries.length - confirmed} potential`, icon: 'filter' }
        : { label: `${count('high')} high · ${count('medium')} medium · ${count('low')} low`, icon: 'filter' },
      ...(filtered.length !== this.entries.length ? [{ label: `${filtered.length} matching filters` }] : []),
      ...(this.namespace === 'performanceRadar' && hotspots.size ? [{
        label: 'Potential hotspots', icon: 'flame',
        children: [...hotspots].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([file, size]) => ({
          label: file, detail: `${size} findings`,
          children: this.entries.filter(entry => entry.file === file).map(entry => ({
            label: entry.finding.title, entry, detail: `line ${entry.location.start.line + 1}`
          }))
        }))
      }] : []),
      ...[...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, children]) => ({
        label, children, detail: String(children.length), icon: this.grouping === 'file' ? 'file-code' : 'tag'
      })),
      { label: 'Scan history', icon: 'history', children: this.summaries.map(label => ({ label })) }
    ];
  }
}
