const { createWriteStream } = require('node:fs');
const { mkdir, mkdtemp, rm, appendFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { spawnSync } = require('node:child_process');

async function main() {
  const win = process.platform === 'win32';
  const mac = process.platform === 'darwin';
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const artifact = win ? `win32-${arch}-archive` : mac ? `darwin-${arch}` : `linux-${arch}`;
  const version = process.env.VSCODE_VERSION || '1.100.0';
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Specify a VS Code version with three numeric components.');
  const archive = await mkdtemp(join(tmpdir(), 'vs-code-download-'));
  const dest = resolve('.test-vscode');
  try {
    await mkdir(dest, { recursive: true });
    const file = join(archive, win || mac ? 'editor.zip' : 'editor.tgz');
    const response = await fetch(`https://update.code.visualstudio.com/${version}/${artifact}/stable`, {
      signal: AbortSignal.timeout(180000)
    });
    if (!response.ok || !response.body) throw Error(`Editor download returned HTTP ${response.status}`);
    await pipeline(response.body, createWriteStream(file));
    const args = win || mac ? (win ? ['-xf', file, '-C', dest] : ['-q', file, '-d', dest]) :
      ['-xzf', file, '-C', dest, '--strip-components=1'];
    const result = spawnSync(mac ? 'unzip' : 'tar', args, { stdio: 'inherit' });
    if (result.status !== 0) throw result.error ?? Error('Could not extract VS Code.');
    const executable = join(dest, win ? 'Code.exe' : mac ? 'Visual Studio Code.app/Contents/MacOS/Electron' : 'code');
    if (process.env.GITHUB_ENV) await appendFile(process.env.GITHUB_ENV, `VSCODE_CLI=${executable}\n`);
    console.log(executable);
  } finally {
    await rm(archive, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
