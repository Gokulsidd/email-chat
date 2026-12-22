# 05 · Safe Shared-Server Vespa Deployment, Command Manual & Surgical Removal Guide

> **Target Server**: `developer1@iZgw84eq7gww70m65txrucZ` (`8 vCPU Intel Xeon 6982P-C`, `14 GiB RAM`, **`8.8 GiB available`**, **`0B Swap`**, `167 GiB free disk`, Docker `29.10.1`, Git `2.53.0`).
>
> **Core Safety Guarantee**: Every single command in this guide is **strictly scoped to `/opt/vespa-poc` and project `vespa-poc`**. Existing company apps, databases (`ews-chat-postgres-1`, `notebook-surrealdb-1`, `memos`), ports, volumes, and Nginx sites remain **100% untouched** — during install, operation, updates, and full removal.
>
> **Previous**: [`04 · Git Workflow on a Remote Server`](./04-git-workflow-on-remote-server.md) · **Next**: [`06 · Vespa DevOps Command Playbook`](./06-vespa-devops-command-playbook.md) · **General Multi-Server Reference**: [`SERVER_DEPLOYMENT_GUIDE.md`](./SERVER_DEPLOYMENT_GUIDE.md)

---

## Table of Contents

1. [Step 1 — Verified Server Audit & Collision-Free Port Map](#step-1--verified-server-audit--collision-free-port-map)
2. [Step 2 — Kernel Tuning (`vm.max_map_count`)](#step-2--kernel-tuning-vmmax_map_count)
3. [Step 3 — Clone into an Isolated Directory (`/opt/vespa-poc`)](#step-3--clone-into-an-isolated-directory-optvespa-poc)
4. [Step 4 — Configure & Lock Down `.env` (Groq Cloud LLM = 0 Local RAM)](#step-4--configure--lock-down-env-groq-cloud-llm--0-local-ram)
5. [Step 5 — Create `docker-compose.override.yml` & Run Dry-Run Verification](#step-5--create-docker-composeoverrideyml--run-dry-run-verification)
6. [Step 6 — Build & Launch Inside `tmux` + Live Resource Verification](#step-6--build--launch-inside-tmux--live-resource-verification)
7. [Step 7 — Load & Sync Data Safely (Dump Restore or Fresh Upload)](#step-7--load--sync-data-safely-dump-restore-or-fresh-upload)
8. [Step 8 — Expose & Access the UI Safely (4 Proven Options)](#step-8--expose--access-the-ui-safely-4-proven-options)
9. [Step 9 — Post-Deploy End-to-End Verification Checklist](#step-9--post-deploy-end-to-end-verification-checklist)
10. [Step 10 — Safely Pause, Roll Back, or Completely Remove `vespa-poc` (Zero Impact on Existing DBs)](#step-10--safely-pause-roll-back-or-completely-remove-vespa-poc-zero-impact-on-existing-dbs)

---

## Step 1 — Verified Server Audit & Collision-Free Port Map

Already verified on `developer1@iZgw84eq7gww70m65txrucZ`:
- **Existing Company Containers (DO NOT TOUCH)**:
  - `ews-chat-*`: `ews-chat-web-1` (`0.0.0.0:8080`), `ews-chat-backend-1` (`127.0.0.1:8000`), `ews-chat-postgres-1` (`127.0.0.1:5433`), `ews-chat-litellm-1` (`127.0.0.1:4000`), `ews-chat-redis-1` (`127.0.0.1:6380`), `ews-chat-objectstore-1` (`127.0.0.1:9000`).
  - `notebook-*`: `notebook-open_notebook-1` (`0.0.0.0:5055`, `0.0.0.0:8502`), `notebook-surrealdb-1` (`127.0.0.1:8070`).
  - `memos`: `0.0.0.0:5230`.
- **Memory**: `14 GiB` total, `6.1 GiB` used by existing apps, **`8.8 GiB` available**, **`0B` Swap** *(no swap means Linux's OOM killer will immediately terminate a process if total RAM hits 100% — which is why hard `mem_limit` caps in Step 5 are mandatory!)*.

| Service | Default Port (Conflicts!) | Assigned Safe Host Port | Host Binding | RAM Cap |
| :--- | :--- | :---: | :--- | :---: |
| **PostgreSQL 16 (`vespa-poc-db`)** | `5433` *(taken by `ews-chat-postgres-1`)* | **`5439`** | `127.0.0.1` only | `512m` |
| **FastAPI (`vespa-poc-api`)** | `8000` *(taken by `ews-chat-backend-1`)* | **`8009`** | `127.0.0.1` only | `2450m` |
| **Vespa HTTP (`vespa-poc-vespa`)** | `8080` *(taken by `ews-chat-web-1`)* | **`8089`** | `127.0.0.1` only | `4608m` |
| **Vespa Config (`vespa-poc-vespa`)** | `19071` | **`19079`** | `127.0.0.1` only | *(shared with Vespa)* |
| **Next.js UI (`vespa-poc-frontend`)** | `3000` | **`3080`** | `0.0.0.0` (or `127.0.0.1` behind Nginx) | `256m` |
| **Total Ceiling** | — | — | Only `3080` exposed | **`7.67 GiB`** *(inside `8.8 GiB` free)* |

### Commands
```bash
docker compose version
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
sudo ss -tulpn | grep -E ':(3080|5439|8009|8089|19079)\b' || echo "All 5 ports are FREE!"
free -h
```

#### Command Breakdown & Pro Tricks
1. **`docker compose version`**
   - **Why we use it**: Confirms Docker Compose **v2** (`v2.24+`) is installed. Older `docker-compose` v1 does **not** support the `ports: !override` YAML tag we need in Step 5.
   - **What it does**: Read-only check printing the Compose plugin version.
   - **Related commands & tricks**: `docker --version` (Docker Engine version); `docker info | grep -E "Cgroup|Memory|CPUs"` (verifies cgroup memory limits are supported by the kernel).
2. **`docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"`**
   - **Why we use it**: Gives a clean inventory of every running container and its occupied ports on the shared host so you never accidentally collide with a teammate's service.
   - **What it does**: `--format "table ..."` uses Go templates to display only container name, health status, and port mappings in aligned columns (no ugly line-wrapping).
   - **Related commands & tricks**: Add `-a` (`docker ps -a ...`) to also see stopped containers; use `docker ps --filter "name=vespa-poc"` to view **only** your own containers.
3. **`sudo ss -tulpn | grep -E ':(3080|5439|8009|8089|19079)\b' || echo "All 5 ports are FREE!"`**
   - **Why we use it**: Checks the Linux kernel socket table (including non-Docker apps like Nginx, systemd services, or Python scripts) to guarantee all 5 ports are genuinely free.
   - **What it does**:
     - `ss` = Socket Statistics (modern, faster replacement for `netstat`).
     - `-t` = TCP sockets, `-u` = UDP sockets, `-l` = listening only, `-p` = show owning process/PID (needs `sudo`), `-n` = numeric ports (skip slow DNS lookups).
     - `grep -E ':(3080|...)\b'` = extended regex matching exact port numbers (`\b` = word boundary so `:3080` doesn't falsely match `:30801`).
     - `|| echo "..."` = if `grep` finds 0 matches (exit code 1), print confirmation that all 5 ports are free.
   - **Related commands & tricks**: `sudo ss -tulpn | sort -k5` lists every open port sorted by address; `sudo lsof -i :8080` shows the exact binary holding port `8080`.
4. **`free -h`**
   - **Why we use it**: Shows real usable RAM (`available` column) and whether Swap exists before allocating memory.
   - **What it does**: `-h` formats bytes into human-readable `GiB`/`MiB`. Always read **`available`** (not `free`), because Linux caches disk pages in `buff/cache` and reclaims them automatically when apps need RAM.
   - **Related commands & tricks**: `watch -n 2 free -h` refreshes memory live every 2 seconds (`Ctrl+C` to exit).

---

## Step 2 — Kernel Tuning (`vm.max_map_count`)

### Command
```bash
sysctl vm.max_map_count
```

#### Command Breakdown & Pro Tricks
- **Why we use it**: Vespa's C++ `searchnode` (Proton) uses `mmap` heavily for HNSW vector graphs, inverted indexes, and `paged` cold attributes. Linux defaults to `65530`, which can crash Vespa under large corpora; Vespa recommends `>= 262144`.
- **What it does**: Read-only kernel parameter lookup. On `iZgw84eq7gww70m65txrucZ`, this already returns **`vm.max_map_count = 1048576`** — **no change required!**
- **Related commands & tricks** *(for other fresh Linux servers where it returns `< 262144`)*:
  - Apply temporarily until reboot: `sudo sysctl -w vm.max_map_count=262144`
  - Persist across reboots cleanly in a drop-in file (never overwrite `/etc/sysctl.conf`): `echo "vm.max_map_count=262144" | sudo tee /etc/sysctl.d/99-vespa.conf && sudo sysctl --system`

---

## Step 3 — Clone into an Isolated Directory (`/opt/vespa-poc`)

### Commands
```bash
sudo mkdir -p /opt/vespa-poc
sudo chown -R "$USER:$USER" /opt/vespa-poc
git clone https://github.com/Gokulsidd/email-chat.git /opt/vespa-poc
cd /opt/vespa-poc
git checkout v0.9.0   # Optional: pin to verified release tag v0.9.0 (or stay on main)
```

#### Command Breakdown & Pro Tricks
1. **`sudo mkdir -p /opt/vespa-poc`**
   - **Why we use it**: `/opt/` is the Linux Filesystem Hierarchy Standard location for self-contained optional/third-party apps. Putting our project in its own dedicated directory ensures total separation from `/home/`, `/srv/`, or other company repos.
   - **What it does**: `sudo` grants root permission to create a folder inside `/opt`; `-p` creates parent folders if needed and avoids erroring if the directory already exists.
   - **Related commands & tricks**: `ls -la /opt` shows what else lives in `/opt` so you confirm zero name overlap.
2. **`sudo chown -R "$USER:$USER" /opt/vespa-poc`**
   - **Why we use it**: Because `sudo mkdir` created the folder owned by `root:root`, transferring ownership to your user (`developer1`) lets you run `git`, `nano`, and `docker compose` without ever needing `sudo` inside the project (avoiding root-owned `.git` or file permission nightmares).
   - **What it does**: `chown` = change owner; `-R` = recursive; `"$USER:$USER"` automatically expands to `developer1:developer1`.
   - **Related commands & tricks**: `ls -ld /opt/vespa-poc` verifies owner & group on the directory itself (`-d` inspects the folder rather than its contents).
3. **`git clone https://github.com/Gokulsidd/email-chat.git /opt/vespa-poc`**
   - **Why we use it**: Pulls the exact verified codebase directly into `/opt/vespa-poc`.
   - **What it does**: Clones the repository history, branches, and tags into the target path.
   - **Related commands & tricks**:
     - Faster shallow clone (saves disk & time on slow networks): `git clone --depth 1 --branch v0.9.0 https://github.com/Gokulsidd/email-chat.git /opt/vespa-poc`
     - Verify where you are after cloning: `git status && git log -n 3 --oneline`
4. **`git checkout v0.9.0`** *(Optional)*
   - **Why we use it**: Pins the server to an immutable, tested release tag (`v0.9.0`) instead of a moving branch.
   - **What it does**: Checks out the exact commit tagged `v0.9.0` (detached HEAD state, which is normal and safe for production servers).
   - **Related commands & tricks**: Return to latest `main` anytime with `git checkout main && git pull --ff-only`; view all available release tags with `git tag -l --sort=-v:refname`.

---

## Step 4 — Configure & Lock Down `.env` (Groq Cloud LLM = 0 Local RAM)

### Commands
```bash
cd /opt/vespa-poc
cp .env.example .env
nano .env
chmod 600 /opt/vespa-poc/.env
```

Set these exact values inside `/opt/vespa-poc/.env` (replace `CHANGE_ME_STRONG_DB_PASSWORD` and your Groq `gsk_...` key):

```dotenv
APP_NAME=Vespa AI Enterprise RAG
APP_ENV=production
LOG_LEVEL=INFO
LOG_FORMAT=json

# Isolated PostgreSQL credentials (change password!)
POSTGRES_USER=vespa_user
POSTGRES_PASSWORD=CHANGE_ME_STRONG_DB_PASSWORD
POSTGRES_DB=vespa_poc
POSTGRES_HOST=db
POSTGRES_PORT=5432
POSTGRES_HOST_PORT=5439

# Collision-free host ports for iZgw84eq7gww70m65txrucZ (avoids ews-chat 5433/8000/8080)
API_HOST_PORT=8009
FRONTEND_HOST_PORT=3080
NEXT_PUBLIC_API_BASE_URL=/api/backend

# Vespa 8 Engine (CRITICAL: internal Docker URLs stay 8080/19071; host ports MUST be 8089/19079!)
VESPA_URL=http://vespa:8080
VESPA_CONFIG_URL=http://vespa:19071
VESPA_HTTP_PORT=8089
VESPA_CONFIG_PORT=19079
VESPA_NAMESPACE=poc
VESPA_DOCUMENT_TYPE=doc
VESPA_EMAIL_TYPE=email
ENRON_CSV_PATH=/data/enron/emails.csv

# LangGraph + FastEmbed ONNX (CPU)
RAG_AGENT_MODE=langgraph
RAG_MAX_TOOL_ITERATIONS=3
QUERY_EMBEDDER_BACKEND=fastembed
QUERY_EMBEDDER_MODEL=BAAI/bge-base-en-v1.5
VESPA_VECTOR_DIMENSIONS=768
RERANKER_ENABLED=true
RERANKER_MODEL=BAAI/bge-reranker-base
RERANKER_MIN_SCORE=-5.5

# Zero-GPU Cloud LLM via Groq (uses 0 B RAM & 0 B VRAM on the server!)
RAG_LLM_PROVIDER=groq
GROQ_API_KEY=gsk_YOUR_GROQ_KEY_HERE
GROQ_BASE_URL=https://api.groq.com/openai/v1
GROQ_MODEL=openai/gpt-oss-120b
```

#### Command Breakdown & Pro Tricks
1. **`cp .env.example .env`**
   - **Why we use it**: Creates your untracked local environment file from the tracked template. `.env` is in `.gitignore`, so your secrets can never be accidentally pushed to GitHub.
   - **What it does**: Copies `.env.example` to `.env` without modifying the original template.
2. **`nano .env`**
   - **Why we use it**: Opens `.env` directly on the server so your `GROQ_API_KEY` and DB password never appear in bash history (`~/.bash_history`).
   - **What it does**: Opens the beginner-friendly terminal editor.
   - **Nano Pro Tricks**:
     - Save: `Ctrl+O` → `Enter`
     - Exit: `Ctrl+X`
     - Search inside file: `Ctrl+W` → type `VESPA_HTTP_PORT` → `Enter`
     - Delete an entire line: `Ctrl+K` (paste back with `Ctrl+U`)
     - Jump to end of file: `Alt+/`
3. **`chmod 600 /opt/vespa-poc/.env`**
   - **Why we use it**: **Mandatory security hygiene on a shared server.** By default new files are `644` (`rw-r--r--`), meaning other Linux users on the machine could run `cat /opt/vespa-poc/.env` and steal your Groq API key!
   - **What it does**: Sets Unix permissions to `rw-------` (`6` = owner read+write, `0` = group none, `0` = others none).
   - **Related commands & tricks**:
     - Verify permissions: `ls -la /opt/vespa-poc/.env` (should begin with `-rw-------`).
     - **Safe Port Verification (never prints secrets!)**:
       ```bash
       grep -E '^(POSTGRES_HOST_PORT|API_HOST_PORT|FRONTEND_HOST_PORT|VESPA_HTTP_PORT|VESPA_CONFIG_PORT|VESPA_URL|RAG_LLM_PROVIDER)=' /opt/vespa-poc/.env
       ```
     - **Fast 1-line `sed` fix** if you ever spot a wrong port in `.env` (for example `VESPA_HTTP_PORT=8080` left over from `.env.example`):
       ```bash
       sed -i 's/^VESPA_HTTP_PORT=.*/VESPA_HTTP_PORT=8089/' /opt/vespa-poc/.env
       ```
       *(`-i` edits in-place; `^` anchors to start of line so it only replaces `VESPA_HTTP_PORT=...` and never touches `VESPA_URL=http://vespa:8080`!)*

---

## Step 5 — Create `docker-compose.override.yml` & Run Dry-Run Verification

Because this shared server has **`8.8 GiB` available** and **`0B Swap`**, this gitignored override file enforces two critical guardrails **without ever modifying tracked `docker-compose.yml`**:
1. **Replaces default host ports** via `ports: !override` and binds DB/Vespa/API strictly to `127.0.0.1` — zero collision with `ews-chat-*` (`5433/8000/8080`) and zero public exposure of internal ports.
2. **Enforces hard RAM (`7.67 GiB` ceiling) & CPU caps** so our stack can never OOM-kill or starve `ews-chat-*`, `notebook-*`, or `memos`.

### Commands
```bash
cat <<'EOF' > /opt/vespa-poc/docker-compose.override.yml
services:
  db:
    ports: !override
      - "127.0.0.1:${POSTGRES_HOST_PORT:-5439}:5432"
    mem_limit: 512m
    cpus: 1.5

  vespa:
    ports: !override
      - "127.0.0.1:${VESPA_HTTP_PORT:-8089}:8080"
      - "127.0.0.1:${VESPA_CONFIG_PORT:-19079}:19071"
    mem_limit: 4608m
    cpus: 3.5

  api:
    ports: !override
      - "127.0.0.1:${API_HOST_PORT:-8009}:8000"
    mem_limit: 2450m
    cpus: 2.0

  frontend:
    # Keep 0.0.0.0 for direct LAN/port access, OR switch to 127.0.0.1 if behind Nginx on 80/443
    ports: !override
      - "0.0.0.0:${FRONTEND_HOST_PORT:-3080}:3000"
    mem_limit: 256m
    cpus: 1.0
EOF
```

### Mandatory Dry-Run Verification (ALWAYS run before `docker compose up`!)
```bash
cd /opt/vespa-poc
docker compose config | grep -E "(published|host_ip|mem_limit|cpus|container_name)"
```

#### Command Breakdown & Pro Tricks
1. **`cat <<'EOF' > /opt/vespa-poc/docker-compose.override.yml ... EOF`**
   - **Why we use it**: Docker Compose automatically merges `docker-compose.override.yml` on top of `docker-compose.yml`. Keeping server-specific port/RAM overrides here keeps `git status` clean so future `git pull` updates never suffer merge conflicts.
   - **What it does**:
     - `<<'EOF'` = single-quoted heredoc. The quotes around `'EOF'` are **crucial**: they stop Bash from expanding `${VESPA_HTTP_PORT:-8089}` prematurely, leaving it intact for Docker Compose to evaluate from `.env`!
     - `ports: !override` = Compose v2 tag that **replaces** the base `ports:` list instead of appending to it (without `!override`, Docker would try to bind BOTH `8080` and `8089`!).
     - `${VAR:-fallback}` = uses `VAR` from `.env` if set; otherwise uses `fallback`. *(Gotcha: if `.env` still has `VESPA_HTTP_PORT=8080`, Docker will use `8080`, which is why the dry-run check below is gold!)*
2. **`docker compose config | grep -E "(published|host_ip|mem_limit|cpus|container_name)"`**
   - **Why we use it**: **Zero-risk dry run.** Lets you inspect the exact merged YAML Docker *will* execute without creating a single container or touching any port.
   - **What it does**: `docker compose config` validates YAML syntax, merges `docker-compose.yml` + `docker-compose.override.yml`, interpolates `.env`, and prints the final effective spec (converting `mem_limit` to bytes: `512m`=`536870912`, `2450m`=`2569011200`, `4608m`=`4831838208`, `256m`=`268435456`).
   - **Expected Green Output**: Only `5439`, `8009`, `8089`, `19079` (all `127.0.0.1`) and `3080` (`0.0.0.0`) — **never** `5433`, `8000`, or `8080`!
   - **Related commands & tricks**: `docker compose config --services` lists all service names; `docker compose config --volumes` lists the exact volume names Compose manages.

---

## Step 6 — Build & Launch Inside `tmux` + Live Resource Verification

### Commands
```bash
# 1. Start a persistent tmux session so the 3-5 min build survives SSH/PuTTY drops
tmux new -s vespa-deploy

# 2. Build & start ONLY vespa-poc containers and wait for all healthchecks to turn green
cd /opt/vespa-poc
docker compose up -d --build --wait
```

Once `docker compose up` finishes, run these 3 read-only checks:
```bash
docker compose ps -a
docker stats --no-stream vespa-poc-db vespa-poc-vespa vespa-poc-api vespa-poc-frontend
free -h
```

### Real-World Recovery: If `vespa-poc-vespa-init` Exits `1` at `~313s` on First Cold Boot

On the very first cold boot on a CPU-capped shared server (`cpus: 3.5`), Vespa initializes its embedded ONNX Runtime graph and can take just over `VESPA_DEPLOY_TIMEOUT=300` seconds before flipping from `initializing` to `up`. When that happens, Docker Compose reports:
- `vespa-poc-vespa-init Error ... exit 1 (313.5s)`
- `vespa-poc-api` / `vespa-poc-frontend not started: condition "service_completed_successfully" not met`

**Do NOT rebuild or wipe volumes!** First verify Vespa didn't OOM and finished booting:
```bash
cd /opt/vespa-poc
docker compose logs --tail=60 vespa-init
docker compose logs --tail=60 vespa
docker inspect vespa-poc-vespa --format "Status={{.State.Status}} OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}} Restarts={{.RestartCount}}"
```

If you see `Status=running OOMKilled=false ExitCode=0 Restarts=0` and Vespa's log shows `Changing health status code from 'initializing' to 'up'` (`Application config generation: 2`), simply re-run without `--build`:
```bash
docker compose up -d --wait
```
`vespa-init` will see `http://vespa:8080` is already `up`, exit `0` in ~8 seconds, and automatically start `vespa-poc-api` and `vespa-poc-frontend`.

### Verified Healthy Baseline (Recorded on `iZgw84eq7gww70m65txrucZ`)
| Container | Expected Status | Observed Idle RAM / Limit | Port Binding |
| :--- | :--- | :---: | :--- |
| `vespa-poc-db` | `Up (healthy)` | `~28 MiB / 512 MiB` | `127.0.0.1:5439->5432` |
| `vespa-poc-vespa` | `Up (healthy)` | `~3.45 GiB / 4.5 GiB` | `127.0.0.1:8089->8080`, `127.0.0.1:19079->19071` |
| `vespa-poc-vespa-init` | `Exited (0)` | *(one-shot schema deployer)* | — |
| `vespa-poc-api` | `Up (healthy)` | `~223 MiB / 2.39 GiB` | `127.0.0.1:8009->8000` |
| `vespa-poc-frontend` | `Up (healthy)` | `~107 MiB / 256 MiB` | `0.0.0.0:3080->3000` |
| **Host `free -h`** | **`available >= 2 GiB`** | **`~5.1 GiB available`** (`0B Swap`) | Zero impact on `ews-chat`/`notebook`/`memos` |

#### Command Breakdown & Pro Tricks
1. **`tmux new -s vespa-deploy`**
   - **Why we use it**: If your Wi-Fi or PuTTY drops during a 5-minute `docker compose up --build`, Linux normally sends `SIGHUP` and kills your running command. Inside `tmux`, the session stays alive on the server until you reconnect!
   - **What it does**: Creates a named (`-s`) terminal multiplexer session called `vespa-deploy`.
   - **`tmux` Pro Tricks**:
     - **Detach safely** (leave it running in background): press `Ctrl+B`, release, then press `D`.
     - **List sessions**: `tmux ls`
     - **Re-attach after reconnect**: `tmux attach -t vespa-deploy`
     - **Scroll up inside tmux**: press `Ctrl+B`, then `[` (use arrow keys / PageUp; press `q` to exit scroll mode).
     - **Exit & close session cleanly** when finished: type `exit`.
2. **`docker compose up -d --build --wait`**
   - **Why we use it**: Builds and starts **only** the services defined in `/opt/vespa-poc/docker-compose.yml` inside their own isolated bridge network (`vespa-poc_vespa_poc_net`).
   - **What it does**:
     - `-d` = detached mode (containers run in background after startup).
     - `--build` = builds fresh images for `api`, `vespa-init`, and `frontend` from the Dockerfiles.
     - `--wait` = blocks until every container with a `healthcheck` reports `(healthy)` and `vespa-init` exits `0`, returning non-zero immediately if anything fails.
   - **Related commands & tricks**:
     - **Rebuild only 1 service** after a code change (fast, zero impact on Vespa/DB): `docker compose up -d --build frontend` or `docker compose up -d --build api`
     - **Watch live startup logs** in another SSH tab: `docker compose logs -f --tail=100 vespa vespa-init api` (`Ctrl+C` exits log view without stopping containers!)
     - **Check why a single container failed**: `docker compose logs --tail=200 vespa-init`
3. **`docker compose ps`**
   - **Why we use it**: Shows status, health, and ports for **only** `vespa-poc-*` containers.
   - **What it does**: Expect `vespa-poc-db`, `vespa-poc-vespa`, `vespa-poc-api`, `vespa-poc-frontend` all `Up (healthy)` (note: `vespa-poc-vespa-init` is a one-shot schema deployer, so it won't show unless you pass `-a`, where it shows `Exited (0)`).
4. **`docker stats --no-stream vespa-poc-db vespa-poc-vespa vespa-poc-api vespa-poc-frontend`**
   - **Why we use it**: Confirms actual live RAM usage vs our `mem_limit` caps right after boot.
   - **What it does**: `--no-stream` prints a single snapshot and exits immediately (instead of looping forever). Passing explicit container names ensures clean output focused only on our stack.
   - **Related commands & tricks**: Drop `--no-stream` for a live `top`-like dashboard (`Ctrl+C` to exit); check `free -h` right after and confirm **`available >= 2 GiB`**.

---

## Step 7 — Load & Sync Data Safely (Dump Restore or Fresh Upload)

### Option A — Clone Your Exact Local Corpus (`pg_dump` → WinSCP/`scp` → `pg_restore`)

**1. On your Windows laptop** (PowerShell inside your local `vespa-poc` folder):
```powershell
# CRITICAL: Never use `> vespa_poc_dump.dump` in Windows PowerShell 5.1!
# PowerShell's `>` re-encodes binary stdout as UTF-16LE and corrupts `-Fc` archives.
# Instead, write inside the container with `-f` and copy raw bytes out via `docker cp`:
docker compose exec -T db pg_dump -U vespa_user -d vespa_poc -Fc -f /tmp/vespa_poc_dump.dump
docker cp vespa-poc-db:/tmp/vespa_poc_dump.dump .\vespa_poc_dump.dump
docker compose exec -T db rm -f /tmp/vespa_poc_dump.dump

# Verify dump file size (should be tens/hundreds of MB, not 0 B)
(Get-Item .\vespa_poc_dump.dump).Length / 1MB
```

**2. Transfer `vespa_poc_dump.dump`** to `/tmp/vespa_poc_dump.dump` (or `/home/developer1/`) on `iZgw84eq7gww70m65txrucZ`:
- **WinSCP (Recommended when authenticating with PuTTY `dev1.ppk`)**: Connect as `developer1` using `dev1.ppk`, click the `/` toolbar icon to open `/tmp/` (or drop directly into `/home/developer1/`), and drag `vespa_poc_dump.dump` across. *(While uploading, WinSCP writes a `.filepart` file; wait until it finishes and renames to `vespa_poc_dump.dump`.)*
- **OpenSSH `scp` (if using an OpenSSH key/password)**: Run `scp vespa_poc_dump.dump developer1@<SERVER_IP>:/tmp/vespa_poc_dump.dump` and type **`yes`** literally at the host-key fingerprint prompt (pressing Enter alone fails host key verification).

**3. On the Linux server** (confirm the file arrived first, then restore & reset sync flags):
```bash
cd /opt/vespa-poc
ls -lh /tmp/vespa_poc_dump.dump

# 1. Restore cleanly into vespa-poc-db (if uploaded to ~/, use < ~/vespa_poc_dump.dump)
docker compose exec -T db pg_restore -U vespa_user -d vespa_poc --clean --if-exists --no-owner < /tmp/vespa_poc_dump.dump

# 2. Mark restored rows as unsynced so the remote Vespa indexes them
docker compose exec -T db psql -U vespa_user -d vespa_poc -c \
  "UPDATE emails SET vespa_synced = FALSE, vespa_synced_at = NULL; UPDATE documents SET vespa_synced = FALSE;"

# 3. Verify row counts & delete the temp dump immediately
docker compose exec -T db psql -U vespa_user -d vespa_poc -c \
  "SELECT count(*) AS emails FROM emails; SELECT count(*) AS docs FROM documents;"
rm -f /tmp/vespa_poc_dump.dump
```

**4. Sync gently to Vespa** (capped at `concurrency: 4` on port `8009` so shared-server CPU stays calm):
```bash
curl -X POST http://127.0.0.1:8009/api/v1/sync/start \
  -H "Content-Type: application/json" \
  -d '{"mode":"incremental","batch_size":500,"concurrency":4}'

# Monitor live progress from CLI (or in the UI at /sync)
curl -s http://127.0.0.1:8009/api/v1/sync/status | python3 -m json.tool
```

#### Command Breakdown & Pro Tricks
1. **`pg_dump ... -Fc -f /tmp/vespa_poc_dump.dump` + `docker cp`**
   - **Why we use it**: Exports a fast, compressed, binary snapshot of your local PostgreSQL emails & documents (~5× smaller than raw SQL) while **completely avoiding Windows PowerShell 5.1's `>` UTF-16LE encoding bug** (which causes `pg_restore: error: input file does not appear to be a valid archive`).
   - **What it does**:
     - `exec -T db` = runs inside the `vespa-poc-db` container with TTY disabled (`-T`).
     - `-Fc -f /tmp/vespa_poc_dump.dump` = writes PostgreSQL custom binary archive directly to disk inside the container without passing through PowerShell's text pipeline.
     - `docker cp` = copies raw bytes untouched to your Windows folder; the trailing `rm -f` cleans up `/tmp` inside the local container.
2. **`docker compose exec -T db pg_restore -U vespa_user -d vespa_poc --clean --if-exists --no-owner < /tmp/vespa_poc_dump.dump`**
   - **Why we use it**: Restores your local data **exclusively** into `vespa-poc-db` (never touches `ews-chat-postgres-1`, which is a completely separate container and Docker volume).
   - **What it does**:
     - `--clean` = drops existing `vespa_poc` tables before recreating them so there are no duplicate primary key errors.
     - `--if-exists` = prevents harmless errors if a table doesn't exist yet on a fresh DB.
     - `--no-owner` = skips role-ownership commands so restore succeeds even if the DB username differs.
3. **`psql ... -c "UPDATE emails SET vespa_synced = FALSE..."`**
   - **Why we use it**: Your local dump had `vespa_synced = TRUE` (because your laptop's Vespa indexed them), but the remote server's Vespa starts empty! Resetting the flag tells the sync worker to compute fresh `768d bfloat16` vectors and feed them into the remote Vespa.
   - **What it does**: `-c "..."` executes one SQL string non-interactively and exits.
   - **Related commands & tricks**: Check row counts right away:
     ```bash
     docker compose exec -T db psql -U vespa_user -d vespa_poc -c "SELECT count(*) AS emails FROM emails; SELECT count(*) AS docs FROM documents;"
     ```
4. **`rm -f /tmp/vespa_poc_dump.dump`**
   - **Why we use it**: Cleans up temporary dump files so `/tmp` doesn't waste shared disk space or leave raw email data sitting outside Docker.
   - **What it does**: `-f` deletes the exact file silently without prompting.
5. **`curl -X POST http://127.0.0.1:8009/api/v1/sync/start ...`**
   - **Why we use it**: Triggers the FastAPI background sync manager on our isolated localhost port `8009` with gentle CPU concurrency (`4` workers instead of saturating all `8` vCPUs).
   - **What it does**: `-X POST` sends an HTTP POST; `-H` sets JSON header; `-d` sends the JSON body.
   - **Related commands & tricks**:
     - Poll live sync progress from CLI: `curl -s http://127.0.0.1:8009/api/v1/sync/status | python3 -m json.tool`
     - Pause sync anytime if the server gets busy: `curl -X POST http://127.0.0.1:8009/api/v1/sync/stop`

### Option B — Fresh Upload (Zero Dump Transfer)
Skip Option A completely — open **`/connectors`** in your browser and drag-and-drop `.pdf`, `.docx`, `.xlsx`, `.eml`, or `.txt` files directly into OneDrive, Laserfiche, Outlook, or Exchange!

---

## Step 8 — Expose & Access the UI Safely (4 Proven Options)

> **Firewall Fact Verified on `iZgw84eq7gww70m65txrucZ`**: Inbound TCP `3080` is blocked by the cloud Security Group (`ERR_CONNECTION_TIMED_OUT`), while Nginx serves ports `80`/`443` and SSH serves port `22`. Use **Option 1 (PuTTY SSH Tunnel)** for immediate private access today, and cut over to **Option 2 (Nginx Subdomain + HTTPS)** as soon as your DNS admin adds the `A` record.

### Option 1 — PuTTY SSH Port-Forwarding Tunnel (Instant, Private, Zero Firewall/DNS Setup — Recommended While Waiting for DNS!)

Works immediately over your existing SSH session (`dev1.ppk`) with **zero DNS, zero Nginx changes, and zero public exposure**:

1. Open **PuTTY** and load your saved server session (`developer1@<SERVER_IP>` + `dev1.ppk`).
2. Navigate to **Connection → SSH → Tunnels**.
3. Enter:
   - **Source port**: `3080` *(use `3081` if your local laptop already has a service on `3080`)*
   - **Destination**: `127.0.0.1:3080`
   - Leave **Local** and **Auto** selected → click **Add** (you will see `L3080 127.0.0.1:3080`).
4. Click **Open** and log in.
5. Open **`http://localhost:3080`** in Chrome on Windows! *(Stays active as long as that PuTTY window stays open.)*

*(CLI equivalent if using OpenSSH with a `.pem` key: `ssh -N -L 3080:127.0.0.1:3080 developer1@<SERVER_IP>`.)*

---

### Option 2 — Clean Company Subdomain via Existing Nginx (Best Permanent Production URL)

#### 2.1 Audit Existing Nginx Sites & DNS Provider (Read-Only)
```bash
sudo systemctl status nginx --no-pager
ls -la /etc/nginx/sites-enabled/ /etc/nginx/conf.d/ 2>/dev/null

# IMPORTANT: Use sites-available/* (grep -r on sites-enabled/ returns empty because it doesn't follow symlinks!)
grep -n "server_name" /etc/nginx/sites-available/*

# Check who hosts DNS for your company domain (e.g. domaincontrol.com = GoDaddy)
nslookup -type=ns <yourcompany-domain>

# Check if your new subdomain already resolves to <SERVER_IP>
getent hosts dev.vespa.<yourcompany-domain>
```
*(If `getent hosts` prints nothing, request your DNS admin to add an **`A` record**: Host `dev.vespa` → `<SERVER_IP>`, TTL `600s`. Note: leave `/opt/certbot-godaddy` and all existing `/etc/nginx/sites-available/*` files untouched!)*

#### 2.2 Add Isolated Nginx Site Once DNS Resolves (`getent hosts` prints `<SERVER_IP>`)
Create an **isolated, add-only** site file `/etc/nginx/sites-available/vespa-ai.conf` (**never edit existing company site files!**):
```nginx
server {
    listen 80;
    server_name dev.vespa.<yourcompany-domain>;

    # Optional team login wall (run once: sudo htpasswd -c /etc/nginx/.htpasswd_vespa demo)
    # auth_basic "Vespa AI Enterprise RAG";
    # auth_basic_user_file /etc/nginx/.htpasswd_vespa;

    client_max_body_size 30M;

    # REQUIRED: Zero-buffer SSE streaming so live thinking steps & tokens stream smoothly
    location = /api/backend/api/v1/rag/chat/stream {
        proxy_pass http://127.0.0.1:3080;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_buffering off;
        proxy_cache off;
        chunked_transfer_encoding on;
        gzip off;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }

    location / {
        proxy_pass http://127.0.0.1:3080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 180s;
    }
}
```

Enable safely (**ALWAYS run `nginx -t` before `reload`!**):
```bash
sudo ln -s /etc/nginx/sites-available/vespa-ai.conf /etc/nginx/sites-enabled/vespa-ai.conf
sudo nginx -t && sudo systemctl reload nginx

# Provision free HTTPS via Let's Encrypt once DNS A record resolves:
sudo certbot --nginx -d dev.vespa.<yourcompany-domain>
```
*(Once behind Nginx, tighten `frontend` in `/opt/vespa-poc/docker-compose.override.yml` from `0.0.0.0` to `127.0.0.1:${FRONTEND_HOST_PORT:-3080}:3000` and run `docker compose up -d frontend`.)*

#### Command Breakdown & Pro Tricks
1. **`grep -n "server_name" /etc/nginx/sites-available/*`**
   - **Why we use it**: Shows the exact domain naming convention of every app already hosted on Nginx. Using `sites-available/*` avoids the classic `grep -rn` pitfall where GNU `grep -r` ignores symlinks inside `sites-enabled/` and prints nothing!
2. **`nslookup -type=ns <domain>` & `getent hosts <subdomain>`**
   - **Why we use it**: Identifies which DNS registrar/provider controls the domain (`ns41.domaincontrol.com` = GoDaddy, `*.cloudflare.com` = Cloudflare) and confirms whether the `A` record has propagated before running Certbot.
3. **`sudo ln -s /etc/nginx/sites-available/vespa-ai.conf /etc/nginx/sites-enabled/vespa-ai.conf`**
   - **Why we use it**: Standard Debian/Ubuntu pattern — creates a symbolic link (`-s`) to activate your site while keeping the master config in `sites-available` (makes disabling a 1-second `rm` of the symlink!).
4. **`sudo nginx -t && sudo systemctl reload nginx`**
   - **Why we use it**: **Zero-downtime safety gate.** `nginx -t` syntax-checks every Nginx config file; because of `&&`, `reload` **only** runs if the test passes! And `reload` gracefully applies the new vhost without dropping a single active connection to `ews-chat`, `notebook`, or `memos`.
   - **Trick**: Why `proxy_buffering off;` and `gzip off;` on `/chat/stream`? Without them, Nginx buffers SSE chunks until 4 KiB fills up, making the AI thinking panel appear frozen and pop all at once instead of streaming live word-by-word!

---

### Option 3 — Direct Port URL (Requires Cloud Security Group Whitelist)
Allow inbound TCP `3080` in your Cloud Security Group / firewall **strictly from your company office/VPN IP**, and share directly:
- **`http://<SERVER_IP>:3080`**
*(If you see `ERR_CONNECTION_TIMED_OUT`, port `3080` is still blocked by the cloud firewall — use Option 1 or Option 2 instead.)*

---

### Option 4 — Temporary Public HTTPS Share (Cloudflare Quick Tunnel)
```bash
tmux kill-session -t vespa-tunnel 2>/dev/null || true
tmux new -s vespa-tunnel
docker run --rm --network host cloudflare/cloudflared:latest \
  tunnel --url http://127.0.0.1:3080
```
- **Why we use it**: Gives a temporary HTTPS shareable link (`https://<random>.trycloudflare.com`) without touching firewalls, DNS, or Nginx.
- **Detach safely**: Press `Ctrl+B`, release, then press `D` (**never `Ctrl+C`**, which kills the tunnel).
- **Known Quick-Tunnel Caveats**:
  - **`DNS_PROBE_FINISHED_NXDOMAIN`**: New `trycloudflare.com` subdomains can take 30–60s to propagate (run `ipconfig /flushdns` on Windows and reload; some office/ISP DNS resolvers delay or block `*.trycloudflare.com`, in which case use **Option 1 PuTTY Tunnel**).
  - **`Error 1033`**: Means you opened an old/stopped tunnel URL or the `cloudflared` process exited — check `tmux attach -t vespa-tunnel` for the current URL.
  - **Stop cleanly when done**: `tmux kill-session -t vespa-tunnel`.

---

## Step 9 — Post-Deploy End-to-End Verification Checklist

### Commands
```bash
PORT=3080

# 1. Confirm all 6 UI screens return HTTP 200
for p in / /explorer /sync /hardware /connectors /monitor; do
  printf "%-14s -> HTTP %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$p")"
done

# 2. Confirm 5/5 hardware health & real RAM footprint via API
curl -fsS "http://127.0.0.1:$PORT/api/backend/api/v1/monitor/hardware" | python3 -c \
  "import sys,json; d=json.load(sys.stdin); print('Healthy:', d['summary']['healthy_services'], '/', d['summary']['total_services'], '| Project RAM GiB:', round(d['summary']['project_ram_bytes']/1024**3, 2))"

# 3. Confirm live Groq SSE streaming works end-to-end through Next.js -> FastAPI -> Vespa -> Groq
curl -N -s -X POST "http://127.0.0.1:$PORT/api/backend/api/v1/rag/chat/stream" \
  -H "Content-Type: application/json" \
  -d '{"question":"How many emails and documents are indexed?","mode":"hybrid"}' | head -n 20
```

#### Command Breakdown & Pro Tricks
1. **`curl -s -o /dev/null -w '%{http_code}' ...`**
   - **Why we use it**: Fast smoke test proving Next.js SSR renders all 6 routes cleanly without 500 errors.
   - **What it does**: `-s` = silent progress meter; `-o /dev/null` = discard HTML body; `-w '%{http_code}'` = print only the 3-digit HTTP status code (`200`).
2. **`curl -fsS ... | python3 -c "..."`**
   - **Why we use it**: Verifies the full Next.js `/api/backend` proxy → FastAPI → Vespa metrics proxy → PostgreSQL telemetry chain in one command.
   - **What it does**: `-f` = fail loudly on HTTP 4xx/5xx; `-sS` = silent unless an error occurs (then show the error!). Pipes JSON into a 1-line Python parser so you don't need `jq` installed.
3. **`curl -N -s -X POST .../chat/stream | head -n 20`**
   - **Why we use it**: Proves live Server-Sent Events (`event: status`, `event: trace`, `event: token`) stream progressively through the Next.js proxy with zero buffering.
   - **What it does**: `-N` (`--no-buffer`) disables curl's output buffer so events print the millisecond they arrive; `head -n 20` stops after the first 20 SSE lines.
   - **Pro Trick**: Also verify the existing company services right after launch (`docker ps --format "table {{.Names}}\t{{.Status}}"`) to confirm `ews-chat-*`, `notebook-*`, and `memos` are all still `Up (healthy)` with zero restarts!

---

## Step 10 — Safely Pause, Roll Back, or Completely Remove `vespa-poc` (Zero Impact on Existing DBs)

### Why Our Removal Is 100% Surgical & Safe for `ews-chat-postgres-1`, `notebook-surrealdb-1`, & `memos`
Because `docker-compose.yml` declares `name: vespa-poc`, Docker tags **every single resource** created by this project with the label `com.docker.compose.project=vespa-poc`:
- **Containers**: `vespa-poc-db`, `vespa-poc-vespa`, `vespa-poc-vespa-init`, `vespa-poc-api`, `vespa-poc-frontend`
- **Volumes**: `vespa-poc_postgres_data`, `vespa-poc_vespa_data`, `vespa-poc_enron_data`, `vespa-poc_model_cache`
- **Network**: `vespa-poc_vespa_poc_net`
- **Local Built Images**: `vespa-poc-api`, `vespa-poc-vespa-init`, `vespa-poc-frontend`

Running `docker compose` **from inside `/opt/vespa-poc`** operates **exclusively** on those labeled resources. It is physically incapable of touching `ews-chat-postgres-1`, `notebook-surrealdb-1`, `memos`, or any other project's volumes!

---

### Step 10.0 — Pre-Removal Inspection (Always Look Before You Delete!)
```bash
cd /opt/vespa-poc
docker compose ps -a
docker volume ls --filter label=com.docker.compose.project=vespa-poc
docker network ls --filter label=com.docker.compose.project=vespa-poc
```
- **Why we use it**: Lets you visually verify the **exact** 5 containers, 4 volumes, and 1 network that belong ONLY to `vespa-poc` before running any stop or delete command.
- **What it does**: `--filter label=com.docker.compose.project=vespa-poc` asks the Docker daemon to list strictly resources owned by `vespa-poc` — nothing else.

*(Optional safety net — if you want a backup of your `vespa_poc` PostgreSQL data before wiping it, save a dump to your home folder first:)*
```bash
cd /opt/vespa-poc
docker compose exec -T db pg_dump -U vespa_user -d vespa_poc -Fc > ~/vespa_poc_backup_$(date +%F).dump
```

---

### Choose Your Teardown Level (Pick 1 of the 3 Levels Below)

#### Level 1 — Soft Pause (Instantly Free All ~5–6 GiB RAM, Keep Everything for Instant Restart)
```bash
cd /opt/vespa-poc
docker compose stop
```
- **Why we use it**: Best when the shared server needs extra RAM temporarily (e.g., another team is running a heavy job), and you want to bring `vespa-poc` back in 5 seconds later without rebuilding or re-indexing.
- **What it does**: Gracefully sends `SIGTERM` to **only** `vespa-poc-*` containers, stopping them and immediately returning ~5–6 GiB of RAM to the host. All containers, DB rows, Vespa vectors, and downloaded ONNX models stay intact on disk.
- **Bring it back anytime**: `cd /opt/vespa-poc && docker compose start`

#### Level 2 — Remove Containers & Network, Keep Data Volumes (Clean Reset / Rollback)
```bash
cd /opt/vespa-poc
docker compose down
```
- **Why we use it**: Removes the `vespa-poc-*` containers and `vespa-poc_vespa_poc_net` bridge network cleanly while **preserving** your PostgreSQL database, Vespa index, and FastEmbed model cache volumes.
- **What it does**: Stops and deletes only `vespa-poc` containers + network. Does **NOT** pass `-v`, so all 4 `vespa-poc_*` volumes stay safely on disk.
- **Bring it back anytime**: `cd /opt/vespa-poc && docker compose up -d`

#### Level 3 — Complete Surgical Wipe of `vespa-poc` ONLY (Leaves Server 100% As You Found It!)
Run these commands **in exact order**:

```bash
# 1. Stop & remove ONLY vespa-poc containers, network, 4 vespa-poc volumes, and local built images
cd /opt/vespa-poc
docker compose down -v --rmi local --remove-orphans

# 2. (Optional) Remove the downloaded Vespa base image ONLY if no other app uses vespaengine/vespa
docker rmi vespaengine/vespa 2>/dev/null || true

# 3. Clean up any vespa-poc tmux sessions you created (leaves other tmux sessions untouched)
tmux kill-session -t vespa-deploy 2>/dev/null || true
tmux kill-session -t vespa-tunnel 2>/dev/null || true

# 4. (Only if you added an Nginx site in Step 8 Option 1) Remove ONLY vespa-ai.conf safely
if [ -L /etc/nginx/sites-enabled/vespa-ai.conf ] || [ -f /etc/nginx/sites-available/vespa-ai.conf ]; then
  sudo rm -f /etc/nginx/sites-enabled/vespa-ai.conf /etc/nginx/sites-available/vespa-ai.conf
  sudo nginx -t && sudo systemctl reload nginx
fi

# 5. Leave /opt/vespa-poc first, then delete the isolated project directory
cd ~
rm -rf /opt/vespa-poc
```

#### Command Breakdown & Pro Tricks (Level 3)
1. **`docker compose down -v --rmi local --remove-orphans`**
   - **Why we use it**: The safest, most surgical cleanup command in Docker — deletes 100% of `vespa-poc`'s containers, network, volumes, and custom-built images **without ever touching a single byte of any other project**.
   - **What each flag does**:
     - `down` = stops and removes ONLY `vespa-poc` containers & `vespa-poc_vespa_poc_net`.
     - `-v` (`--volumes`) = deletes ONLY the 4 named volumes declared in `vespa-poc`'s compose file (`vespa-poc_postgres_data`, `vespa-poc_vespa_data`, `vespa-poc_enron_data`, `vespa-poc_model_cache`). **Cannot touch `ews-chat` or `notebook` volumes!**
     - `--rmi local` = deletes ONLY the images built locally by `vespa-poc` (`vespa-poc-api`, `vespa-poc-frontend`, `vespa-poc-vespa-init`) — intentionally **skips** shared base images like `postgres:16-alpine` or `python:3.12-slim` in case `ews-chat` or `notebook` uses them!
     - `--remove-orphans` = cleans up any stale container from an earlier `vespa-poc` compose revision.
2. **`docker rmi vespaengine/vespa 2>/dev/null || true`**
   - **Why we use it**: Reclaims the ~2.4 GiB Vespa base image from disk (`vespaengine/vespa` is not used by `ews-chat`, `notebook`, or `memos`).
   - **Safety built into Docker**: Even if another container *were* using an image, `docker rmi` (without `-f`) refuses to delete an image in use! `2>/dev/null || true` ignores harmless "not found" messages.
3. **`tmux kill-session -t vespa-deploy 2>/dev/null || true`**
   - **Why we use it**: Closes only your named deployment tmux session without disturbing anyone else's tmux sessions.
4. **`sudo rm -f /etc/nginx/sites-enabled/vespa-ai.conf ... && sudo nginx -t && sudo systemctl reload nginx`**
   - **Why we use it**: Removes only the symlink & config file you created, validates Nginx syntax (`-t`), and reloads zero-downtime.
5. **`cd ~ && rm -rf /opt/vespa-poc`**
   - **Why we use it**: Removes the cloned repo, `.env`, and `docker-compose.override.yml`. Running `cd ~` first ensures your shell isn't standing inside the directory you're deleting.
   - **Pro Trick**: Always verify `pwd` and spell the exact path `/opt/vespa-poc` (never use a variable like `rm -rf /$DIR` — if `$DIR` is empty, that becomes `rm -rf /`!).

---

### Step 10.4 — Post-Removal Proof Checklist (Verify Zero Collateral Damage!)

Run these 4 read-only checks right after removal to prove the server is clean and all existing company apps are 100% healthy:

```bash
# 1. Confirm ZERO vespa-poc containers, volumes, or networks remain
docker ps -a --filter "name=vespa-poc"
docker volume ls --filter "name=vespa-poc"
docker network ls --filter "name=vespa-poc"

# 2. Confirm ALL existing company services & DBs are still Up & Healthy!
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

# 3. Confirm RAM & disk space returned to baseline (~8.8 GiB available, ~167 GiB free)
free -h
df -h /

# 4. Confirm our 5 ports are completely closed again
sudo ss -tulpn | grep -E ':(3080|5439|8009|8089|19079)\b' || echo "Clean! All 5 ports released."
```

---

### ⛔ RED-ALERT: Commands You MUST NEVER Run on This Shared Server!

| ⛔ Forbidden Command | Why It Is Catastrophic on a Shared Server | Safe Alternative for `vespa-poc` |
| :--- | :--- | :--- |
| **`docker system prune -a --volumes`** | Deletes **ALL** stopped containers, unused images, AND **any volume belonging to a temporarily stopped company DB** across the entire host! | `cd /opt/vespa-poc && docker compose down -v --rmi local` |
| **`docker volume prune`** | Wipes every Docker volume not currently attached to a running container — can destroy another team's Postgres/SurrealDB data if their container is stopped! | `docker compose down -v` *(scoped strictly to `/opt/vespa-poc`)* |
| **`docker stop $(docker ps -q)`** / **`docker rm -f $(docker ps -aq)`** | Kills and deletes **EVERY container on the entire server** (`ews-chat-*`, `notebook-*`, `memos` all go down instantly!). | `cd /opt/vespa-poc && docker compose stop` or `docker compose down` |
| **`docker builder prune -a`** *(caution)* | Clears shared Docker build cache for all users on the host (won't lose data, but slows down other teams' next builds). | Prefer `docker builder prune --filter "until=24h"` only if disk is critically low. |
| **`sudo systemctl restart docker`** | Restarts the Docker daemon — forcibly interrupts **every** running container (`ews-chat`, `notebook`, `memos`) simultaneously! | Never needed for `vespa-poc`; use `docker compose restart <service>` instead. |
| **`rm -rf /var/lib/docker`** | Nuclear wipe of the entire host's Docker engine, destroying every database and app on the server. | Never run on any shared or production machine. |
