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

The checked-in [marketplace](.github/plugin/marketplace.json) can be registered
from anywhere with access to this repository:

```sh
copilot plugin marketplace add kelvin-chappell/dotfiles
copilot plugin install personal@personal-agent-skills
```

The marketplace also lists third-party plugins. AWS, direct-style-scala and
Matt Pocock are sourced from pinned upstream plugins; their contents follow
those plugins rather than the previous selection of individual skills.
The find-skills, frontend-design, playwright and socratic-tutor plugins are
checked in under `plugins/`, with their upstream licences and source commits.
The Playwright bundle includes its skills and test agents.

| Plugin | Upstream repository | Commit |
| --- | --- | --- |
| find-skills | `vercel-labs/skills` | `7407f3893ad4dceab546ac002c3ef806e4000c73` |
| frontend-design | `anthropics/skills` | `34040c9c568585f6929bedeaad110ad08f079624` |
| playwright | `microsoft/playwright` | `ebf3a87cd8a677d727782f81e0856cbe9ae84954` |
| socratic-tutor | `janestreet/agent_skills` | `7c6715c29548a3b39d4a9545c698ee4fd17a7213` |

The dev-container installer registers the checkout as a local marketplace and
installs `personal`. With Node.js and Copilot CLI available, you can also run:

```sh
./agent-skills list
./agent-skills register
./agent-skills install playwright
```

If the earlier generated marketplace is already registered, remove it before
registering the checkout or GitHub source. Copilot may require `--force` to
remove it; that also uninstalls its plugins, which must then be reinstalled.
Use only one registration source for `personal-agent-skills` at a time.

Local path plugins load from the checkout in Copilot CLI, so edits take effect
in a new session. Remote marketplace installations use the published repository
and need updating after changes are pushed. Global Copilot instructions and
user-level MCP configuration remain under `agents/.copilot/`, independently
of the plugin.

Start a fresh CLI session and use `/playwright:playwright-cli`, or select an
agent with `/agent playwright:playwright-test-planner`. The Playwright agents
also need a `playwright-test` MCP server (`npx playwright run-test-mcp-server`).
For Dev Containers, WSL or Remote SSH, register and install on the remote host
where Copilot runs.

To update an upstream plugin, review its instructions, scripts, permissions,
external links and licences. Update the SHA in the marketplace for direct
sources. For checked-in plugins, update their files, manifests, licence notices
and source commit records together.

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
