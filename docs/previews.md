# Previews and new apps

For a new website or app the agent calls `start_app`: it puts `server/templates/tanstack-start` in place and opens it beside the chat before a line is written. The agent decides, not a list of words in our code.

What the agent then types shows as it types (`server/src/agent/live.rs`): what has arrived of a `write_file` or `edit_file` is closed into code that works, checked, and put in the file about every 120 ms. Before the tool itself runs the file is as it was, so undo and history only know whole files. It waits for the finished file when the file is new, is in `src/routes/` (a route reloads the whole page), comes as a patch, or the app doesn't run on OJ.

## The kit

`ops/kit.sh <folder>` makes what new apps run on: [OJ](https://github.com/lovablelabs/oj) (runs, reloads and type-checks an app without Node; one fixed version, checked by its sum) and the template's packages. Nothing is cloned or installed when a task starts: the app's `node_modules` holds a link to each package.

- The deploy sends the kit to the VM (`/opt/lovecode-kit`) only when OJ, the template's lockfile or the script changed.
- After changing the template's packages, make its `package-lock.json` again.
- On your own machine: `bash ops/kit.sh ~/.cache/lovecode-kit`, then start the server with `LOVECODE_KIT_DIR=~/.cache/lovecode-kit`.

| Setting | What it does |
| --- | --- |
| `LOVECODE_KIT_DIR` | Where the kit is. Without it, a new app needs Node and an install. |
| `LOVECODE_PREVIEW_DOMAIN` | Previews live at `p-<token>.<domain>`. It needs `*.<domain>` in DNS, which `ops/ai-agent/cloudflare-route.sh` adds. |
| `LOVECODE_PREVIEW_MAX` | How many apps run at once. When all are taken, one nobody has looked at for a minute makes room. |

## What to know

- OJ calls itself experimental. Its version is fixed, and moving to a new one is a change here.
- OJ has no package installer. Where there is no npm, the agent writes with the packages that are here, and a repository with other packages can't show its preview.
- A running app takes 400 to 600 MB, much like with Vite on Node.
- OJ can't build an app that has Nitro in its config yet, so `npm run build` stays with Vite.
