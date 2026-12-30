# lovecode preview on the AgenticOS VM

`.github/workflows/deploy.yml` builds lovecode (Rust server + TanStack Start web
app) and runs it on the same VM as the Linux engine, without touching the engine:

- service `lovecode` on `127.0.0.1:8090`, user `lovecode`, data in `/var/lib/lovecode`
- its own Postgres database `lovecode` (password and JWT secret are generated on
  the VM once, in `/etc/lovecode/lovecode.env`, mode 0640)
- served on `https://lovecode.in` through the existing AgenticOS
  Cloudflare Tunnel; the engine's own hostname is left as it is

Every push to `main` that passes its checks is deployed. To deploy another
branch or an earlier commit: **Actions → Deploy lovecode → Run workflow**. The first deploy after
the rename stops `operon.service`, moves its files and database to `lovecode`,
and rewrites `OPERON_*` names to `LOVECODE_*`. Shell tools in the app stay off
(`LOVECODE_HOST_EXEC` unset), so the agent can't run commands on this VM.

The first admin: sign up and confirm the email, set the repository secret
`LOVECODE_ADMIN_EMAILS` to that address, and run **Actions → Make an admin**. It
sets `users.role` to `admin` in the database, once; nothing reads the secret
afterwards. Admins make further admins in the Console.

Remove it: `sudo systemctl disable --now lovecode && sudo rm -rf /opt/lovecode /etc/lovecode /var/lib/lovecode`
and delete the `lovecode.in` and `www.lovecode.in` DNS records and tunnel hostname in Cloudflare.

## Connect GitHub button (GitHub App)

The installer reuses the GitHub App that aos made on this VM (its
`/var/lib/agenticos/github.json`), unless the repository secrets carry one.
That app needs one addition on GitHub for sign-in: on the app's settings page
add the Callback URL `https://<preview host>/auth/oauth/github/callback`. To
let other people install it, use "Make public" under the app's Advanced
settings.

To use a separate app instead, set these repository secrets:

1. GitHub > Settings > Developer settings > GitHub Apps > New GitHub App.
2. Name it (for example lovecode), Homepage URL: the preview address.
   Callback URL: `https://<preview host>/auth/oauth/github/callback`.
3. Tick "Request user authorization (OAuth) during installation". Untick
   webhook "Active".
4. Repository permissions: Contents read and write, Pull requests read and
   write (Metadata read-only is added for you).
5. Where can it be installed: "Any account" if other people will sign up.
6. Create it. On its page note the App ID and the name in its public URL
   (github.com/apps/<slug>), copy the Client ID, generate a client secret,
   and generate a private key (a .pem file downloads). Base64-encode the .pem
   into one line for `LOVECODE_GITHUB_APP_PRIVATE_KEY`.
7. In this repository: Settings > Secrets and variables > Actions, add
   `LOVECODE_GITHUB_APP_ID`, `LOVECODE_GITHUB_APP_SLUG`,
   `LOVECODE_GITHUB_CLIENT_ID`, `LOVECODE_GITHUB_CLIENT_SECRET`, and
   `LOVECODE_GITHUB_APP_PRIVATE_KEY`, then run "Deploy lovecode" again.
