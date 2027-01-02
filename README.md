# myquiz

A Kahoot-like quiz platform: create quizzes, host live games with a PIN, and download reports afterwards.

- Backend: Rust (Axum on tokio), PostgreSQL 16, Redis 7, plain WebSockets
- Frontend: React + TypeScript (Vite)
- Deployment: Docker Compose, memory-capped at about 9 GB in total

The work follows the requirements spec (v1.0) and the design document. Requirement IDs such as
`FR-GM-06` or `SEC-15` in code and PRs refer to the spec.

## Repository layout

| Path | What it holds |
| --- | --- |
| `crates/server` | The `myquiz` binary: `myquiz api` (REST) and `myquiz game` (WebSockets) |
| `crates/engine` | Game state machine, answer matching and scoring as pure functions |
| `crates/bundle` | The quiz zip format: safe import and export of a quiz with its images |
| `crates/protocol` | REST and WebSocket message types, exported to TypeScript with ts-rs |
| `migrations/` | PostgreSQL schema (sqlx migrations, applied by `myquiz api` at start) |
| `web/` | React + TypeScript app (Vite, pnpm, Tailwind, i18next with `vi` and `en`) |
| `infra/` | Dockerfiles, Compose files, Caddyfile |

## Running locally

You need Rust (stable), Node 22 with pnpm, and Docker.

```sh
# 1. PostgreSQL and Redis on localhost
docker compose -f infra/docker-compose.dev.yml up -d

# 2. The servers (two terminals). The api applies migrations at start.
cp .env.example .env && set -a && . ./.env && set +a
cargo run -p myquiz -- api
BIND_ADDR=127.0.0.1:8081 cargo run -p myquiz -- game

# 3. The web app on http://localhost:5173 (proxies /api and /ws to the servers)
cd web && pnpm install && pnpm dev
```

Tests: `cargo test --workspace` (database tests run when `DATABASE_URL` and `REDIS_URL` are set) and
`cd web && pnpm test`. Running `cargo test -p myquiz-protocol` regenerates the TypeScript types in
`web/src/generated/`; commit them with the Rust change.

## Running the whole stack

The live site (https://myquiz.dev) runs without Docker on the faculty server and updates itself
from GitHub releases after CI passes on `main`; see [infra/selfhost/README.md](infra/selfhost/README.md).

```sh
cd infra
cp .env.example .env   # set POSTGRES_PASSWORD and REDIS_PASSWORD
docker compose up -d --build
```

Memory limits in `infra/docker-compose.yml` add up to about 9 GB (game 2x1 GB, api 2x0.5 GB,
postgres 3 GB, redis 2 GB, caddy 0.5 GB, plus 0.5 GB reserved for backup and uptime later), under
the 16 GB cap on the production server. Only Caddy publishes ports; PostgreSQL and Redis sit on an
internal network.

### Quizzes are kept 3 weeks

A quiz is deleted 21 days (`RETENTION_DAYS`) after it was last edited or played; its reports stay
for 12 months. Every day at 02:00 Vietnam time one api instance:

- emails each owner 7 days and 1 day before their quizzes go (needs `SMTP_URL`; without it no
  email is sent, and the quiz-list badge and the banner after sign-in still warn them);
- deletes quizzes past their date that are not in a running game, with images no other quiz uses;
- purges quizzes the owner deleted more than 30 days ago, and reports older than 12 months.

Each deletion and each email is written to the audit log. `docker compose exec api myquiz cleanup`
runs it once by hand; `CLEANUP_ENABLED=false` pauses it.

### Playing on phones on the same Wi-Fi

The host screen shows the address players should open. It comes from `JOIN_URL` in
`infra/.env`, or from `PUBLIC_URL` when `JOIN_URL` is empty. With `PUBLIC_URL=http://localhost:8080`,
phones are told to open `localhost`, which points at the phone itself, so set `JOIN_URL` to the laptop's
address on the Wi-Fi:

1. Find the laptop's address: `ipconfig getifaddr en0` on a Mac, `hostname -I` on Linux,
   `ipconfig` on Windows. Say it is `192.168.1.20`.
2. In `infra/.env` set `JOIN_URL=http://192.168.1.20:8080` (with `HTTP_PORT=8080`). Keep
   `PUBLIC_URL=http://localhost:8080` and `COOKIE_SECURE=false` for plain HTTP.
3. `docker compose up -d` to apply it, sign in on the laptop at `http://localhost:8080`, and host.

Only the host signs in, so only `PUBLIC_URL` needs a redirect URI in Google. Google does not accept a
private IP such as `192.168.1.20` as a redirect URI, which is why the two addresses are separate. Phones
must be on the same Wi-Fi, and the laptop's firewall must allow incoming connections on port 8080.

### If Docker cannot resolve deb.debian.org during a build

Some networks (often on macOS with Docker Desktop) give containers a DNS server that does not answer,
so `apt-get` fails with "Temporary failure resolving 'deb.debian.org'". Give Docker public DNS servers:
in Docker Desktop open Settings, then Docker Engine, add `"dns": ["8.8.8.8", "1.1.1.1"]` to the JSON,
and click Apply & restart. On Linux put the same line in `/etc/docker/daemon.json` and restart Docker.

## Skill workshop

Admins make Battle Mode skills at `/skills` (`web/public/skills`). **Save** keeps a draft in the
`workshop_docs` table. **Publish** checks the draft with the battle engine and compares each level with the
skills in games now: damage on one enemy and on groups of 5, 8 and 10, and 5v5 fights won. With **Balance** on (the
start for a new skill, off for one already in games) it scales the damage until a level wins about half of its fights
and takes cooldowns like theirs (`crates/battle/src/balance.rs`), and saves those numbers in the draft too, so a later
publish without it keeps them. `cargo run --release -p myquiz-battle --example publish_check pack.json` shows the same
for a downloaded pack. It also measures how often the skill beats the built-in ones (stronger skills are dealt less
often in the shop; every skill costs the same) and writes a new numbered skill pack (`skill_packs`). A game takes the newest pack when
Battle Mode is turned on and keeps it to the end, so publishing never changes a running game and needs
no release. **File > Load backup** reads a file made by **Download backup**.

The workshop and the arena are plain files in `web/public`. `pnpm build` adds a version to the addresses of the
scripts they load (`web/vite.config.ts`), so browsers and Cloudflare never serve an old script after a release.

Every debuff has four levels, one per skill level T1–T4: `crates/battle/data/debuffs.json` sets its strength, length and
chance, and the most it can take away. The same debuff at the same level renews itself, whichever skill gives it; different
levels run side by side and add up to that cap. `DEBUFFS` in `workshop.js` is a copy for the preview, and a test compares the
two. After changing the numbers, look at `cargo run --release -p myquiz-battle --example debuffs` (time stunned and poisoned)
and write `win_rates.json` again (`examples/win_rates.rs`).

A piece attached to another one plays at each impact, every so many ms while the piece above it moves, or moves along
with it (**When it plays**, saved as `when`: empty, `every` with `evMs`, or `with` with `ldx` / `ldy`). A companion is only
seen; to make it hit, attach a piece to it that plays every so many ms.

**Switch to a new target** (saved as `sw`, off unless ticked) is for a piece that flies to one enemy: Fly, Home, a fan that
converges, Appears anywhere, Over the head, and any second move to a target. When that enemy falls first, the piece turns to
the living enemy nearest to it, from where it is; without the tick it flies on to where the enemy fell and is wasted. The
workshop and the engine follow the same rule (`switchOk` in `workshop.js`, `switches` in `skill.rs`). It makes skills with
many pieces much stronger; publishing with balance on scales their damage back.
`cargo run --release -p myquiz-battle --example switch_target` shows how much for each built-in skill.

The page's pictures, sounds and piece data are not in git. The server serves them from
`data/battle-art/workshop/`: the workshop's own folder (`data.json`, `east.json`, `sounds.json`, `a/`,
`b/`, `c/`, `e/`, `h/`, `ic/`, `m/`, `w/`), copied by hand. A piece needs its picture there for the editor and in
`data/battle-art/sprites/` for the arena.

Bosses (the 19 Boss Hoàng Kim), the leaders of mob waves and the mobs are listed in `crates/battle/data/foes.json` (name, look,
element, size; a boss also has its own `hp` and `atk` multipliers). Their pictures are in
`data/battle-art/foes/`, and the scenery of the snow, willow, maple, bamboo, desert, swamp, lava and cave maps in
`data/battle-art/scenery/scenery2.webp` and `.json`. Without them a fight uses the 11 older enemy looks, and picking one
of these maps keeps the current one.

The workshop draws the same fighters and maps, with their sizes and mob lists from `workshop/w/world.json`: as looks for allies, in map
battles on its Arena page, and through the presets of `web/public/skills/pack-allies.json`. Those join the saved presets until the list is
saved once, so a preset deleted later stays deleted.

The same beasts (`B26` to `B86`), NPCs and bosses (`N01` to `N69`), and the trees, bushes, rocks and plants of the second scenery picture
(`T11` to `T115`) are also skill pieces: a fighter runs in, strikes and leaves, with no HP or MP. Their art is listed in
`web/public/skills/pack-pieces.json`, which the workshop and the arena both read. The engine's part of each is in
`crates/battle/data/pieces.json`, and a test keeps the two in step.

## Admins

Admins can search accounts, suspend or reactivate them, and read the audit
log at `/admin`. A suspended account is signed out, cannot sign in again, and
its running games end within about 10 seconds.

There is no admin by default. After the person has signed in once, grant
the role from the server:

```sh
docker compose exec api myquiz admin someone@uit.edu.vn            # grant
docker compose exec api myquiz admin someone@uit.edu.vn --revoke   # back to a normal user
```

Both are written to the audit log.

## Security checks

The `Security` workflow runs on every pull request, on main and every week:

- **Semgrep** (SAST): Rust, TypeScript, React, secrets and Dockerfile rules.
  Findings rated ERROR fail the build.
- **cargo deny**: licences (permissive only), banned crates and crate
  sources. Known advisories are checked by `cargo audit` in CI.
- **Trivy**: both images. A critical issue that has a fix fails the build;
  high issues and the PostgreSQL and Redis images are reported.
- **OWASP ZAP baseline**: starts the whole stack with Docker Compose and
  scans it. Rules and the reason for each ignore are in `.zap/rules.tsv`.
  The HTML report is attached to the run.

Dependabot opens weekly update PRs for Cargo, npm, Docker and Actions.

## Backups

The faculty server has no backups of its own, so the `backup` service
writes an encrypted copy of the database and the uploaded images every
night at 03:00 (after the 02:00 cleanup), and the files must also be
copied to another machine.

Switch it on at deploy:

1. On your own computer, make a key pair with [age](https://age-encryption.org)
   (`brew install age`): `age-keygen -o myquiz-backup.key`. Keep the key file
   off the server, in a password manager or on two of your own devices.
   Without it no backup can be read.
2. In `infra/.env` on the server set `BACKUP_AGE_RECIPIENT` to the public key
   that `age-keygen` printed (`age1...`), and `BACKUP_UID`/`BACKUP_GID` to
   your user (`id -u`, `id -g`). Create the folder: `mkdir -p infra/backups`.
3. `docker compose --profile backup up -d --build`, then check one backup
   right away: `docker compose run --rm backup now`.

Copy the files off the server, for example from your Mac every morning:

```sh
rsync -a you@server:myquiz/infra/backups/ ~/myquiz-backups/
```

Restore drill (once a month, into a scratch database):

```sh
PGHOST=localhost PGUSER=myquiz PGPASSWORD=... PGDATABASE=myquiz_restore \
  infra/backup/restore.sh myquiz-backup.key myquiz-20261207-0300.dump.age
```

The service is marked unhealthy when the last good backup is over 26
hours old (`docker compose ps`).

## Uptime check

`.github/workflows/uptime.yml` checks the public site every 10 minutes from
GitHub: the home page, `/api/v1/health` (API, database and Redis) and a game
socket handshake. It is off until the repository variable `UPTIME_URL` is set
to the public address. GitHub emails a failed run to whoever last changed
the workflow's schedule.
