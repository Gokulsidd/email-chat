# 03 · Docker on a Shared Remote Linux Server (Beginner-to-Pro Safe Guide)

> **Critical Context**: Your remote server (`14 GiB` RAM, **`6.1 GiB` already used**, **`8.8 GiB` available**, **`0B` Swap**) is a **shared company dev server**. Other teams' Docker containers, volumes, and networks may already be running on this exact Docker daemon!
>
> **Previous**: [`02 · File Transfer (WinSCP, SCP & SSH)`](./02-file-transfer-winscp-scp-ssh.md) · **Next**: [`04 · Git Workflow on a Remote Server`](./04-git-workflow-on-remote-server.md)

---

## 1. First Thing Every Pro Does: Inspect What ALREADY Exists (Read-Only)

Before starting a single container of your own, run these **100% read-only** inspection commands to see what your company already has running:

```bash
# 1. Check Docker Compose v2 is installed
docker compose version

# 2. See ALL currently running & stopped containers, their names, and occupied ports!
docker ps -a --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

# 3. See live CPU & RAM used by existing containers
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"

# 4. See existing Docker networks & volumes (so you never collide with them)
docker network ls
docker volume ls

# 5. See Docker disk usage (images, containers, volumes, build cache)
docker system df
```

> **What to look for in step #2 (`docker ps -a`)**:
> Write down every host port already bound (e.g. `0.0.0.0:3000`, `0.0.0.0:8000`, `0.0.0.0:8080`, `0.0.0.0:5432`). If port `3000` is already taken by another company app, simply set `FRONTEND_HOST_PORT=3080` (or `3100`) in your `.env`!

---

## 2. How Docker Compose Isolation Works (Why Your Stack Won't Collide)

Our [`docker-compose.yml`](../../docker-compose.yml) already defines `name: vespa-poc`:
- **Containers**: `vespa-poc-db`, `vespa-poc-vespa`, `vespa-poc-vespa-init`, `vespa-poc-api`, `vespa-poc-frontend` (prefixed `vespa-poc-*` so they never clash with generic names like `db` or `api`).
- **Private Network**: `vespa-poc_vespa_poc_net` (completely isolated bridge network — your containers talk to each other over internal DNS `db:5432`, `vespa:8080`, `api:8000` without touching other projects' networks).
- **Named Volumes**: `vespa-poc_postgres_data`, `vespa-poc_vespa_data`, `vespa-poc_enron_data`, `vespa-poc_model_cache`.

**Golden Scoping Rule**: Always `cd /opt/vespa-poc` and use **`docker compose ...`** (never global `docker ...` commands). That guarantees your actions only ever affect `vespa-poc` containers!

---

## 3. Essential Pro Docker Compose Commands (Scoped to `vespa-poc`)

Run all of these from inside `/opt/vespa-poc`:

### Lifecycle
```bash
docker compose up -d --build --wait          # Build, start in background, wait until healthy
docker compose up -d --build --wait api      # Rebuild & restart ONLY the api container (zero DB/Vespa downtime!)
docker compose restart frontend              # Quick restart of 1 container
docker compose stop                          # Pause your containers (keeps everything intact)
docker compose down                          # Stop & remove ONLY your vespa-poc containers & network (KEEPS ALL DATA VOLUMES!)
```

### Monitoring & Debugging
```bash
docker compose ps                            # Status & health of ONLY your project
docker compose logs -f --tail=100 api        # Stream live logs for api (Ctrl+C to exit)
docker compose logs --since 15m vespa        # Last 15 mins of Vespa logs
docker stats --no-stream vespa-poc-db vespa-poc-vespa vespa-poc-api vespa-poc-frontend
```

### Running Commands Inside a Container
```bash
# Run a quick Python check inside api
docker compose exec -T api python -c "import httpx; print(httpx.get('http://vespa:8080/state/v1/health').json())"

# Open PostgreSQL psql prompt inside YOUR db container
docker compose exec db psql -U vespa_user -d vespa_poc

# Open an interactive shell inside api (type 'exit' to leave)
docker compose exec api sh
```

### Inspecting Exact Memory/Config of a Container
```bash
docker inspect vespa-poc-vespa --format '{{.HostConfig.Memory}}'
docker inspect vespa-poc-api --format '{{json .State.Health}}'
```

---

## 4. Protecting a `0B Swap` Shared Server: Hard Memory Limits (`mem_limit`)

Because this server has **`Swap: 0B`** and **`8.8 GiB` available RAM**, **always set `mem_limit` in `docker-compose.override.yml`** (see Guide 05 for the exact file):

| Container | Recommended `mem_limit` | Why |
| :--- | :---: | :--- |
| `vespa-poc-vespa` | `4.5g` | Measured ~`3.5–3.8 GiB` with 81k emails; cap protects the host if sync spikes |
| `vespa-poc-api` | `2.4g` | Measured ~`1.97 GiB` with both ONNX models (`bge-base` + `bge-reranker-base`) |
| `vespa-poc-db` | `512m` | Measured ~`128 MiB` `shared_buffers`; `512m` gives huge headroom |
| `vespa-poc-frontend` | `256m` | Measured ~`93 MiB` Node.js RSS |
| **Total Hard Ceiling** | **`7.67 GiB`** | Fits safely inside `8.8 GiB` available — **guaranteed never to OOM-kill teammates' apps!** |

If any container ever exceeds its own `mem_limit`, Docker cleanly restarts *only that single container* instead of letting Linux OOM-kill another team's production/dev database!

---

## 5. DANGEROUS Docker Commands — NEVER Run These on a Shared Server!

| Command | Why It Is Dangerous on a Shared Server | Safe Alternative |
| :--- | :--- | :--- |
| `docker system prune -a` | Deletes unused images & stopped containers belonging to **other teams**! | `docker image prune --filter "label=..."` or clean only your old `vespa-poc-*` images. |
| `docker volume prune` | Permanently **destroys unattached databases/volumes of other projects**! | Never run globally. Only remove specific `vespa-poc_*` volumes if intentionally resetting your app. |
| `docker compose down -v` | Deletes **YOUR** `postgres_data`, `vespa_data`, and `model_cache` volumes! | Use `docker compose down` (without `-v`) to keep all data safe. |
| `docker stop $(docker ps -q)` | Stops **EVERY container on the entire server** (takes down all other apps)! | Use `cd /opt/vespa-poc && docker compose stop`. |
| `docker network prune` | Can delete custom networks used by stopped teammate stacks. | Let `docker compose down` manage only `vespa-poc_vespa_poc_net`. |
| Binding `0.0.0.0:5433` / `0.0.0.0:8080` | Exposes Postgres/Vespa directly to the internet/LAN without auth! | Bind DB/Vespa/API strictly to `127.0.0.1` in `docker-compose.override.yml`. |
