const { mkdtemp, mkdir, writeFile, readFile, rm } = require('node:fs/promises');
const { tmpdir, cpus, totalmem, platform, release, arch } = require('node:os');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { host } = require('../test/host.cjs');
const { name } = require('../package.json');

const project = resolve(__dirname, '..');
const sizes = [30, 300, 1500];
const samples = 3;
const tick = () => new Promise(resolve => setImmediate(resolve));
const elapsed = start => performance.now() - start;
const mb = bytes => bytes / 1024 ** 2;
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function fixture(index) {
  return `export interface Row { id: number; amount: number }
export const dataset = ${index};
export function total(ids: readonly number[], rows: Row[]) {
  const unusedLabel = "subtotal";
  let sum = 0;
  for (const id of ids) {
    const row = rows.find(item => item.id === id);
    if (row) sum += row.amount;
  }
  return sum;
  throw Error("closed");
}
export async function refresh(paths: string[]) {
  const results = [];
  for (const path of paths) {
    results.push(await fetch(path));
  }
  return results;
}
`;
}

async function main() {
  const tmp = await mkdtemp(join(tmpdir(), 'analysis benchmarks '));
  console.log(JSON.stringify({
    name, environment: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model,
      memoryMiB: Math.round(mb(totalmem())), node: process.version }, samples
  }));
  try {
    for (const size of sizes) {
      const root = join(tmp, String(size));
      let bytes = 0;
      for (let i = 0; i < size; i++) {
        const folder = join(root, 'packages', String(Math.floor(i / 25)), 'src');
        await mkdir(folder, { recursive: true });
        const source = fixture(i);
        bytes += Buffer.byteLength(source);
        await writeFile(join(folder, `service ${i}.ts`), source);
      }
      const measured = [];
      for (let sample = 0; sample < samples; sample++) {
        const resultFile = join(tmp, `result-${size}-${sample}.json`);
        const child = spawnSync(process.execPath, [__filename, '--sample', root, String(size), resultFile], {
          stdio: 'inherit', timeout: 120000
        });
        if (child.error || child.status !== 0) throw child.error ?? Error('Benchmark sample failed.');
        measured.push(JSON.parse(await readFile(resultFile, 'utf8')));
      }
      const medians = Object.fromEntries(Object.keys(measured[0]).map(key =>
        [key, Number(median(measured.map(record => record[key])).toFixed(2))]));
      console.log(JSON.stringify({ files: size, bytes, medians }));
    }
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

async function sample(root, size) {
  const initial = performance.now();
  const app = host(project, [root], { mode: 'manual' });
  const activationMs = elapsed(initial);
  const base = process.memoryUsage.rss();
  let peak = base;
  const memory = setInterval(() => { peak = Math.max(peak, process.memoryUsage.rss()); }, 10);
  try {
    const start = performance.now();
    await app.run('scanWorkspace');
    const scanMs = elapsed(start);
    peak = Math.max(peak, process.memoryUsage.rss());
    const findings = [...app.findings.values()].reduce((sum, values) => sum + values.length, 0);
    const uri = new app.Uri(join(root, 'packages', String(Math.floor((size - 1) / 25)), 'src', `service ${size - 1}.ts`));
    const hit = performance.now();
    await app.run('scanFolder', new app.Uri(join(root, 'packages', String(Math.floor((size - 1) / 25)), 'src')));
    const warmFolderMs = elapsed(hit);
    const document = { uri, version: 1, isClosed: false, isDirty: true,
      getText: () => fixture(size - 1) + '// incremental change\n' };
    app.api.workspace.textDocuments.push(document);
    const changed = performance.now();
    await app.run('scanOpen');
    const changedFileMs = elapsed(changed);
    const cancelled = app.run('scanWorkspace');
    await tick();
    const stop = performance.now();
    app.run('cancelScan');
    await cancelled;
    return { activationMs, scanMs, warmFolderMs, changedFileMs, cancellationMs: elapsed(stop),
      peakRssMiB: mb(peak), rssIncreaseMiB: mb(peak - base), findings };
  } finally {
    clearInterval(memory);
    app.dispose();
    await tick();
  }
}

const mode = process.argv[2] === '--sample'
  ? sample(process.argv[3], Number(process.argv[4])).then(result => writeFile(process.argv[5], JSON.stringify(result)))
  : main();
mode.catch(error => { console.error(error); process.exitCode = 1; });
