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
  const skills = path.join(repo, 'plugins/personal/skills');
  const legacy = path.join(repo, 'agents/.agents');
  const manifest = path.join(repo, '.github/plugin/marketplace.json');
  fs.mkdirSync(skills, { recursive: true });
  fs.mkdirSync(path.dirname(script));
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '../scripts/agent-skills.cjs'), script);
  fs.writeFileSync(path.join(skills, '../plugin.json'), JSON.stringify({ name: 'personal' }));
  const source = { source: 'github', repo: 'owner/repo', sha: 'a'.repeat(40), path: 'plugins/first' };
  const marketplace = {
    name: 'test-marketplace', owner: { name: 'Test' },
    plugins: [{ name: 'personal', source: './plugins/personal' }, { name: 'first', source }],
  };
  const env = { ...process.env, HOME: home };
  function run(...args) {
    fs.writeFileSync(manifest, JSON.stringify(marketplace));
    return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env });
  }
  return { root, repo, home, skills, legacy, marketplace, source, env, run };
}

test('rejects moving pins, escaping paths and duplicate plugin names', t => {
  const { run, source, marketplace } = fixture(t);
  source.sha = 'main';
  assert.match(run('list').stderr, /full commit SHA/);

  source.sha = 'a'.repeat(40);
  source.path = 'plugins/../first';
  assert.match(run('list').stderr, /Invalid source path/);

  source.path = 'plugins/first';
  marketplace.plugins.push({ name: 'first', source });
  assert.match(run('list').stderr, /duplicate plugin: first/);
});

test('validates checked-in plugin skills and manifests', t => {
  const { run, skills } = fixture(t);
  const skill = path.join(skills, 'example');
  fs.mkdirSync(skill);
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: example\ndescription: Example\n---\n');
  assert.equal(run('validate').status, 0);
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: wrong\ndescription: Example\n---\n');
  assert.match(run('validate').stderr, /Invalid frontmatter/);
});

test('registers the checked-in marketplace once and installs by plugin name', t => {
  const { root, repo, env, run } = fixture(t);
  const bin = path.join(root, 'bin');
  const state = path.join(root, 'registered.json');
  const log = path.join(root, 'install.txt');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'copilot'), `#!/usr/bin/env node
const fs = require('node:fs');
const [plugin, command, action, arg] = process.argv.slice(2);
const state = ${JSON.stringify(state)};
if (plugin !== 'plugin') process.exit(1);
if (command === 'marketplace' && action === 'list' && arg === '--json') {
  console.log(fs.existsSync(state) ? fs.readFileSync(state, 'utf8') : '[]');
} else if (command === 'marketplace' && action === 'add') {
  fs.writeFileSync(state, JSON.stringify([{ name: 'test-marketplace', source: 'Local: ' + arg }]), { flag: 'wx' });
} else if (command === 'install') {
  fs.writeFileSync(${JSON.stringify(log)}, action);
} else {
  process.exit(1);
}
`, { mode: 0o755 });
  env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${bin}${path.delimiter}${env.PATH}`;

  assert.equal(run('register').status, 0);
  assert.equal(run('register').status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(state)), [{ name: 'test-marketplace', source: `Local: ${repo}` }]);
  assert.equal(run('install', 'first').status, 0);
  assert.equal(fs.readFileSync(log, 'utf8'), 'first@test-marketplace');
  assert.match(run('install', 'unknown').stderr, /Unknown plugin/);

  fs.writeFileSync(state, JSON.stringify([{ name: 'test-marketplace', source: 'Local: /old/store' }]));
  assert.match(run('register').stderr, /remove it before registering/);
});

test('migration removes only dangling links owned by this checkout', t => {
  const { home, legacy, root, run } = fixture(t);
  const target = path.join(home, '.agents/skills/example');
  const stale = path.join(target, 'SKILL.md');
  const lock = path.join(home, '.agents/.skill-lock.json');
  const foreign = path.join(target, 'foreign.md');
  const real = path.join(target, 'personal.md');
  const agent = 'example-agent.agent.md';
  const oldAgent = path.join(home, '.copilot/agents', agent);
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.dirname(oldAgent), { recursive: true });
  fs.symlinkSync(path.resolve(legacy, '../.copilot/agents', agent), oldAgent);
  fs.symlinkSync(path.relative(target, path.join(legacy, 'skills/example/SKILL.md')), stale);
  fs.symlinkSync(path.join(legacy, '.skill-lock.json'), lock);
  fs.symlinkSync(path.join(root, 'some-other-repo/SKILL.md'), foreign);
  fs.writeFileSync(real, 'Keep this');

  assert.match(run('clean-links').stdout, /Would remove/);
  assert(fs.lstatSync(stale).isSymbolicLink());
  assert.equal(run('clean-links', '--apply').status, 0);
  assert.equal(fs.lstatSync(stale, { throwIfNoEntry: false }), undefined);
  assert.equal(fs.lstatSync(lock, { throwIfNoEntry: false }), undefined);
  assert.equal(fs.lstatSync(oldAgent, { throwIfNoEntry: false }), undefined);
  assert(fs.lstatSync(foreign).isSymbolicLink());
  assert.equal(fs.readFileSync(real, 'utf8'), 'Keep this');
  assert.equal(run('clean-links', '--apply').stdout, '');
});
