const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const namePattern = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const partPattern = /^(?!\.{1,2}$)[a-z0-9._-]+$/i;
const maxBytes = Number(process.env.MAX_SKILL_FILE_BYTES || 1024 * 1024);
const status = file => fs.lstatSync(file, { throwIfNoEntry: false });

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function loadMarketplace() {
  const marketplace = JSON.parse(fs.readFileSync(path.join(root, '.github/plugin/marketplace.json'), 'utf8'));
  check(typeof marketplace.name === 'string' && namePattern.test(marketplace.name), 'Invalid marketplace name');
  check(typeof marketplace.owner?.name === 'string' && marketplace.owner.name.length, 'Missing marketplace owner');
  check(Array.isArray(marketplace.plugins) && marketplace.plugins.length, 'Missing marketplace plugins');
  const names = new Set();
  for (const { name, source } of marketplace.plugins) {
    check(typeof name === 'string' && namePattern.test(name) && !names.has(name), `Invalid or duplicate plugin: ${name}`);
    names.add(name);
    if (typeof source === 'string') {
      check(source === `./plugins/${name}`, `Invalid local source for ${name}`);
    } else {
      check(source && source.source === 'github' && typeof source.repo === 'string'
        && source.repo.split('/').length === 2 && source.repo.split('/').every(part => partPattern.test(part)),
      `Invalid repository for ${name}`);
      check(typeof source.sha === 'string' && /^[0-9a-f]{40}$/.test(source.sha), `${name} requires a full commit SHA`);
      check(source.path === undefined || (typeof source.path === 'string'
        && source.path.split('/').every(part => partPattern.test(part))), `Invalid source path for ${name}`);
    }
  }
  check(names.has('personal'), 'Missing personal plugin');
  return marketplace;
}

function validateLocal(plugin) {
  const directory = path.join(root, 'plugins', plugin.name);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'plugin.json'), 'utf8'));
  check(manifest.name === plugin.name, `Invalid ${plugin.name} plugin manifest`);
  const dir = path.join(directory, 'skills');
  const contents = fs.readdirSync(dir, { withFileTypes: true });
  check(!contents.some(item => item.isSymbolicLink()), `Symlinks are not allowed in ${dir}`);
  const skills = contents.filter(item => item.isDirectory());
  function walk(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) walk(file);
      else check(item.isFile() && fs.statSync(file).size <= maxBytes, `Unsafe or oversized skill file: ${file}`);
    }
  }
  for (const { name } of skills) {
    const skill = path.join(dir, name);
    walk(skill);
    const header = fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8')
      .match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    const declared = header?.match(/^name:[ \t]*["']?([^"'\r\n]+?)["']?[ \t]*$/m)?.[1];
    check(declared === name && /^description:[ \t]*\S/m.test(header), `Invalid frontmatter in ${skill}/SKILL.md`);
  }
  console.log(`Validated ${skills.length} skills in ${plugin.name}.`);
}

function copilot(args, options = {}) {
  const result = spawnSync('copilot', ['plugin', ...args], options);
  if (result.error) throw result.error;
  check(result.status === 0, `copilot plugin ${args.join(' ')} failed${result.stderr?.length
    ? `: ${result.stderr.toString().trim()}` : ''}`);
  return result.stdout;
}

function register(marketplace) {
  const registered = JSON.parse(copilot(['marketplace', 'list', '--json']))
    .find(item => item.name === marketplace.name);
  const source = `Local: ${fs.realpathSync(root)}`;
  check(!registered || registered.source === source,
    `Marketplace ${marketplace.name} is already registered from ${registered?.source}; remove it before registering this checkout`);
  if (!registered) copilot(['marketplace', 'add', root], { stdio: 'inherit' });
}

function cleanLinks(apply) {
  function visit(relative) {
    const file = path.join(os.homedir(), relative);
    const expected = path.join(root, 'agents', relative);
    const info = status(file);
    if (info?.isDirectory()) {
      for (const name of fs.readdirSync(file)) visit(path.join(relative, name));
    } else if (info?.isSymbolicLink()
      && path.resolve(path.dirname(file), fs.readlinkSync(file)) === expected && !status(expected)) {
      if (apply) fs.unlinkSync(file);
      console.log(`${apply ? 'Removed' : 'Would remove'} ${file}`);
    }
  }
  if (status(path.join(os.homedir(), '.agents'))?.isDirectory()) {
    visit('.agents/.skill-lock.json');
    visit('.agents/skills');
  }
  if (status(path.join(os.homedir(), '.copilot'))?.isDirectory()) visit('.copilot/agents');
}

try {
  const [action, arg, ...extra] = process.argv.slice(2);
  const marketplace = loadMarketplace();
  if (!extra.length && action === 'list' && !arg) {
    for (const { name } of marketplace.plugins) console.log(name);
  } else if (!extra.length && action === 'register' && !arg) {
    register(marketplace);
  } else if (!extra.length && action === 'install' && arg) {
    check(marketplace.plugins.some(plugin => plugin.name === arg), `Unknown plugin: ${arg} (use list)`);
    register(marketplace);
    copilot(['install', `${arg}@${marketplace.name}`], { stdio: 'inherit' });
  } else if (!extra.length && action === 'validate' && !arg) {
    for (const plugin of marketplace.plugins.filter(item => typeof item.source === 'string')) validateLocal(plugin);
  } else if (!extra.length && action === 'clean-links' && (!arg || arg === '--apply')) {
    cleanLinks(arg === '--apply');
  } else {
    throw new Error('Usage: ./agent-skills {list|register|install <plugin>|validate|clean-links [--apply]}');
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
