# Install CodeMap

[Home](../README.md) · [Install](install.md) · [Usage](usage.md) · [AI assistants](AI.md)

CodeMap needs **Node.js** (developed and tested on Node 26; older versions are untried) and npm.

## Try it without installing

```bash
cd your-project
npx codemap-ui          # reads the current folder and opens it in your browser
```

## Install it

**From npm** (the package is called `codemap-ui`; the command it installs is `codemap`):

```bash
npm install -g codemap-ui
```

**From source:**

```bash
git clone https://github.com/soumya530G/CodeMap.git codemap && cd codemap
npm install        # also builds the web page and the command
npm link           # once: makes the `codemap` command available everywhere
```

Then, in any project folder (for example the terminal inside VS Code):

```bash
codemap            # reads the current folder and opens it in your browser
```

Install once, not per project: nothing is installed into, or written to, your projects. `codemap` picks a free port, opens the page and keeps running until you press `Ctrl+C`. Without linking, `npm run serve -- /path/to/your/project` works from inside the CodeMap folder (run `npm run build` first if you changed anything).

## Updating

CodeMap has no built-in updater (an npm package cannot update itself), so you update it the way you installed it.

| How you installed it                            | Update with                                                                                        |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `npm install -g codemap-ui`                     | `npm install -g codemap-ui@latest`                                                                 |
| `npx codemap-ui`                                | `npx codemap-ui@latest` (plain `npx codemap-ui` can reuse an older copy it kept)                   |
| [mise](https://mise.jdx.dev) (`npm:codemap-ui`) | `mise upgrade --bump npm:codemap-ui` (`--bump` also moves the version written in your `mise.toml`) |
| From source (a clone of the repo)               | `git pull`, then `npm install` and `npm run build`                                                 |

To see what you have: `codemap --version` (from 0.3.0 on; on older releases use `npm ls -g codemap-ui`). The newest release is `npm view codemap-ui version`.

## Shell completion

Press Tab to complete commands (`codemap bl<Tab>` gives `blast`) and flags (`codemap diff --f<Tab>`). Add the line for your shell once, then open a new terminal. It needs `codemap` on your `PATH`, so it is for the installed command, not `npx`.

| Shell      | Add this                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| bash       | `echo 'source <(codemap completion bash)' >> ~/.bashrc`                                                         |
| zsh        | `echo 'source <(codemap completion zsh)' >> ~/.zshrc`                                                           |
| fish       | `codemap completion fish > ~/.config/fish/completions/codemap.fish`                                             |
| PowerShell | `codemap completion powershell \| Out-String \| Invoke-Expression` (put it in your profile: `notepad $PROFILE`) |

## Good to know

- **Several projects at once** (say, two VS Code windows): run `codemap` in each folder. Each gets its own port and browser tab, and ports never clash: it tries the port the project used last time (else 4173), then asks your operating system for any free one.
- **Already running?** Running `codemap` again in a project that is being served just opens the running one.
- **Your own port:** `codemap -p 5000`. An explicit port is respected exactly: if it is busy you get an error, not a surprise.
- **Windows, "Terminate batch job (Y/N)?" on Ctrl+C:** this is Windows, not CodeMap. npm starts `codemap` through a small `.cmd` batch file, and `cmd.exe` asks that question for every npm-installed tool. Answer `Y` and it stops cleanly.
- **Fresh code:** press **Sync latest code** (the two circling arrows, top right), or just reload the page. Only files that changed are read again, and if nothing changed the page loads at once. The button spins while it works, then a small bubble says "Already up to date" or how many files are new, edited and removed.
- **Big projects start faster the second time.** What was read from each file is kept in `~/.config/codemap/parse/` (never inside your project; safe to delete). On a 5,000-file project: about 53 s the first time, about 7 s after a restart, about 1 s for a reload.

<details>
<summary>`codemap: command not found`?</summary>

1. **Did the build run?** After `npm install` there must be a `dist/cli.js` file in the CodeMap folder. If not, run `npm run build` (newer npm versions print a warning about blocked install scripts; the one about `esbuild` is harmless).
2. **Is the command linked?** `ls "$(npm prefix -g)/bin"` should list `codemap`. If it doesn't, run `npm link` again _after_ the build.
3. **Is that folder on your `PATH`?** `echo "$(npm prefix -g)/bin"` must appear in `echo $PATH`. With a version manager (mise, nvm, asdf) you may need a new terminal, or `mise reshim` / `hash -r`.
4. **Is it the current version?** The command needs `"bin"` in `package.json` and a `src/launch.ts` file; an older clone doesn't have them. `git pull`.

Without linking, `npm run serve -- /path/to/your/project` always works from inside the CodeMap folder.
</details>

<details>
<summary>Open it from VS Code with one click (optional)</summary>

Add this to your project's `.vscode/tasks.json`, then run it from **Terminal → Run Task** or the Command Palette (**Tasks: Run Task → codemap**):

```json
{
  "version": "2.0.0",
  "tasks": [{ "label": "codemap", "type": "shell", "command": "codemap", "problemMatcher": [], "isBackground": true }]
}
```

</details>
