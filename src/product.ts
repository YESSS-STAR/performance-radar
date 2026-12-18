import * as vs from 'vscode';
import { createHash } from 'node:crypto';
import { rules } from './rules';
import { Dashboard, Entry } from './dashboard';
import { AnalysisEngine } from './engine';
import { Finding, ModuleFacts, finding } from './model';
import { projectRules, projectCandidates } from './project-adapter';
import { report } from './report';
import { allowed, inside, settings, Settings, supported, workspaceFiles } from './workspace';

type Scan =
  | { label: string; files: vs.Uri[]; interactive: boolean }
  | { label: string; folders: vs.Uri[]; interactive: true };

interface Snapshot {
  uri: vs.Uri;
  entries: Entry[];
  document?: vs.TextDocument;
  version?: number;
  module?: ModuleFacts;
  projectEntries?: Map<number, { module?: Entry; exposure?: Entry }>;
}

interface Product {
  namespace: string;
  title: string;
  safeRemoval: boolean;
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function offsets(text: string) {
  const starts = [0];
  const lines = /\r\n|\r|\n/g;
  while (lines.exec(text)) starts.push(lines.lastIndex);
  return (offset: number) => {
    let low = 0;
    let high = starts.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle;
    }
    return new vs.Position(low, offset - starts[low]);
  };
}

export function activateProduct(context: vs.ExtensionContext, product: Product): void {
  const { namespace, title } = product;
  const diagnostics = vs.languages.createDiagnosticCollection(namespace);
  const decoration = vs.window.createTextEditorDecorationType({
    overviewRulerColor: new vs.ThemeColor('editorOverviewRuler.infoForeground'),
    overviewRulerLane: vs.OverviewRulerLane.Right
  });
  const output = vs.window.createOutputChannel(title);
  const engine = new AnalysisEngine();
  const dashboard = new Dashboard(namespace);
  const view = vs.window.createTreeView(namespace + '.dashboard', { treeDataProvider: dashboard });
  const snapshots = new Map<string, Snapshot>();
  const storedIgnores = new Set(context.workspaceState.get<string[]>('ignoredFindings', []));
  const pending = new Map<string, vs.Uri>();
  const history: string[] = [];
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let active: vs.CancellationTokenSource | undefined;
  let disposed = false;
  context.subscriptions.push(diagnostics, decoration, output, engine, dashboard, view, {
    dispose() {
      disposed = true;
      active?.cancel();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    }
  });

  const command = (name: string, callback: (...args: never[]) => unknown) => {
    context.subscriptions.push(vs.commands.registerCommand(namespace + '.' + name, callback));
  };
  function visibleEntries(snapshot: Snapshot): Entry[] {
    return snapshot.entries.filter(entry => !storedIgnores.has(entry.fingerprint));
  }
  function decorate() {
    for (const editor of vs.window.visibleTextEditors) {
      const snapshot = snapshots.get(editor.document.uri.toString());
      const enabled = vs.workspace.getConfiguration(namespace, editor.document.uri).get('decorations', true);
      editor.setDecorations(decoration, enabled && snapshot ? visibleEntries(snapshot).map(entry => entry.location) : []);
    }
  }
  function publish() {
    dashboard.entries = [...snapshots.values()].flatMap(visibleEntries);
    dashboard.summaries = history;
    dashboard.refresh();
    decorate();
  }
  function setSnapshot(snapshot: Snapshot) {
    const key = snapshot.uri.toString();
    if (snapshot.entries.length) snapshots.set(key, snapshot);
    else snapshots.delete(key);
    diagnostics.set(snapshot.uri, visibleEntries(snapshot).map(entry => {
      const { finding } = entry;
      const message = `${finding.title} (${finding.confidence}). ${finding.suggestion}`;
      const severity = finding.severity === 'low' ? vs.DiagnosticSeverity.Hint : vs.DiagnosticSeverity.Warning;
      const diagnostic = new vs.Diagnostic(entry.location, message, severity);
      diagnostic.source = title;
      diagnostic.code = finding.reference ? { value: finding.id, target: vs.Uri.parse(finding.reference) } : finding.id;
      if (finding.id === 'DC001' || finding.id === 'DC002') diagnostic.tags = [vs.DiagnosticTag.Unnecessary];
      return diagnostic;
    }));
  }
  function invalidateProject() {
    for (const snapshot of snapshots.values()) {
      const entries = snapshot.entries.filter(entry => entry.finding.category !== 'Project references');
      if (entries.length !== snapshot.entries.length) setSnapshot({ uri: snapshot.uri, entries });
    }
  }
  function clear(uri: vs.Uri) {
    snapshots.delete(uri.toString());
    diagnostics.delete(uri);
  }

  async function analyzeUri(uri: vs.Uri, config: Settings, token: vs.CancellationToken,
    alreadyAllowed: boolean, onSkip: (why: string) => void): Promise<Snapshot> {
    const empty = { uri, entries: [] };
    if (token.isCancellationRequested || !(alreadyAllowed || await allowed(uri, config))) return empty;
    const document = vs.workspace.textDocuments.find(candidate => candidate.uri.toString() === uri.toString());
    const version = document?.version;
    let text: string;
    if (document) text = document.getText();
    else {
      const stat = await vs.workspace.fs.stat(uri);
      if (stat.type !== vs.FileType.File) return empty;
      if (stat.size > config.maxFileBytes) { onSkip('file exceeds size limit'); return empty; }
      const bytes = await vs.workspace.fs.readFile(uri);
      if (bytes.byteLength > config.maxFileBytes) { onSkip('file exceeds size limit'); return empty; }
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { onSkip('file is not valid UTF-8'); return empty; }
    }
    if (text.length > config.maxFileBytes || new TextEncoder().encode(text).byteLength > config.maxFileBytes) {
      onSkip('file exceeds size limit');
      return empty;
    }
    if (text.includes('\0') || /(?:^|\n)\s*(?:\/\/|\/\*|\*)\s*(?:@generated\b|code generated\b|do not edit\b)/i.test(text.slice(0, 2048))) return empty;
    const result = await engine.analyze({ file: '/source' + (uri.path.match(/\.[^./]+$/)?.[0] ?? '.ts').toLowerCase(), source: text, disabled: config.disabled }, token);
    if (!result) return empty;
    if (result.invalid) onSkip(result.invalid);
    if (result.limited) onSkip('only the first 250 findings were retained');
    const position = offsets(text);
    const file = vs.workspace.asRelativePath(uri, true);
    const content = hash(text);
    const createEntry = (finding: Finding): Entry => {
      const identity = JSON.stringify([uri.toString(), finding.id, finding.start, finding.end,
        text.slice(finding.start, finding.end)]);
      return {
        uri, file, finding, location: new vs.Range(position(finding.start), position(finding.end)),
        fingerprint: hash(identity), key: content
      };
    };
    const entries = result.findings.map(createEntry);
    if (!alreadyAllowed || !vs.workspace.getConfiguration(namespace, uri).get('projectAnalysis', false) || !result.module) {
      return { uri, document, version, entries };
    }
    const projectEntries = new Map<number, { module?: Entry; exposure?: Entry }>();
    for (const [index, member] of result.module.exports.entries()) {
      projectEntries.set(member.start, {
        module: index === 0 ? createEntry(finding(projectRules[0], member.start, member.end)) : undefined,
        exposure: createEntry(finding(projectRules[1], member.start, member.end))
      });
    }
    return { uri, document, version, entries, module: result.module, projectEntries };
  }

  async function run(scan: Scan): Promise<void> {
    if (disposed || !vs.workspace.isTrusted) {
      if (scan.interactive) void vs.window.showWarningMessage(title + ' requires a trusted workspace.');
      return;
    }
    active?.cancel();
    const cancel = new vs.CancellationTokenSource();
    active = cancel;
    dashboard.progress = 'Scanning…';
    dashboard.refresh();
    const started = Date.now();
    let checked = 0;
    let skipped = 0;
    let limited = false;
    let findingCount = 0;
    let traversalFailed = false;
    const results = new Map<string, Snapshot>();
    const note = (uri: vs.Uri, reason: unknown) => {
      skipped++;
      output.appendLine(`${vs.workspace.asRelativePath(uri, true)} · ${reason instanceof Error ? reason.message : String(reason)}`);
    };
    const one = async (uri: vs.Uri, config: Settings, trustedPath: boolean) => {
      const key = uri.toString();
      if (cancel.token.isCancellationRequested || results.has(key)) return;
      checked++;
      try {
        const snapshot = await analyzeUri(uri, config, cancel.token, trustedPath, reason => note(uri, reason));
        const remaining = Math.max(0, 10000 - findingCount);
        if (snapshot.entries.length > remaining) { snapshot.entries.length = remaining; limited = true; }
        findingCount += snapshot.entries.length;
        results.set(key, snapshot);
      }
      catch (error) {
        if (!cancel.token.isCancellationRequested) note(uri, error);
      }
      if (active === cancel && checked % 25 === 0) {
        dashboard.progress = `Scanning · ${checked} files…`;
        dashboard.refresh();
      }
    };
    const execute = async (_progress?: vs.Progress<{ message?: string }>, token?: vs.CancellationToken) => {
      const cancellation = token?.onCancellationRequested(() => cancel.cancel());
      try {
        if ('files' in scan) {
          for (const uri of scan.files) await one(uri, settings(namespace, uri), false);
        } else {
          for (const folder of scan.folders) {
            if (cancel.token.isCancellationRequested) break;
            const config = settings(namespace, folder);
            let total = 0;
            try {
              for await (const uri of workspaceFiles(folder, config, cancel.token, (uri, error) => {
                traversalFailed = true;
                note(uri, error);
              })) {
                if (total >= config.maxFiles || findingCount >= 10000) { limited = true; break; }
                total++;
                await one(uri, config, true);
                if (checked % 25 === 0) _progress?.report({ message: `${checked} files` });
              }
            } catch (error) { traversalFailed = true; note(folder, error); }
          }
        }
        if (cancel.token.isCancellationRequested || disposed) return;
        if ('folders' in scan && !limited && !traversalFailed) {
          for (const snapshot of snapshots.values()) {
            if (scan.folders.some(folder => inside(folder, snapshot.uri)) && !results.has(snapshot.uri.toString())) clear(snapshot.uri);
          }
        }
        if ('folders' in scan && projectRules.length) {
          invalidateProject();
          const full = scan.label === 'Workspace';
          if (full && !skipped && !limited && ![...results.values()].some(item =>
            item.document && (item.document.isClosed || item.version !== item.document.version))) {
            for (const folder of scan.folders) {
              const config = vs.workspace.getConfiguration(namespace, folder);
              if (!config.get('projectAnalysis', false)) continue;
              const modules = [...results.values()].filter(item => inside(folder, item.uri) && item.module);
              const byPath = new Map(modules.map(item => [item.uri.path, item]));
              const candidates = projectCandidates(modules.flatMap(item =>
                item.module ? [{ path: item.uri.path, facts: item.module }] : []));
              for (const [path, matches] of candidates) {
                const item = byPath.get(path);
                if (!item?.projectEntries) continue;
                const disabled = settings(namespace, item.uri).disabled;
                for (const match of matches) {
                  const rule = projectRules[match.index];
                  const found = item.projectEntries.get(match.start);
                  const entry = match.index === 0 ? found?.module : found?.exposure;
                  if (entry && !disabled.includes(rule.id) && findingCount < 10000) {
                    item.entries.push(entry);
                    findingCount++;
                  }
                }
              }
            }
          }
        }
        for (const snapshot of results.values()) {
          if (snapshot.document && (snapshot.document.isClosed || snapshot.version !== snapshot.document.version)) continue;
          if (!snapshot.document && vs.workspace.textDocuments.some(doc => doc.uri.toString() === snapshot.uri.toString() && doc.isDirty)) continue;
          setSnapshot({ uri: snapshot.uri, entries: snapshot.entries });
        }
      } finally { cancellation?.dispose(); }
    };
    try {
      if (scan.interactive) await vs.window.withProgress({
        location: vs.ProgressLocation.Window, title, cancellable: true
      }, execute);
      else await execute();
    } catch (error) {
      output.appendLine(String(error));
      if (scan.interactive) void vs.window.showErrorMessage(`${title}: Scan failed. See the Output panel for details.`);
    } finally {
      if (active === cancel) {
        active = undefined;
        dashboard.progress = '';
        const elapsed = Date.now() - started;
        if (scan.interactive) {
          const status = cancel.token.isCancellationRequested ? 'cancelled' : `${checked} files · ${elapsed} ms`;
          history.unshift(`${new Date().toLocaleString()} · ${scan.label} · ${status}${skipped ? ` · ${skipped} skipped` : ''}${limited ? ' · file limit reached' : ''}`);
          history.length = Math.min(history.length, 10);
        }
        publish();
        drain();
      }
      cancel.dispose();
    }
  }

  function drain() {
    if (disposed || active || !pending.size) return;
    const files = [...pending.values()];
    pending.clear();
    void run({ files, label: 'Incremental', interactive: false });
  }

  function schedule(document: vs.TextDocument, kind: 'save' | 'edit') {
    const uri = document.uri;
    if (!supported(uri)) return;
    const config = settings(namespace, uri);
    if (config.mode === 'manual' || (kind === 'edit' && config.mode !== 'edit')) return;
    const key = uri.toString();
    const previous = timers.get(key);
    if (previous) clearTimeout(previous);
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      if (document.isClosed) return;
      pending.set(key, uri);
      drain();
    }, kind === 'edit' ? config.debounceMs : 50));
  }

  command('scanWorkspace', () => {
    const folders = vs.workspace.workspaceFolders?.map(folder => folder.uri).filter(uri => uri.scheme === 'file') ?? [];
    if (folders.length) return run({ folders, label: 'Workspace', interactive: true });
    return vs.window.showInformationMessage(title + ': Open a local folder or workspace first.');
  });
  command('scanFile', () => {
    const uri = vs.window.activeTextEditor?.document.uri;
    if (uri && supported(uri)) return run({ files: [uri], label: 'Current file', interactive: true });
    return vs.window.showInformationMessage(title + ': Open a supported JavaScript or TypeScript file.');
  });
  command('scanOpen', () => run({
    files: vs.workspace.textDocuments.filter(doc => supported(doc.uri)).map(doc => doc.uri),
    label: 'Open documents', interactive: true
  }));
  command('scanFolder', async (selected?: vs.Uri) => {
    const folder = selected ?? (await vs.window.showWorkspaceFolderPick())?.uri;
    if (folder?.scheme === 'file' && vs.workspace.getWorkspaceFolder(folder)) {
      await run({ folders: [folder], label: 'Folder', interactive: true });
    }
  });
  command('cancelScan', () => { active?.cancel(); pending.clear(); });
  command('openFinding', async (entry: Entry) => {
    try {
      const editor = await vs.window.showTextDocument(entry.uri);
      const range = editor.document.validateRange(entry.location);
      editor.selection = new vs.Selection(range.start, range.end);
      editor.revealRange(range, vs.TextEditorRevealType.InCenterIfOutsideViewport);
    } catch { void vs.window.showWarningMessage(title + ': The source file could not be opened.'); }
  });
  command('search', async () => {
    const value = await vs.window.showInputBox({ prompt: 'Match rule, title, file or category', value: dashboard.filter });
    if (value !== undefined) { dashboard.filter = value; dashboard.refresh(); }
  });
  command('filter', async () => {
    const severity = await vs.window.showQuickPick(['All priorities', 'high', 'medium', 'low'], { placeHolder: 'Priority' });
    if (!severity) return;
    const confidence = await vs.window.showQuickPick(['All confidence levels', 'confirmed', 'potential'], { placeHolder: 'Confidence' });
    if (!confidence) return;
    dashboard.severity = severity === 'All priorities' ? undefined : severity as Finding['severity'];
    dashboard.confidence = confidence === 'All confidence levels' ? undefined : confidence as Finding['confidence'];
    dashboard.refresh();
  });
  command('group', () => {
    dashboard.grouping = dashboard.grouping === 'file' ? 'category' : 'file';
    dashboard.refresh();
  });
  command('exportReport', async () => {
    const format = await vs.window.showQuickPick(['json', 'md', 'csv', 'sarif'] as const, { placeHolder: 'Report format' });
    if (!format) return;
    const uri = await vs.window.showSaveDialog({
      defaultUri: vs.workspace.workspaceFolders?.[0] && vs.Uri.joinPath(vs.workspace.workspaceFolders[0].uri, `${namespace}.${format}`),
      filters: { Report: [format] }
    });
    if (!uri) return;
    try { await vs.workspace.fs.writeFile(uri, new TextEncoder().encode(report(format as 'json' | 'md' | 'csv' | 'sarif', dashboard.entries, [...rules, ...projectRules], title))); }
    catch (error) { void vs.window.showErrorMessage(`${title}: Report could not be saved. ${String(error)}`); }
  });
  command('ignoreFinding', async (entry: Entry) => {
    if (!entry) return;
    storedIgnores.add(entry.fingerprint);
    await context.workspaceState.update('ignoredFindings', [...storedIgnores]);
    const snapshot = snapshots.get(entry.uri.toString());
    if (snapshot) setSnapshot(snapshot);
    publish();
  });
  command('resetIgnored', async () => {
    storedIgnores.clear();
    await context.workspaceState.update('ignoredFindings', []);
    for (const snapshot of snapshots.values()) setSnapshot(snapshot);
    publish();
  });
  command('disableRule', async (entry: Entry) => {
    if (!entry) return;
    const config = vs.workspace.getConfiguration(namespace, entry.uri);
    const activeSettings = settings(namespace, entry.uri);
    try {
      await config.update('disabledRules', [...new Set([...activeSettings.disabled, entry.finding.id])],
        vs.workspace.getWorkspaceFolder(entry.uri) ? vs.ConfigurationTarget.WorkspaceFolder : vs.ConfigurationTarget.Global);
    } catch (error) { void vs.window.showErrorMessage(`${title}: Cannot disable rule. ${String(error)}`); }
  });

  async function applySafe(entries: Entry[]) {
    if (!vs.workspace.isTrusted || !entries.length) return;
    const documents = new Map<string, vs.TextDocument>();
    const edit = new vs.WorkspaceEdit();
    const previews: string[] = [];
    for (const entry of entries) {
      const key = entry.uri.toString();
      const document = documents.get(key) ?? await vs.workspace.openTextDocument(entry.uri);
      documents.set(key, document);
      const removal = entry.finding.removal;
      if (!removal || hash(document.getText()) !== entry.key) {
        void vs.window.showWarningMessage(title + ': The source changed. Scan again before applying edits.');
        return;
      }
      const range = new vs.Range(document.positionAt(removal.start), document.positionAt(removal.end));
      edit.delete(entry.uri, range);
      previews.push(`${entry.file}:${range.start.line + 1}\n${document.getText(range)}`);
    }
    const preview = await vs.workspace.openTextDocument({ language: 'plaintext', content: previews.join('\n\n') });
    await vs.window.showTextDocument(preview, { preview: true });
    const choice = await vs.window.showWarningMessage(`Remove ${entries.length} declaration(s)?`,
      { modal: true, detail: 'Review the declarations in the preview. Use editor Undo to restore the edits.' }, 'Apply edits');
    if (choice !== 'Apply edits') return;
    if (entries.some(entry => hash(documents.get(entry.uri.toString())?.getText() ?? '') !== entry.key)) {
      void vs.window.showWarningMessage(title + ': The source changed while the preview was open.');
      return;
    }
    if (await vs.workspace.applyEdit(edit)) {
      await run({ files: [...documents.values()].map(doc => doc.uri), label: 'After edits', interactive: false });
    } else void vs.window.showWarningMessage(title + ': VS Code could not apply the edits.');
  }

  if (product.safeRemoval) {
    command('previewRemoval', (entry: Entry) => applySafe([entry]));
    command('removeSelected', async () => {
      const choices = dashboard.entries.filter(entry => entry.finding.removal).map(entry => ({
        label: entry.finding.title, description: `${entry.file}:${entry.location.start.line + 1}`, entry
      }));
      const selected = await vs.window.showQuickPick(choices, { canPickMany: true, placeHolder: 'Select declarations to preview' });
      if (selected) await applySafe(selected.map(choice => choice.entry));
    });
    context.subscriptions.push(vs.languages.registerCodeActionsProvider({
      scheme: 'file', pattern: '**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'
    }, {
      provideCodeActions(document, range) {
        const snapshot = snapshots.get(document.uri.toString());
        if (!snapshot) return [];
        return visibleEntries(snapshot).filter(entry => entry.location.intersection(range)).flatMap(entry => {
          const ignore = new vs.CodeAction('Ignore this finding', vs.CodeActionKind.QuickFix);
          ignore.command = { command: namespace + '.ignoreFinding', title: ignore.title, arguments: [entry] };
          if (!entry.finding.removal) return [ignore];
          const remove = new vs.CodeAction('Preview unused literal declaration removal', vs.CodeActionKind.QuickFix);
          remove.command = { command: namespace + '.previewRemoval', title: remove.title, arguments: [entry] };
          return [remove, ignore];
        });
      }
    }, { providedCodeActionKinds: [vs.CodeActionKind.QuickFix] }));
  }

  context.subscriptions.push(
    vs.workspace.onDidSaveTextDocument(document => schedule(document, 'save')),
    vs.workspace.onDidChangeTextDocument(event => {
      if (!event.contentChanges.length || !supported(event.document.uri)) return;
      const hadProject = projectRules.length > 0 && dashboard.entries.some(entry => entry.finding.category === 'Project references');
      const hadFile = snapshots.has(event.document.uri.toString());
      if (hadProject) invalidateProject();
      if (hadFile) clear(event.document.uri);
      if (hadProject || hadFile) publish();
      schedule(event.document, 'edit');
    }),
    vs.window.onDidChangeVisibleTextEditors(decorate),
    vs.workspace.onDidDeleteFiles(event => {
      invalidateProject();
      for (const snapshot of snapshots.values()) if (event.files.some(uri => inside(uri, snapshot.uri))) clear(snapshot.uri);
      publish();
    }),
    vs.workspace.onDidRenameFiles(event => {
      invalidateProject();
      for (const snapshot of snapshots.values()) if (event.files.some(change => inside(change.oldUri, snapshot.uri))) clear(snapshot.uri);
      publish();
    }),
    vs.workspace.onDidChangeWorkspaceFolders(event => {
      active?.cancel();
      for (const snapshot of snapshots.values()) if (event.removed.some(folder => inside(folder.uri, snapshot.uri))) clear(snapshot.uri);
      publish();
    }),
    vs.workspace.onDidChangeConfiguration(event => {
      if (!event.affectsConfiguration(namespace)) return;
      active?.cancel();
      diagnostics.clear();
      snapshots.clear();
      publish();
    })
  );
}
