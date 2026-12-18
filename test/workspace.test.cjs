const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, rm, symlink } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const test = require('node:test');
const { host } = require('./host.cjs');
const dead = require('../package.json').name === 'dead-code-detector';

const fixture = dead ? 'export function f() { const unused = 1; return; log(); }' :
  'export async function request(urls) { for (const url of urls) await fetch(url); }';
const expected = dead ? ['DC001', 'DC002'] : ['PR007'];

test('multi-root scan uses unsaved text, scopes settings, respects ignores and can be cancelled', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'analysis workspace '));
  const a = join(tmp, 'a café');
  const b = join(tmp, 'b');
  const statuses = { [b]: { disabledRules: expected }, maxFiles: 50 };
  let editor;
  try {
    await Promise.all([mkdir(join(a, 'ignored'), { recursive: true }), mkdir(join(b, 'node_modules'), { recursive: true })]);
    const files = [
      [join(a, '.gitignore'), 'ignored/\n'],
      [join(a, '測試.ts'), fixture],
      [join(a, 'visible reference.ts'), dead ? 'export const referenced = 1;' : 'export const referenced = 1;'],
      [join(a, 'ignored', 'wanted.ts'), fixture],
      [join(a, 'auto.generated.ts'), fixture],
      [join(a, 'generated-marked.ts'), '// @generated\n' + fixture],
      [join(a, 'broken.ts'), 'const x = ('],
      [join(b, 'duplicate name.ts'), fixture],
      [join(b, 'node_modules', 'ignored.ts'), fixture],
      [join(b, 'oversize.ts'), ' '.repeat(513000) + fixture]
    ];
    await Promise.all(files.map(([file, source]) => writeFile(file, source)));
    if (process.platform !== 'win32') await symlink(join(a, 'ignored'), join(a, 'linked'), 'dir');
    editor = host(resolve(__dirname, '..'), [a, b], statuses);
    const uri = file => new editor.Uri(file);
    const findings = file => (editor.findings.get(uri(file).toString()) ?? [])
      .map(entry => typeof entry.code === 'object' ? entry.code.value : entry.code).sort();
    await editor.run('scanWorkspace');
    const target = join(a, '測試.ts');
    assert.deepEqual(findings(target), expected);
    for (const [file] of files.filter(([file]) => file !== target)) assert.deepEqual(findings(file), []);
    assert.deepEqual(findings(join(a, 'linked', 'wanted.ts')), []);
    assert.ok(editor.errors.some(line => /exceeds size limit/.test(line)));
    assert.ok(editor.errors.some(line => /broken.ts/.test(line)));
    const cancelled = editor.run('scanWorkspace');
    editor.run('cancelScan');
    await cancelled;
    assert.deepEqual(findings(target), expected);
    const document = { uri: uri(target), version: 1, isClosed: false, isDirty: true, getText: () => 'export {};' };
    editor.api.workspace.textDocuments.push(document);
    editor.change.fire({ document, contentChanges: [{}] });
    await editor.run('scanOpen');
    assert.deepEqual(findings(target), []);
    await editor.run('scanFolder', uri(join(a, 'ignored')));
    assert.deepEqual(findings(join(a, 'ignored', 'wanted.ts')), []);
  } finally {
    editor?.dispose();
    await rm(tmp, { recursive: true, force: true });
  }
});
