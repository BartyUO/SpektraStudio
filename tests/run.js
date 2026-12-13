// Runs all tests: node tests/run.js   (exit code 1 when anything fails)
const { spawnSync } = require('child_process'), fs = require('fs'), path = require('path');
const dir = __dirname, root = path.join(dir, '..');
const jobs = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort().map((f) => [f, [path.join(dir, f)]]);
jobs.push(['i18n-check', [path.join(root, 'tools', 'i18n-check.js'), '--strict']]);
// syntax of every JS file of the app
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
let failed = 0;
const bad = walk(path.join(root, 'js')).filter((f) => spawnSync(process.execPath, ['--check', f]).status !== 0);
console.log(`${bad.length ? 'FAIL' : 'OK  '} syntax of ${walk(path.join(root, 'js')).length} files${bad.length ? ': ' + bad.join(', ') : ''}`);
if (bad.length) failed++;
for (const [name, args] of jobs) {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  const out = (r.stdout || '') + (r.stderr || '');
  const fl = out.split(/\r?\n/).filter((l) => /^FAIL/.test(l));
  console.log(`${r.status === 0 ? 'OK  ' : 'FAIL'} ${name}${r.status === 0 ? '' : '\n' + (fl.length ? fl.join('\n') : out.slice(-1500))}`);
  if (r.status !== 0) failed++;
}
console.log(failed ? `\n${failed} test group(s) failed` : '\nALL OK');
process.exitCode = failed ? 1 : 0;
