const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dotfiles-skills-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'home');
  const script = path.join(repo, 'scripts/agent-skills.cjs');
  const skills = path.join(repo, 'agents/.agents/skills');
  fs.mkdirSync(skills, { recursive: true });
  fs.mkdirSync(path.dirname(script));
  fs.copyFileSync(path.join(__dirname, '../scripts/agent-skills.cjs'), script);
  const source = { sha: 'a'.repeat(40), directory: 'skills', skills: ['example'] };
  const catalogue = { name: 'test-marketplace', plugins: { first: { repo: 'owner/repo', sources: [source] } } };
  function run(...args) {
    fs.writeFileSync(path.join(repo, 'agent-skills.json'), JSON.stringify(catalogue));
    return spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8', env: { ...process.env, HOME: home },
    });
  }
  return { root, home, skills, catalogue, source, run };
}

test('rejects moving pins, paths that escape the source, and duplicate skills', t => {
  const { run, source, catalogue } = fixture(t);
  source.sha = 'main';
  assert.match(run('list').stderr, /full commit SHA/);

  source.sha = 'a'.repeat(40);
  source.directory = 'skills/../plugins';
  assert.match(run('list').stderr, /Invalid source directory/);

  source.directory = 'skills';
  catalogue.plugins.second = catalogue.plugins.first;
  assert.match(run('list').stderr, /duplicate or ambiguous skill: example/);
});

test('validation prevents keeping a vendored copy of a marketplace skill', t => {
  const { run, skills } = fixture(t);
  fs.mkdirSync(path.join(skills, 'example'));
  const result = run('validate');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /still vendored: example/);
});

test('migration previews and removes only dangling links owned by this checkout', t => {
  const { home, skills, root, run } = fixture(t);
  const target = path.join(home, '.agents/skills/example');
  const stale = path.join(target, 'SKILL.md');
  const lock = path.join(home, '.agents/.skill-lock.json');
  const foreign = path.join(target, 'foreign.md');
  const real = path.join(target, 'personal.md');
  fs.mkdirSync(target, { recursive: true });
  fs.symlinkSync(path.relative(target, path.join(skills, 'example/SKILL.md')), stale);
  fs.symlinkSync(path.join(skills, '../.skill-lock.json'), lock);
  fs.symlinkSync(path.join(root, 'some-other-repo/SKILL.md'), foreign);
  fs.writeFileSync(real, 'Keep this');

  const preview = run('clean-links');
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Would remove/);
  assert(fs.lstatSync(stale).isSymbolicLink());
  const removal = run('clean-links', '--apply');
  assert.equal(removal.status, 0, removal.stderr);
  assert.equal(fs.lstatSync(stale, { throwIfNoEntry: false }), undefined);
  assert.equal(fs.lstatSync(lock, { throwIfNoEntry: false }), undefined);
  assert(fs.lstatSync(foreign).isSymbolicLink());
  assert.equal(fs.readFileSync(real, 'utf8'), 'Keep this');
  assert.equal(run('clean-links', '--apply').stdout, '');
});
