const assert = require('node:assert/strict');
const test = require('node:test');
const { Worker } = require('node:worker_threads');
const { join } = require('node:path');
const { ignored, ignoreRules } = require('../dist/ignore');
const { report } = require('../dist/report');
const { analyze } = require('../dist/analyzer');

test('gitignore anchors, negation, escapes, directories and globstars', () => {
  const rules = ignoreRules('/root.js\n*.ts\n!keep.ts\nlogs/\nassets/**/bundle?.js\n\\#scratch.js\n');
  const match = (value, directory = false) => ignored(value, directory, rules);
  assert.equal(match('root.js'), true);
  assert.equal(match('other/root.js'), false);
  assert.equal(match('unicode/測試.ts'), true);
  assert.equal(match('folder with spaces/keep.ts'), false);
  assert.equal(match('nested/logs', true), true);
  assert.equal(match('logs'), false);
  assert.equal(match('assets/bundle1.js'), true);
  assert.equal(match('assets/a/b/bundle1.js'), true);
  assert.equal(match('#scratch.js'), true);
  assert.equal(match('assets/x/bundle10.js'), false);
});

test('parser failures, empty input and filename portability', () => {
  for (const file of ['/folder one/測試.ts', 'C:/files one/café.tsx']) {
    assert.deepEqual(analyze(file, '').findings, []);
    assert.ok(analyze(file, 'const q = (').invalid);
  }
});

test('worker communicates findings and can terminate independently', async () => {
  const worker = new Worker(join(__dirname, '../dist/worker.js'));
  const response = new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
  worker.postMessage({ file: '/scan.ts', source: 'export {};', disabled: [] });
  try { assert.deepEqual((await response).result.findings, []); }
  finally { await worker.terminate(); }
});

test('termination interrupts a lengthy worker operation', async () => {
  const worker = new Worker(join(__dirname, '../dist/worker.js'));
  const ready = new Promise(resolve => worker.once('online', resolve));
  await ready;
  let replied = false;
  worker.on('message', () => { replied = true; });
  worker.postMessage({ file: '/large.ts', source: 'export {};\n' + 'for (const x of xs) { xs.find(a => a === x); }\n'.repeat(30000), disabled: [] });
  await worker.terminate();
  assert.equal(replied, false);
});

test('reports escape spreadsheet formulas and include SARIF rule metadata', () => {
  const rules = require('../dist/analyzer').rules;
  const point = { line: 0, character: 1 };
  const entries = [{
    file: '=SUM(1,2).ts', finding: rules[0], uri: { toString: () => 'file:///foo.ts' },
    location: { start: point, end: point }
  }];
  assert.match(report('csv', entries, rules, 'Test'), /"'=SUM\(1,2\).ts"/);
  assert.equal(JSON.parse(report('json', entries, rules, 'Test')).findings[0].line, 1);
  assert.equal(JSON.parse(report('sarif', entries, rules, 'Test')).runs[0].results[0].ruleId, rules[0].id);
  assert.match(report('md', entries, rules, 'Test'), /## /);
});
