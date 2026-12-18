const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const project = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-analysis-'));
const write = (file, contents) => fs.writeFileSync(path.join(tmp, file), contents);
const namespace = require('../package.json').name === 'dead-code-detector' ? 'deadCodeDetector' : 'performanceRadar';
const source = namespace === 'deadCodeDetector'
  ? 'export function run() { const unused = 1; return; throw Error(); }'
  : 'export async function run(urls) { for (const url of urls) { await fetch(url); } }';
try {
  for (const folder of ['root one', 'root two', 'root one/node_modules', 'root one/ignored']) {
    fs.mkdirSync(path.join(tmp, folder));
  }
  write('root one/café file.ts', source);
  write('root two/測試.ts', source);
  write('root one/node_modules/generated.ts', source);
  write('root one/ignored/skip.ts', source);
  write('root one/auto.generated.ts', source);
  write('root one/empty.ts', '');
  write('root one/invalid.ts', 'const x = (');
  write('root one/large.ts', ' '.repeat(520000) + source);
  write('root one/.gitignore', 'ignored/\n');
  write('test.code-workspace', JSON.stringify({
    folders: [{ path: 'root one' }, { path: 'root two' }], settings: { [namespace + '.mode']: 'manual', 'telemetry.telemetryLevel': 'off' }
  }));
  const marker = path.join(tmp, 'extension-host-passed');
  const windows = process.platform === 'win32';
  const cli = process.env.VSCODE_CLI || (windows ? 'code.cmd' : 'code');
  // Run the desktop extension host using an isolated user-data directory.
  const result = spawnSync(cli, [
    '--new-window', '--skip-welcome', '--disable-workspace-trust',
    '--user-data-dir', path.join(tmp, 'user'), '--extensions-dir', path.join(tmp, 'extensions'),
    '--extensionDevelopmentPath=' + project, '--extensionTestsPath=' + path.join(project, 'test', 'extension-host.cjs'),
    '--wait', path.join(tmp, 'test.code-workspace')
  ], {
    env: { ...process.env, VSCODE_ANALYSIS_TEST_RESULT: marker },
    stdio: 'inherit', shell: windows && cli.toLowerCase().endsWith('.cmd'), timeout: 180000, windowsHide: true
  });
  if (result.error) throw result.error;
  if (result.status !== 0 || !fs.existsSync(marker)) {
    throw new Error(`The desktop extension-host test did not finish successfully (exit ${result.status}).`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}
