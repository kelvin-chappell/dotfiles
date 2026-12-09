const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dotfiles-skills-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'home');
  const script = path.join(repo, 'scripts/agent-skills.cjs');
  const skills = path.join(repo, 'plugins/personal/skills');
  const legacy = path.join(repo, 'agents/.agents');
  fs.mkdirSync(skills, { recursive: true });
  fs.mkdirSync(path.dirname(script));
  fs.copyFileSync(path.join(__dirname, '../scripts/agent-skills.cjs'), script);
  const source = { sha: 'a'.repeat(40), directory: 'skills', skills: ['example'] };
  const catalogue = { name: 'test-marketplace', plugins: { first: { repo: 'owner/repo', sources: [source] } } };
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: path.join(root, 'data') };
  function run(...args) {
    fs.writeFileSync(path.join(repo, 'agent-skills.json'), JSON.stringify(catalogue));
    return spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8', env,
    });
  }
  return { root, home, skills, legacy, catalogue, source, env, run };
}

test('rejects moving pins, paths that escape the source, and duplicate skills', t => {
  const { run, source, catalogue } = fixture(t);
  source.sha = 'main';
  assert.match(run('list').stderr, /full commit SHA/);

  source.sha = 'a'.repeat(40);
  source.directory = 'skills/../plugins';
  assert.match(run('list').stderr, /Invalid source directory/);

  source.directory = 'skills';
  catalogue.plugins.first.sources.push({ sha: source.sha, directory: 'agents', agents: ['example'] });
  assert.match(run('list').stderr, /duplicate or ambiguous agent: example/);

  catalogue.plugins.first.sources.pop();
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

test('validation prevents keeping a vendored copy of a marketplace agent', t => {
  const { run, skills, catalogue, source } = fixture(t);
  catalogue.plugins.first.sources.push({ sha: source.sha, directory: 'agents', agents: ['example-agent'] });
  const agents = path.join(skills, '../com.github.copilot/agents');
  fs.mkdirSync(agents, { recursive: true });
  fs.writeFileSync(path.join(agents, 'example-agent.agent.md'), '# Agent');
  const result = run('validate');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /still vendored: example-agent\.agent\.md/);
});

test('register lists catalogue plugins once and preserves prepared entries', t => {
  const { root, env, run, catalogue } = fixture(t);
  const bin = path.join(root, 'bin');
  const state = path.join(root, 'registered.json');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'copilot'), `#!/usr/bin/env node
const fs = require('node:fs');
const [plugin, marketplace, action, arg] = process.argv.slice(2);
const state = ${JSON.stringify(state)};
if (plugin !== 'plugin' || marketplace !== 'marketplace') process.exit(1);
if (action === 'list' && arg === '--json') {
  console.log(fs.existsSync(state) ? fs.readFileSync(state, 'utf8') : '[]');
} else if (action === 'add') {
  fs.writeFileSync(state, JSON.stringify([{ name: 'test-marketplace', source: 'Local: ' + arg }]), { flag: 'wx' });
} else {
  process.exit(1);
}
`, { mode: 0o755 });
  env.PATH = `${bin}${path.delimiter}${env.PATH}`;

  // Seed the package cache so register lists the plugin without fetching it.
  const key = createHash('sha256').update(JSON.stringify(catalogue.plugins.first)).digest('hex');
  const store = path.join(env.XDG_DATA_HOME, 'dotfiles/test-marketplace');
  const repo = path.join(store, 'packages', `first-${key}`);
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args) => spawnSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@localhost',
    '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' });
  git('init', '--quiet');
  git('commit', '--quiet', '--allow-empty', '-m', 'Cached package');
  const sha = git('rev-parse', 'HEAD').stdout.trim();

  const first = run('register');
  assert.equal(first.status, 0, first.stderr);
  const manifest = path.join(store, '.github/plugin/marketplace.json');
  const data = JSON.parse(fs.readFileSync(manifest));
  assert.deepEqual(data.plugins, [{
    name: 'first', version: `0.0.0+${key.slice(0, 12)}`,
    source: { source: 'url', url: pathToFileURL(repo).href, sha },
  }]);
  data.plugins.push({ name: 'prepared', source: './prepared' });
  fs.writeFileSync(manifest, JSON.stringify(data));

  const repeat = run('register');
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(manifest)), data);
});

test('migration previews and removes only dangling links owned by this checkout', t => {
  const { home, legacy, root, run, catalogue, source } = fixture(t);
  const target = path.join(home, '.agents/skills/example');
  const stale = path.join(target, 'SKILL.md');
  const lock = path.join(home, '.agents/.skill-lock.json');
  const foreign = path.join(target, 'foreign.md');
  const real = path.join(target, 'personal.md');
  const agent = 'example-agent.agent.md';
  const oldAgent = path.join(home, '.copilot/agents', agent);
  catalogue.plugins.first.sources.push({ sha: source.sha, directory: 'agents', agents: ['example-agent'] });
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.dirname(oldAgent), { recursive: true });
  fs.symlinkSync(path.resolve(legacy, '../.copilot/agents', agent), oldAgent);
  fs.symlinkSync(path.relative(target, path.join(legacy, 'skills/example/SKILL.md')), stale);
  fs.symlinkSync(path.join(legacy, '.skill-lock.json'), lock);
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
  assert.equal(fs.lstatSync(oldAgent, { throwIfNoEntry: false }), undefined);
  assert(fs.lstatSync(foreign).isSymbolicLink());
  assert.equal(fs.readFileSync(real, 'utf8'), 'Keep this');
  assert.equal(run('clean-links', '--apply').stdout, '');
});
