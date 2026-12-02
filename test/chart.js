'use strict';
// Checks the Helm chart's packed copy of the game:
//  1. chart/palm-heat/app matches the source (run scripts/sync-chart.sh if not)
//  2. every file maps to a legal ConfigMap key and the ConfigMap fits in 1 MiB
//  3. the game starts and plays from a kubelet-style ConfigMap mount
//     (timestamped dir + ..data symlink + top-level symlinks)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const app = path.join(root, 'chart', 'palm-heat', 'app');

function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  });
}
const files = walk(app).sort();

for (const f of files) {
  const src = path.join(root, f);
  assert(fs.existsSync(src), `${f} is in the chart but not in the repo`);
  assert(fs.readFileSync(src).equals(fs.readFileSync(path.join(app, f))), `${f} is out of date: run scripts/sync-chart.sh`);
}
for (const dir of ['server', 'public']) {
  for (const f of walk(path.join(root, dir))) assert(files.includes(`${dir}/${f}`), `${dir}/${f} missing from chart: run scripts/sync-chart.sh`);
}

// Same mapping as the "palm-heat.fileKey" helper.
const key = (f) => f.replace(/\//g, '__');
let bytes = 0;
for (const f of files) {
  const k = key(f);
  assert(/^[-._a-zA-Z0-9]+$/.test(k) && k.length <= 253, `bad ConfigMap key ${k}`);
  bytes += k.length + Buffer.from(fs.readFileSync(path.join(app, f))).toString('base64').length;
}
assert(new Set(files.map(key)).size === files.length, 'two files map to the same key');
assert(bytes < 1024 * 1024 * 0.9, `ConfigMap would be ${bytes} bytes, too close to the 1 MiB limit`);
console.log(`chart: ${files.length} files, ConfigMap ~${Math.round(bytes / 1024)} KiB`);

// Build the mount the way kubelet does, from base64 round-tripped data.
const mnt = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-cm-'));
const ts = path.join(mnt, '..2026_12_01_00_00_00.000000001');
for (const f of files) {
  const data = Buffer.from(Buffer.from(fs.readFileSync(path.join(app, f))).toString('base64'), 'base64');
  fs.mkdirSync(path.dirname(path.join(ts, f)), { recursive: true });
  fs.writeFileSync(path.join(ts, f), data, { mode: 0o444 });
}
fs.symlinkSync(path.basename(ts), path.join(mnt, '..data'));
for (const top of new Set(files.map((f) => f.split('/')[0]))) fs.symlinkSync(path.join('..data', top), path.join(mnt, top));

execFileSync(process.execPath, [path.join(__dirname, 'smoke.js')], {
  env: { ...process.env, SERVER_ENTRY: path.join(mnt, 'server', 'index.js') }, stdio: 'inherit',
  cwd: os.tmpdir(), // nothing from the repo on the module path
});
fs.rmSync(mnt, { recursive: true, force: true });
console.log('chart ok');
