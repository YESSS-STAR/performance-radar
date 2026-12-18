const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const vscode = require('vscode');
const pkg = require('../package.json');

const deadCode = pkg.name === 'dead-code-detector';
const namespace = deadCode ? 'deadCodeDetector' : 'performanceRadar';
const expected = deadCode ? ['DC001', 'DC002'] : ['PR007'];

exports.run = async () => {
  const ext = vscode.extensions.getExtension(pkg.publisher + '.' + pkg.name);
  assert.ok(ext, 'extension is discoverable');
  const start = performance.now();
  const hadActivated = ext.isActive;
  await ext.activate();
  console.log('Activation await (ms)', (performance.now() - start).toFixed(2), 'already active:', hadActivated);
  assert.ok(ext.isActive);
  const [first, second] = vscode.workspace.workspaceFolders;
  const source1 = vscode.Uri.joinPath(first.uri, 'café file.ts');
  const source2 = vscode.Uri.joinPath(second.uri, '測試.ts');
  const ids = uri => vscode.languages.getDiagnostics(uri).filter(item => item.source === pkg.displayName)
    .map(item => typeof item.code === 'object' ? item.code.value : item.code).sort();
  const scan = () => vscode.commands.executeCommand(namespace + '.scanWorkspace');
  const t = performance.now();
  await scan();
  console.log('Workspace scan (ms)', (performance.now() - t).toFixed(2));
  assert.deepEqual(ids(source1), expected);
  assert.deepEqual(ids(source2), expected);
  for (const file of ['node_modules/generated.ts', 'ignored/skip.ts', 'auto.generated.ts', 'empty.ts', 'invalid.ts', 'large.ts']) {
    assert.deepEqual(ids(vscode.Uri.joinPath(first.uri, file)), []);
  }
  const editor = await vscode.window.showTextDocument(source1);
  const current = performance.now();
  await vscode.commands.executeCommand(namespace + '.scanFile');
  console.log('Cached current file scan (ms)', (performance.now() - current).toFixed(2));
  const cancelled = scan();
  const c = performance.now();
  await vscode.commands.executeCommand(namespace + '.cancelScan');
  await cancelled;
  console.log('Cancelled scan settled (ms)', (performance.now() - c).toFixed(2));
  assert.deepEqual(ids(source1), expected);
  const config = vscode.workspace.getConfiguration(namespace, source1);
  await config.update('disabledRules', expected, vscode.ConfigurationTarget.WorkspaceFolder);
  await scan();
  assert.deepEqual(ids(source1), []);
  assert.deepEqual(ids(source2), expected);
  await editor.edit(builder => builder.insert(new vscode.Position(0, 0), '// a changed buffer\n'));
  await config.update('disabledRules', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
  await vscode.commands.executeCommand(namespace + '.scanFile');
  assert.deepEqual(ids(source1), expected);
  require('node:fs').writeFileSync(process.env.VSCODE_ANALYSIS_TEST_RESULT, 'passed\n');
  console.log('Extension-host integration assertions passed');
};
