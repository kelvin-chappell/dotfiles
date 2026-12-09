const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const personal = path.join(root, 'plugins/personal');
const personalName = 'personal';
const maxBytes = Number(process.env.MAX_SKILL_FILE_BYTES || 1024 * 1024);
const namePattern = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const shaPattern = /^[0-9a-f]{40}$/;
const partPattern = /^(?!\.{1,2}$)[a-z0-9._-]+$/i;
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const encode = data => `${JSON.stringify(data, null, 2)}\n`;
const records = output => output.toString().split('\0').filter(Boolean);
const status = file => fs.lstatSync(file, { throwIfNoEntry: false });

function check(condition, error) {
  if (!condition) throw new Error(error);
}

function loadCatalogue() {
  const catalogue = json(path.join(root, 'agent-skills.json'));
  check(typeof catalogue.name === 'string' && namePattern.test(catalogue.name), 'Invalid marketplace name');
  check(catalogue.plugins && typeof catalogue.plugins === 'object' && !Array.isArray(catalogue.plugins)
    && Object.keys(catalogue.plugins).length > 0, 'Missing plugins object');
  const names = new Map();
  for (const [plugin, entry] of Object.entries(catalogue.plugins)) {
    check(namePattern.test(plugin) && plugin !== personalName, `Invalid or reserved plugin name: ${plugin}`);
    check(typeof entry.repo === 'string' && entry.repo.split('/').length === 2
      && entry.repo.split('/').every(part => partPattern.test(part)), `Invalid repository for ${plugin}`);
    check(Array.isArray(entry.sources) && entry.sources.length, `No sources for ${plugin}`);
    for (const { sha, directory, skills } of entry.sources) {
      check(typeof sha === 'string' && shaPattern.test(sha), `${plugin} requires a full commit SHA`);
      check(typeof directory === 'string' && (directory === '' || directory.split('/').every(p => partPattern.test(p))),
        `Invalid source directory for ${plugin}: ${directory}`);
      check(Array.isArray(skills) && skills.length, `No skills at ${plugin}:${directory}`);
      for (const skill of skills) {
        check(typeof skill === 'string' && namePattern.test(skill) && !names.has(skill)
          && (!Object.hasOwn(catalogue.plugins, skill) || skill === plugin), `Invalid, duplicate or ambiguous skill: ${skill}`);
        names.set(skill, plugin);
      }
    }
  }
  return { ...catalogue, names };
}

function validateSkill(directory, name) {
  const skillFile = path.join(directory, 'SKILL.md');
  function walk(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) walk(file);
      else check(item.isFile() && fs.statSync(file).size <= maxBytes, `Unsafe or oversized skill file: ${file}`);
    }
  }
  walk(directory);
  const header = fs.readFileSync(skillFile, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  const declared = header?.match(/^name:[ \t]*["']?([^"'\r\n]+?)["']?[ \t]*$/m)?.[1];
  check(declared === name && /^description:[ \t]*\S/m.test(header), `Invalid frontmatter in ${skillFile}`);
}

function validateLocal(names) {
  const dir = path.join(personal, 'skills');
  const contents = fs.readdirSync(dir, { withFileTypes: true });
  check(!contents.some(item => item.isSymbolicLink()), `Symlinks are not allowed in ${dir}`);
  const skills = contents.filter(item => item.isDirectory());
  for (const { name } of skills) {
    check(!names.has(name), `Third-party skill is still vendored: ${name}`);
    validateSkill(path.join(dir, name), name);
  }
  console.log(`Validated ${skills.length} personal skills and ${names.size} pinned third-party skills.`);
}

function personalFiles(directory = personal) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(item => {
    const file = path.join(directory, item.name);
    check(item.name !== '.git' && item.name !== '.gitattributes', `Unsafe personal plugin entry: ${file}`);
    if (item.isDirectory()) return personalFiles(file);
    check(item.isFile(), `Unsafe personal plugin entry: ${file}`);
    const info = fs.statSync(file);
    check(info.size <= maxBytes, `Oversized personal plugin file: ${file}`);
    return [{ name: path.relative(personal, file), mode: info.mode & 0o777, bytes: fs.readFileSync(file) }];
  });
}

function run(command, args, options = {}) {
  const { stdout, stderr, status: code, error } = spawnSync(command, args, {
    maxBuffer: Math.max(maxBytes + 1, 8 * 1024 * 1024), ...options,
  });
  if (error) throw error;
  check(code === 0, `${command} ${args[0]} failed${stderr?.length ? `: ${stderr.toString().trim()}` : ''}`);
  return stdout;
}

function packagePlugin(scratch, plugin, entry, version) {
  const upstream = path.join(scratch, 'upstream');
  const output = path.join(scratch, 'plugin');
  const git = (cwd, args, options) => run('git', args, { cwd, ...options });
  const sourceGit = (...args) => git(upstream, [`--git-dir=${upstream}`, ...args]);
  const shas = [...new Set(entry.sources.map(source => source.sha))];
  fs.mkdirSync(upstream);
  fs.mkdirSync(output);
  git(upstream, ['init', '--quiet', '--bare', '--template=']);
  sourceGit('-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
    'fetch', '--no-tags', '--depth=1', `https://github.com/${entry.repo}.git`, ...shas);
  for (const sha of shas) {
    check(sourceGit('rev-parse', '--verify', `${sha}^{commit}`).toString().trim() === sha,
      `Fetched object is not commit ${sha}`);
  }
  function copy(blob, mode, dest) {
    const size = Number(sourceGit('cat-file', '-s', blob));
    check(size <= maxBytes, `Oversized skill file: ${dest}`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, sourceGit('cat-file', 'blob', blob), {
      flag: 'wx', mode: mode === '100755' ? 0o755 : 0o644,
    });
  }
  for (const { sha, directory, skills } of entry.sources) {
    for (const name of skills) {
      const source = path.posix.join(directory, name);
      const destination = path.join(output, 'skills', name);
      const files = records(sourceGit('ls-tree', '-rz', sha, '--', source));
      for (const record of files) {
        const [, mode, blob, file] = /^(\d+) blob ([0-9a-f]+)\t(.+)$/s.exec(record) || [];
        const relative = file?.slice(source.length + 1);
        check((mode === '100644' || mode === '100755') && file.startsWith(`${source}/`)
          && relative.split('/').every(part => part && !/^(?:\.{1,2}|\.git|\.gitattributes)$/i.test(part)
            && !/[\\\x00-\x1f]/.test(part)),
        `Unsafe tree entry in ${entry.repo}:${source}`);
        copy(blob, mode, path.join(destination, relative));
      }
      validateSkill(destination, name);
    }
  }
  for (const sha of shas) {
    for (const record of records(sourceGit('ls-tree', '-z', sha))) {
      const match = /^100644 blob ([a-f0-9]+)\t((?:LICEN[CS]E|NOTICE|COPYING)(?:\.[a-z]+)?)$/i.exec(record);
      if (match) copy(match[1], '100644', path.join(output, 'notices', sha, match[2]));
    }
  }
  fs.writeFileSync(path.join(output, 'plugin.json'), encode({
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
    name: plugin, version,
  }));
  return output;
}

function packageGitRepository(output) {
  // A file Git source makes Copilot copy the plugin into the VS Code discovery directory.
  const git = args => run('git', args, { cwd: output });
  git(['init', '--quiet', '--template=']);
  git(['-c', 'core.autocrlf=false', '-c', 'core.attributesFile=/dev/null',
    'add', '--force', '--all']);
  git(['-c', 'user.name=Dotfiles', '-c', 'user.email=dotfiles@localhost',
    '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '-m', 'Package pinned skills']);
}

function withMarketplace(catalogue, operation) {
  const store = path.resolve(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'),
    'dotfiles', catalogue.name);
  fs.mkdirSync(store, { recursive: true, mode: 0o700 });
  const marketplace = fs.realpathSync(store);
  const lock = path.join(marketplace, '.install-lock');
  const manifest = path.join(marketplace, '.github/plugin/marketplace.json');
  const copilot = (args, options) => run('copilot', ['plugin', ...args], options);
  check(!status(lock), `Another install is in progress, or left a stale lock at ${lock}`);
  fs.mkdirSync(lock);
  try {
    const marketplaces = JSON.parse(copilot(['marketplace', 'list', '--json']));
    const registered = marketplaces.find(item => item.name === catalogue.name);
    check(!registered || registered.source === `Local: ${marketplace}`,
      `Marketplace ${catalogue.name} is already registered from ${registered?.source}`);
    if (!status(manifest)) {
      fs.mkdirSync(path.dirname(manifest), { recursive: true });
      fs.writeFileSync(manifest, encode({
        name: catalogue.name, owner: { name: 'Personal dotfiles' }, plugins: [],
      }), { flag: 'wx' });
    }
    if (!registered) copilot(['marketplace', 'add', marketplace], { stdio: 'inherit' });
    operation?.(marketplace, manifest, copilot);
  } finally {
    fs.rmdirSync(lock);
  }
}

function install(catalogue, plugin) {
  if (plugin === personalName) {
    const files = personalFiles().sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    const hash = createHash('sha256');
    for (const { name, mode, bytes } of files) {
      hash.update(JSON.stringify([name, mode, bytes.length])).update(bytes);
    }
    return installPackage(catalogue, plugin, hash.digest('hex'), (scratch, version) => {
      const output = path.join(scratch, 'plugin');
      const file = files.find(item => item.name === 'plugin.json');
      check(file && JSON.parse(file.bytes).name === personalName, 'Invalid personal plugin manifest');
      for (const { name, mode, bytes } of files) {
        const dest = path.join(output, name);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const contents = name === 'plugin.json' ? encode({ ...JSON.parse(bytes), version }) : bytes;
        fs.writeFileSync(dest, contents, { flag: 'wx', mode });
      }
      return output;
    });
  }
  check(Object.hasOwn(catalogue.plugins, plugin), `Unknown plugin: ${plugin} (use list)`);
  const entry = catalogue.plugins[plugin];
  const key = createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  installPackage(catalogue, plugin, key, (scratch, version) => packagePlugin(scratch, plugin, entry, version));
}

function installPackage(catalogue, plugin, key, prepare) {
  const version = `0.0.0+${key.slice(0, 12)}`;
  withMarketplace(catalogue, (marketplace, manifest, copilot) => {
    const repo = path.join(marketplace, 'packages', `${plugin}-${key}`);
    if (!status(repo)) {
      const scratch = fs.mkdtempSync(path.join(marketplace, '.stage-'));
      try {
        const output = prepare(scratch, version);
        packageGitRepository(output);
        fs.mkdirSync(path.dirname(repo), { recursive: true });
        fs.renameSync(output, repo);
      } finally {
        fs.rmSync(scratch, { recursive: true });
      }
    }
    const sha = run('git', ['-C', repo, 'rev-parse', 'HEAD']).toString().trim();
    const previous = fs.readFileSync(manifest);
    const data = JSON.parse(previous);
    data.plugins = data.plugins.filter(item => item.name !== plugin);
    data.plugins.push({
      name: plugin, version, source: { source: 'url', url: pathToFileURL(repo).href, sha },
    });
    const tempManifest = `${manifest}.tmp`;
    try {
      fs.writeFileSync(tempManifest, encode(data), { flag: 'wx' });
      fs.renameSync(tempManifest, manifest);
      copilot(['install', `${plugin}@${catalogue.name}`], { stdio: 'inherit' });
    } catch (error) {
      fs.writeFileSync(manifest, previous);
      throw error;
    } finally {
      if (status(tempManifest)) fs.unlinkSync(tempManifest);
    }
  });
}

function cleanLinks(names, apply) {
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
  const isHomeDirectory = relative => status(path.join(os.homedir(), relative))?.isDirectory();
  if (isHomeDirectory('.agents')) {
    visit('.agents/.skill-lock.json');
    if (isHomeDirectory('.agents/skills')) {
      for (const name of [...names.keys(), ...fs.readdirSync(path.join(personal, 'skills'))]) {
        visit(path.join('.agents/skills', name));
      }
    }
  }
  if (isHomeDirectory('.copilot') && isHomeDirectory('.copilot/agents')) {
    for (const name of fs.readdirSync(path.join(personal, 'com.github.copilot/agents'))) {
      visit(path.join('.copilot/agents', name));
    }
  }
}

try {
  const [action, arg, ...extra] = process.argv.slice(2);
  const catalogue = loadCatalogue();
  if (!extra.length && action === 'list' && !arg) {
    for (const skill of fs.readdirSync(path.join(personal, 'skills'))) console.log(`${personalName}\t${skill}`);
    for (const [skill, plugin] of catalogue.names) console.log(`${plugin}\t${skill}`);
  } else if (!extra.length && action === 'register' && !arg) {
    withMarketplace(catalogue);
  } else if (!extra.length && action === 'install' && arg) {
    const ownSkill = namePattern.test(arg) && status(path.join(personal, 'skills', arg))?.isDirectory();
    install(catalogue, ownSkill ? personalName : (catalogue.names.get(arg) || arg));
  } else if (!extra.length && action === 'validate' && !arg) {
    validateLocal(catalogue.names);
  } else if (!extra.length && action === 'clean-links' && (!arg || arg === '--apply')) {
    cleanLinks(catalogue.names, arg === '--apply');
  } else {
    throw new Error('Usage: ./agent-skills {list|register|install <plugin-or-skill>|validate|clean-links [--apply]}');
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
