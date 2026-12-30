# Running lovecode

Every push to `main` is checked, built into one image and started once in CI by
`.github/workflows/web.yml`. With `DEPLOY_HOST` set it is then put on your server. If the new image doesn't
answer within three minutes, the server goes back to the one before.

## The server, once

1. Install Docker with its compose plugin, and a web server that does https
   (Caddy, nginx) and passes your domain on to `127.0.0.1:8080`, streaming
   answers as they come and allowing websockets. In Caddy that is
   `your-domain { reverse_proxy 127.0.0.1:8080 { flush_interval -1 } }`.
2. On Ubuntu 23.10 or newer, let agents' commands be sandboxed:
   `echo kernel.apparmor_restrict_unprivileged_userns=0 | sudo tee /etc/sysctl.d/60-lovecode.conf && sudo sysctl --system`.
3. Make a user for deploys who may use Docker, with an SSH key of its own, and
   a folder that is theirs, `/opt/lovecode`.
4. Put `example.env` there as `.env`, filled in, readable only by that user.
5. No Postgres yet? Copy `compose.yml` there too and run
   `docker compose --profile db up -d db`. Back it up: `pg_dump` each night to
   another machine.

The database's tables are made and updated by the app when it starts.

## GitHub, once

Under Settings > Secrets and variables > Actions:

| | Name | |
| --- | --- | --- |
| Variable | `DEPLOY_HOST` | The server's address. Without it nothing is deployed. |
| Variable | `DEPLOY_USER` | The deploy user |
| Variable | `DEPLOY_DIR`, `DEPLOY_PORT` | Only if not `/opt/lovecode` and 22 |
| Secret | `DEPLOY_SSH_KEY` | That user's private key |
| Secret | `DEPLOY_KNOWN_HOSTS` | What `ssh-keyscan your-server` prints; check it is your server's |

Actions must be on: Settings > Actions > General.

## The first admin

Who runs the platform is a role in the database: `users.role = 'admin'`. Sign up,
confirm your email, then on the server:

```sh
docker compose exec app server make-admin you@your-domain
```

Admins get the Console: people, plans, coupons, model providers and lovecode's
own models. They can make other people admins there.

## PayPal, once

1. At developer.paypal.com make an app; its client id and secret go in `.env`.
2. Add a webhook to it for `https://your-domain/webhooks/paypal`, with the
   events *Billing subscription* (all) and *Payment sale* (all). Its id is
   `PAYPAL_WEBHOOK_ID`.
3. Try it with `PAYPAL_ENV=sandbox` and a sandbox buyer, then change it to
   `live` with the live app's three values.

Plans at PayPal are made by lovecode the first time someone chooses them.

## By hand

```sh
sh update.sh ghcr.io/owner/name:commit   # start a version, old or new
docker compose logs -f app
```

## The terminal agent

`.github/workflows/love.yml` releases `love` when the version in
`cli/Cargo.toml` is one that isn't out yet. Installed ones update themselves
within a day.
