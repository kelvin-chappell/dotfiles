# Dotfiles

Managed with [GNU Stow](https://www.gnu.org/software/stow/). Each top-level
folder is a Stow "package" whose contents mirror the home directory:

- `git/` -> `~/.gitconfig`, `~/.gitignore_global`
- `zsh/` -> `~/.zshrc`
- `shell/` -> `~/.aliases` (shared by Bash and zsh)
- `config/` -> `~/.config/...` (for example `devenv`, `mise`)
- `agents/` -> user-level Copilot configuration in `~/.copilot/`
- `omz/` -> `~/.oh-my-zsh/custom/...` (Oh My Zsh `$ZSH_CUSTOM` files)

The `brew/` folder holds a `Brewfile` and is intentionally not symlinked.

## Prerequisites

Install Stow, mise, system packages and macOS applications via Homebrew:

```sh
brew bundle --file=brew/Brewfile
```

## Install

```sh
./install
```

This runs `stow --restow`, which refreshes the `git`, `zsh`, `shell`, `config`, and
`agents` symlinks without adopting existing files into the repo. Stow stops if
a real file conflicts with a managed path, so move that file aside before
running the installer again.

The host installer also installs zsh via Homebrew if it is missing, and
installs [Oh My Zsh](https://ohmyz.sh/) into `~/.oh-my-zsh` if that directory
does not exist, keeping the managed `~/.zshrc`. It does not change your default
shell. The dev container installer does not install zsh or Oh My Zsh.

After Oh My Zsh is present, the host installer stows the `omz` package into
`~/.oh-my-zsh/custom` (the default `$ZSH_CUSTOM`). It is stowed separately
because the Oh My Zsh installer refuses to run over an existing
`~/.oh-my-zsh`. The dev container installer links the `omz` package only when
`~/.oh-my-zsh` already exists.

`secrets.zsh` is never linked and is ignored by Git. Recreate
`~/.oh-my-zsh/custom/secrets.zsh` manually on each new machine.

Install the global runtimes and command-line tools after linking the dotfiles:

```sh
mise -C "$HOME" install
```

Run `./agent-skills install personal` to install the personal Copilot plugin
on the host after Git, Node.js and Copilot CLI are available.

## Dev containers

For dev containers, use `install-in-devcontainer` instead of `install`.
It symlinks files from the portable packages (`git`, `zsh`, `shell`, `config`, `agents`)
into the container without requiring Stow. Existing files and conflicting
symlinks at managed paths are moved under `~/.dotfiles-backup/<timestamp>/`
before linking, even if their contents match. Correct symlinks are left
untouched on subsequent runs, and the macOS-only `brew/` package is skipped.
Keep the repository available at the same path so the symlinks remain valid.

If you use the VS Code dotfiles feature, point it at this repo and set the
install command:

```jsonc
{
  "dotfiles.repository": "kelvin-chappell/dotfiles",
  "dotfiles.installCommand": "bash ./install-in-devcontainer"
}
```

## Usage

### Global mise configuration

Both installers link `config/.config/mise/config.toml` to
`~/.config/mise/config.toml`. Use this file for global mise settings and tool
versions. The repository-root `mise.toml` remains specific to this
repository.

Before installing, merge any existing global configuration into this file.
The host installer stops on conflicting unmanaged files, while the container
installer backs them up before linking. Neither installer installs mise or
downloads the tools selected by the mise configuration.

The global config manages Java (the current release and Java 21), Python 3.12,
Node LTS, Go, sbt, Scala, Unison, and standalone CLI tools. Most tools follow
`latest`; ack and the macOS Session Manager Plugin use versioned downloads
with checksums. Update their versions and checksums together. Ack requires
Perl 5.10.1 or later on the host.

The repository and global mise configs both select Node's `lts` channel. The
agent-skills validation workflow uses `jdx/mise-action` to install Node from the
repository's `mise.toml`. Run `mise upgrade node` to update the installed Node
release, including newer LTS majors as they become available.

Git, htop, tree, watch and wget use mise's Conda backend, which installs their
dependencies without a separate Conda installation. The Guardian `fsbp-fix`
and `self-assessment` releases and the configured Session Manager Plugin
bundles are macOS-only and are skipped in Linux containers. Install the
Session Manager Plugin through the container's system package manager if it
is needed there.

Use a recent mise release (2026.10.7 or later) for these backend options.
After installing mise in a container, run `mise -C "$HOME" install` to install
its supported tools. The managed zsh configuration activates mise through
Oh My Zsh. In Bash, follow
[mise's shell setup](https://mise.jdx.dev/shell-setup.html), or run commands
with `mise exec --`. Node is managed by mise; avoid activating nvm in the
same shell.

The Brewfile retains libraries, services, GUI applications and packages whose
mise replacements need further integration work. The Guardian `gu-base` and
`gu-scala` metapackages are replaced by explicit dependencies so they do not
reinstall the migrated tools. Homebrew can still install some overlapping
tools as dependencies: `dev-nginx`, for example, requires Homebrew's `mkcert`.

Changing the Brewfile does not uninstall existing Homebrew packages. Check
`mise which <command>` and any hard-coded Homebrew paths before removing old
installations, and check `brew uses --installed <formula>` for dependants.
Do not run a blanket Brewfile cleanup as part of this migration.

### Shared aliases

Add your aliases to `shell/.aliases`, which is linked to `~/.aliases` on the
local host and in dev containers. Use syntax supported by both Bash and zsh,
and guard aliases that depend on platform-specific commands or options.

Both installers preserve the existing `~/.bashrc` and append a marked,
guarded source block once, creating `.bashrc` if it is missing. The managed
`.zshrc` loads the same aliases after Oh My Zsh, so your definitions take
precedence. Neither installer changes your default shell.

Run the appropriate installer to set up Bash loading. Direct Stow commands
only manage symlinks and do not add the source block to `.bashrc`. An existing
unmanaged `~/.aliases` causes a conflict with the host installer; move it aside
and merge any wanted aliases into `shell/.aliases` before retrying. The
container installer backs up conflicting files using its usual mechanism.

Open a new interactive shell to load aliases, or load them into the current
Bash or zsh session:

```sh
. "$HOME/.aliases"
```

Removing an alias from the file does not remove an already-loaded definition
from an existing shell. Use `unalias` or open a new shell.

Interactive login Bash reads a profile rather than `.bashrc`. If your host
uses login Bash, ensure its existing profile sources `~/.bashrc`; the
installers do not modify profiles. Custom early returns or exits in startup
files can also prevent the aliases loader from running. A missing aliases
file is skipped by both loaders.

### Personal agent skills marketplace

[`plugins/personal/`](plugins/personal/) is an Agent Plugin containing the
personal skills. Global Copilot instructions and
user-level MCP configuration stay under `agents/.copilot/` so they are
available independently of the plugin. Third-party plugins
are listed in [`agent-skills.json`](agent-skills.json)
with their repositories, full commit SHAs and selected skill directories and
agent files. For example, the `playwright` plugin bundles the Playwright skills
and the `playwright-test-planner`, `playwright-test-generator` and
`playwright-test-healer` agents.

The dev-container installer runs `./agent-skills register`, which registers the
local marketplace and lists every third-party plugin in it without installing
them, then installs `personal@personal-agent-skills` with Copilot CLI. Listing
fetches each pinned source once and needs network access; if it fails, the
personal plugin is still installed and you can rerun `./agent-skills register`.
If Node.js or Copilot CLI isn't available at setup, run
`./agent-skills register` and `./agent-skills install personal` once both are
installed. Use `/personal:my-git-commit` for a skill in Copilot CLI.
Edit the files in `plugins/personal/` and rerun `./agent-skills install personal`
to apply changes.

From the dotfiles checkout, with Git, Node.js and Copilot CLI available:

```sh
./agent-skills list                   # plugin, skill and agent names
./agent-skills install playwright-cli # install by skill, agent or plugin name
```

For a third-party bundle, the command fetches only the selected source, then packages the
allowlisted skill directories, agent files and supporting files under
`${XDG_DATA_HOME:-$HOME/.local/share}/dotfiles/personal-agent-skills/`. It registers
the local marketplace and installs the plugin into Copilot's user plugin
directory. Start a fresh CLI session and use `/playwright:playwright-cli`, or
refer to the skill in your prompt. Select an agent with
`/agent playwright:playwright-test-planner`; the Playwright agents also need a
`playwright-test` MCP server (`npx playwright run-test-mcp-server`). In a
single-skill plugin with the same name, use `/<plugin>`. `./agent-skills list`
gives the old skill names and their new plugin names.

VS Code's Copilot harness discovers CLI-installed plugins in
`~/.copilot/installed-plugins/`. Use **Chat: Open Customizations** to check the
plugin and its skills in the intended session; don't also install a separate
copy. For Dev Containers, WSL or Remote SSH, run the install command on the
remote host where the Copilot harness runs. The first install needs network
access; opening a chat or invoking an installed skill does not fetch the skill
again. Any separate runtime or service the skill uses may still need network
access.

To add or update a skill, review the upstream tree and change its pin and paths
in `agent-skills.json`. A source lists skill directories under `skills` and
`<name>.agent.md` files under `agents`. Review instructions, scripts, permissions, external
links and licences before installing. Re-run `./agent-skills install <plugin>`
to apply a reviewed pin; restore the previous catalogue entry and re-run that
command to roll back. The initial AWS pins use published Git trees rather than
the previous AWS distribution snapshot: formatting and metadata differ, and
some references differ, notably the layout of the CloudWatch Omni guides.

After upgrading from the bundled skills, run `./agent-skills clean-links` to
list stale links owned by this checkout. Add `--apply` to remove only those
links. This leaves real files, personal skills and links from other sources
alone.

### Other dotfiles

- Adding Oh My Zsh custom files (except `secrets.zsh`):

  ```sh
  mv "$HOME/.oh-my-zsh/custom/<file>" "$HOME/code/dotfiles/omz/.oh-my-zsh/custom/"
  ```

  Then refresh the symlinks as below.

- Refresh symlinks after adding or moving files:

  ```sh
  stow --restow --target="$HOME" git zsh shell config agents
  stow --restow --target="$HOME" --ignore='(^|/)secrets\.zsh' omz
  ```

- Remove a package's symlinks:

  ```sh
  stow -D --target="$HOME" <package>
  ```

## Testing

Run `bash tests/test-shell-aliases.sh` with Bash, zsh, and GNU Stow installed.
Run `./validate-agent-skills` and `node --test tests/test-agent-skills.cjs` to
check the skill catalogue and migration.
The checks cover shared aliases and global mise configuration links using
temporary home directories, without installing dotfiles into your real home
directory.

Run `bash tests/test-omz-custom.sh` with GNU Stow installed to check that
both installers link Oh My Zsh custom files without touching `secrets.zsh`.

Run `node tests/test-mise-config.cjs` with Node and mise installed to check the
global tool declarations, platform restrictions and Brewfile migration
without downloading or installing tools.
