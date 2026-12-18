import * as vs from 'vscode';
import { ignored, ignoreRules, IgnoreRule } from './ignore';

const fallbackFolders = new Set(['.git', '.hg', '.svn', 'node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', '.next', '.yarn', 'bower_components']);
const extension = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const generatedExtension = /(?:\.d\.[cm]?ts|\.min\.[cm]?js|\.bundle\.[cm]?js|\.generated\.[cm]?[jt]sx?)$/i;
export const supported = (uri: vs.Uri): boolean => uri.scheme === 'file' && extension.test(uri.path) && !generatedExtension.test(uri.path);

export interface Settings {
  disabled: string[];
  excludes: string[];
  maxFileBytes: number;
  maxFiles: number;
  mode: 'manual' | 'save' | 'edit';
  debounceMs: number;
}

export function settings(namespace: string, uri?: vs.Uri): Settings {
  const config = vs.workspace.getConfiguration(namespace, uri);
  function number(key: string, fallback: number, min: number, max: number) {
    const value = config.get<number>(key, fallback);
    return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.trunc(value))) : fallback;
  }
  function strings(key: string) {
    const value = config.get<unknown>(key);
    return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
  }
  const mode = config.get('mode', 'save' as Settings['mode']);
  return {
    disabled: strings('disabledRules').sort(),
    excludes: strings('exclude'),
    maxFileBytes: number('maxFileBytes', 512_000, 1024, 2_000_000),
    maxFiles: number('maxFiles', 5000, 1, 50_000),
    debounceMs: number('debounceMs', 550, 150, 5000),
    mode: mode === 'manual' || mode === 'edit' ? mode : 'save'
  };
}

interface IgnoreContext {
  path: string;
  rules: IgnoreRule[];
}

function relative(root: vs.Uri, child: vs.Uri): string | undefined {
  if (root.scheme !== child.scheme || root.authority !== child.authority) return;
  if (root.path === child.path) return '';
  const prefix = root.path.endsWith('/') ? root.path : root.path + '/';
  if (child.path.startsWith(prefix)) return child.path.slice(prefix.length);
}

async function localIgnore(folder: vs.Uri, entries?: readonly [string, vs.FileType][]): Promise<IgnoreContext> {
  const uri = vs.Uri.joinPath(folder, '.gitignore');
  try {
    const listing = entries ?? await vs.workspace.fs.readDirectory(folder);
    if (listing.find(([name]) => name === '.gitignore')?.[1] === vs.FileType.File) {
      const row = await vs.workspace.fs.stat(uri);
      if (row.type === vs.FileType.File && row.size <= 64_000) {
        const bytes = await vs.workspace.fs.readFile(uri);
        if (bytes.byteLength <= 64_000) return { path: folder.path, rules: ignoreRules(new TextDecoder().decode(bytes)) };
      }
    }
  } catch (error) {
    if (!(error instanceof vs.FileSystemError) || error.code !== 'FileNotFound') throw error;
  }
  return { path: folder.path, rules: [] };
}

function excluded(uri: vs.Uri, directory: boolean, contexts: IgnoreContext[], config: IgnoreRule[], root: vs.Uri): boolean {
  const name = uri.path.split('/').at(-1) ?? '';
  if (directory && fallbackFolders.has(name.toLowerCase())) return true;
  let gitExcluded = false;
  for (const context of contexts) {
    gitExcluded = ignored(uri.path.slice(context.path.replace(/\/$/, '').length + 1), directory, context.rules, gitExcluded);
  }
  return gitExcluded || ignored(relative(root, uri) ?? name, directory, config);
}

export async function allowed(uri: vs.Uri, configuration: Settings): Promise<boolean> {
  if (!supported(uri)) return false;
  const root = vs.workspace.getWorkspaceFolder(uri)?.uri;
  if (!root) return true;
  const path = relative(root, uri);
  if (!path) return false;
  const config = ignoreRules(configuration.excludes.join('\n'));
  const contexts: IgnoreContext[] = [];
  const parts = path.split('/');
  let cursor = root;
  for (const [index, part] of parts.entries()) {
    const listing = await vs.workspace.fs.readDirectory(cursor);
    contexts.push(await localIgnore(cursor, listing));
    const entry = listing.find(([name]) => name === part);
    if (entry && (entry[1] & vs.FileType.SymbolicLink)) return false;
    cursor = vs.Uri.joinPath(cursor, part);
    if (excluded(cursor, index < parts.length - 1, contexts, config, root)) return false;
  }
  return true;
}

export async function* workspaceFiles(folder: vs.Uri, configuration: Settings, token: vs.CancellationToken,
  onError: (uri: vs.Uri, error: unknown) => void): AsyncGenerator<vs.Uri> {
  const root = vs.workspace.getWorkspaceFolder(folder)?.uri ?? folder;
  const config = ignoreRules(configuration.excludes.join('\n'));
  const ancestors: IgnoreContext[] = [];
  let cursor = root;
  for (const part of (relative(root, folder) ?? '').split('/').filter(Boolean)) {
    if (token.isCancellationRequested) return;
    const listing = await vs.workspace.fs.readDirectory(cursor);
    ancestors.push(await localIgnore(cursor, listing));
    const entry = listing.find(([name]) => name === part);
    if (entry?.[1] !== vs.FileType.Directory) return;
    cursor = vs.Uri.joinPath(cursor, part);
    if (excluded(cursor, true, ancestors, config, root)) return;
  }
  async function* visit(current: vs.Uri, parents: IgnoreContext[], depth: number): AsyncGenerator<vs.Uri> {
    if (token.isCancellationRequested) return;
    if (depth > 128) {
      onError(current, new Error('Directory nesting exceeds the scan limit.'));
      return;
    }
    let entries: [string, vs.FileType][];
    let contexts: IgnoreContext[];
    try {
      entries = await vs.workspace.fs.readDirectory(current);
      contexts = [...parents, await localIgnore(current, entries)];
    } catch (error) {
      onError(current, error);
      return;
    }
    for (const [name, type] of entries) {
      if (token.isCancellationRequested) return;
      if (type !== vs.FileType.File && type !== vs.FileType.Directory) continue;
      const uri = vs.Uri.joinPath(current, name);
      const directory = type === vs.FileType.Directory;
      if (excluded(uri, directory, contexts, config, root)) continue;
      if (directory) yield* visit(uri, contexts, depth + 1);
      else if (supported(uri)) yield uri;
    }
  }
  if (folder.scheme === 'file') yield* visit(folder, ancestors, 0);
}

export function inside(root: vs.Uri, candidate: vs.Uri): boolean {
  return relative(root, candidate) !== undefined;
}
