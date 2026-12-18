const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const Module = require('node:module');
const { EventEmitter } = require('node:events');

class Uri {
  constructor(file) {
    this.url = pathToFileURL(path.resolve(file));
    this.fsPath = fileURLToPath(this.url);
    this.path = decodeURIComponent(this.url.pathname);
    this.scheme = 'file';
    this.authority = this.url.host;
  }
  static joinPath(parent, ...segments) { return new Uri(path.join(parent.fsPath, ...segments)); }
  static parse(url) { return { toString: () => url }; }
  toString() { return this.url.href; }
}
class Emitter {
  constructor() {
    this.events = new EventEmitter();
    this.event = listener => {
      this.events.on('event', listener);
      return { dispose: () => this.events.off('event', listener) };
    };
  }
  fire(value) { this.events.emit('event', value); }
  dispose() { this.events.removeAllListeners(); }
}
class CancellationTokenSource {
  constructor() {
    this.events = new Emitter();
    this.token = { isCancellationRequested: false, onCancellationRequested: this.events.event };
  }
  cancel() {
    if (!this.token.isCancellationRequested) {
      this.token.isCancellationRequested = true;
      this.events.fire();
    }
  }
  dispose() { this.events.dispose(); }
}
class FileSystemError extends Error {}
const convertError = error => {
  const next = new FileSystemError(error.message);
  next.code = error.code === 'ENOENT' ? 'FileNotFound' : error.code;
  throw next;
};
const type = entry => entry.isSymbolicLink() ? 64 : entry.isDirectory() ? 2 : entry.isFile() ? 1 : 0;
class Position {
  constructor(line, character) { Object.assign(this, { line, character }); }
}
class Range {
  constructor(start, end) { Object.assign(this, { start, end }); }
}

function host(project, rootPaths, workspaceSettings = {}) {
  const roots = rootPaths.map(file => ({ uri: new Uri(file) }));
  const findings = new Map();
  const commands = new Map();
  const errors = [];
  const state = new Map();
  const context = {
    subscriptions: [],
    workspaceState: { get: (key, fallback) => state.get(key) ?? fallback, update: async (key, value) => state.set(key, value) }
  };
  const disposable = (...args) => ({ dispose() {} });
  const change = new Emitter();
  const save = new Emitter();
  const configure = new Emitter();
  const getFolder = uri => roots.filter(root => uri.path === root.uri.path || uri.path.startsWith(root.uri.path + '/'))
    .sort((a, b) => b.uri.path.length - a.uri.path.length)[0];
  const api = {
    Uri, EventEmitter: Emitter, CancellationTokenSource, Position, Range, FileSystemError,
    FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
    ThemeColor: class {}, OverviewRulerLane: { Right: 4 }, ProgressLocation: { Window: 10 },
    DiagnosticSeverity: { Hint: 3, Warning: 1 }, DiagnosticTag: { Unnecessary: 1 },
    Diagnostic: class { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } },
    window: {
      createTextEditorDecorationType: disposable,
      createOutputChannel: () => ({ ...disposable(), appendLine: line => errors.push(line) }),
      createTreeView: disposable, visibleTextEditors: [],
      withProgress: (_options, fn) => fn({ report() {} }, new CancellationTokenSource().token),
      onDidChangeVisibleTextEditors: disposable
    },
    languages: {
      createDiagnosticCollection: () => ({
        set: (uri, values) => findings.set(uri.toString(), values), delete: uri => findings.delete(uri.toString()),
        clear: () => findings.clear(), dispose() {}
      }),
      registerCodeActionsProvider: disposable
    },
    CodeActionKind: { QuickFix: {} },
    commands: { registerCommand: (name, callback) => { commands.set(name, callback); return disposable(); } },
    workspace: {
      isTrusted: true, workspaceFolders: roots, textDocuments: [], getWorkspaceFolder: getFolder,
      asRelativePath: uri => path.relative(getFolder(uri)?.uri.fsPath ?? path.dirname(uri.fsPath), uri.fsPath),
      getConfiguration: (_namespace, uri) => ({
        get: (key, fallback) => {
          const root = uri && getFolder(uri)?.uri.fsPath;
          return (root && workspaceSettings[root]?.[key]) ?? workspaceSettings[key] ?? fallback;
        }
      }),
      fs: {
        stat: async uri => fs.lstat(uri.fsPath).then(stat => ({ type: type(stat), size: stat.size }), convertError),
        readDirectory: async uri => fs.readdir(uri.fsPath, { withFileTypes: true }).then(rows => rows.map(row => [row.name, type(row)]), convertError),
        readFile: uri => fs.readFile(uri.fsPath).catch(convertError)
      },
      onDidSaveTextDocument: save.event, onDidChangeTextDocument: change.event,
      onDidChangeConfiguration: configure.event, onDidDeleteFiles: disposable, onDidRenameFiles: disposable,
      onDidChangeWorkspaceFolders: disposable
    }
  };
  const entry = path.join(project, 'dist', 'extension.js');
  for (const file of Object.keys(require.cache)) {
    if (file.startsWith(path.join(project, "dist") + path.sep)) delete require.cache[file];
  }
  const fromProject = require('node:module').createRequire(entry);
  const original = Module._load;
  Module._load = function(name, parent, isMain) {
    return name === 'vscode' ? api : original.call(this, name, parent, isMain);
  };
  try { fromProject(entry).activate(context); }
  finally { Module._load = original; }
  const pkg = require(path.join(project, 'package.json'));
  const namespace = pkg.name === 'dead-code-detector' ? 'deadCodeDetector' : 'performanceRadar';
  return {
    api, commands, findings, errors, roots, change, save, configure, Uri,
    run: (name, ...args) => commands.get(namespace + '.' + name)(...args),
    dispose: () => context.subscriptions.slice().reverse().forEach(item => item.dispose())
  };
}

module.exports = { host };
