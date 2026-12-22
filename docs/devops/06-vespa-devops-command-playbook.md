# 06 · Vespa AI DevOps Command Playbook (Pre / During / Post & Linux Mastery)

> **Purpose**: Your complete day-to-day operational reference for managing **`vespa-poc` (`/opt/vespa-poc`)** on the shared Linux server (`developer1@iZgw84eq7gww70m65txrucZ`) **plus** the core Linux DevOps commands every production engineer relies on.
>
> **Previous**: [`05 · Safe Shared-Server Vespa Deployment`](./05-vespa-safe-shared-server-deployment.md) · **Docs Hub**: [`docs/README.md`](../README.md)

---

## Quick Architecture Cheat Sheet (`vespa-poc` on Shared Server)

| Layer | Container / Path | Isolated Host Port | Memory Cap | Notes |
| :--- | :--- | :---: | :---: | :--- |
| **PostgreSQL 16** | `vespa-poc-db` | `127.0.0.1:5439` | `512m` | Separate from `ews-chat-postgres-1` (`5433`) |
| **Vespa 8 Engine** | `vespa-poc-vespa` | `127.0.0.1:8089`, `19079` | `4608m` | Separate from `ews-chat-web-1` (`8080`) |
| **Vespa Schema Init** | `vespa-poc-vespa-init` | — | *(one-shot)* | Deploys `/vespa/app` via `deploy.py`, exits `0` |
| **FastAPI RAG API** | `vespa-poc-api` | `127.0.0.1:8009` | `2450m` | Separate from `ews-chat-backend-1` (`8000`) |
| **Next.js 15 UI** | `vespa-poc-frontend` | `0.0.0.0:3080` *(→ `127.0.0.1` behind Nginx)* | `256m` | Proxies `/api/backend/*` to `http://api:8000` |
| **Project Folder** | `/opt/vespa-poc` | — | — | Owned by `developer1:developer1` |

---

## 1. Pre-Deployment Commands (Audit Before Touching Anything)

Run these **read-only** checks before any fresh install or major upgrade so you never collide with existing services or trigger the Linux OOM killer on a `0B Swap` host.

### 1.1 Host Capacity, Memory & Kernel Guardrails
| Command | What It Checks / Why You Run It |
| :--- | :--- |
| `free -h` | Check **`available`** RAM (not `free`) and whether Swap is `0B`. Ensure `>= 8 GiB` available before initial Vespa boot (`>= 2 GiB` after boot). |
| `df -h /` | Verify free disk space on root partition (`/`). |
| `df -i /` | Verify free **inodes** (a server can fail with "No space left on device" even at 50% disk if tiny files exhaust inodes). |
| `lscpu \| grep -E "Model name\|CPU\(s\):"` | Confirm vCPU count before setting Docker `cpus:` limits and sync `concurrency`. |
| `sysctl vm.max_map_count` | Confirm `>= 262144` for Vespa's C++ Proton `mmap` indexes (verified `1048576` on this host). |
| `docker compose version` | Confirm Docker Compose **v2.24+** (required for `ports: !override` in `docker-compose.override.yml`). |

### 1.2 Shared-Server Collision, Nginx & DNS Audits
| Command | What It Checks / Why You Run It |
| :--- | :--- |
| `docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"` | Inventory every running company container (`ews-chat-*`, `notebook-*`, `memos`) and their bound ports. |
| `sudo ss -tulpn \| grep -E ':(3080\|5439\|8009\|8089\|19079)\b' \|\| echo "All 5 ports FREE"` | Kernel-level socket check proving none of our 5 ports are in use by Docker, Nginx, or host processes. |
| `sudo systemctl status nginx --no-pager` | Verify Nginx is healthy without getting trapped in `less` pager. |
| `ls -la /etc/nginx/sites-enabled/ /etc/nginx/conf.d/ 2>/dev/null` | Inspect active Nginx virtual hosts before adding a new isolated config. |
| `grep -n "server_name" /etc/nginx/sites-available/*` | View the company's exact domain naming pattern. *(Always grep `sites-available/*` — `grep -r` ignores symlinks in `sites-enabled/`!)* |
| `nslookup -type=ns <company-domain>` | Identify the DNS provider managing the domain (e.g., `domaincontrol.com` = GoDaddy, `cloudflare.com` = Cloudflare). |
| `getent hosts dev.vespa.<company-domain>` | Check if the subdomain DNS `A` record already resolves to `<SERVER_IP>`. *(Windows equivalent: `Resolve-DnsName dev.vespa.<company-domain>`.)* |

### 1.3 Isolated Setup, Secret Hygiene & Zero-Risk Dry Run
```bash
# 1. Create isolated folder owned by your user (never run git/docker as root inside /opt/vespa-poc)
sudo mkdir -p /opt/vespa-poc && sudo chown -R "$USER:$USER" /opt/vespa-poc
git clone https://github.com/Gokulsidd/email-chat.git /opt/vespa-poc
cd /opt/vespa-poc

# 2. Lock down .env permissions on shared server (mandatory: only owner can read Groq API key & DB password!)
chmod 600 /opt/vespa-poc/.env
ls -la /opt/vespa-poc/.env   # Must show: -rw-------

# 3. Verify ports & LLM provider WITHOUT printing secrets
grep -E '^(POSTGRES_HOST_PORT|API_HOST_PORT|FRONTEND_HOST_PORT|VESPA_HTTP_PORT|VESPA_CONFIG_PORT|VESPA_URL|RAG_LLM_PROVIDER)=' /opt/vespa-poc/.env

# 4. Mandatory dry-run BEFORE starting any container (confirms !override ports & mem_limit caps)
docker compose config | grep -E "(published|host_ip|mem_limit|cpus|container_name)"
```

---

## 2. During-Deployment Commands (Build, Boot, Recovery & Data Sync)

### 2.1 Persistent `tmux` Session (Survive SSH / PuTTY Drops)
| Command / Keys | Action |
| :--- | :--- |
| `tmux new -s vespa-deploy` | Start a named session before running long builds or restores. |
| **`Ctrl+B`**, release, then **`D`** | **Detach** cleanly (leaves everything running in background). **Never press `Ctrl+C`** if you want the process to keep running! |
| `tmux ls` | List active sessions (`vespa-deploy`, `vespa-tunnel`, etc.). |
| `tmux attach -t vespa-deploy` | Re-attach after SSH reconnect. |
| **`Ctrl+B`**, then **`[`** | Enter scrollback mode (arrows/PageUp to scroll; **`q`** to exit). |
| `exit` *(inside tmux)* or `tmux kill-session -t <name>` | Close a finished session cleanly. |

### 2.2 Build, Launch & Cold-Boot `vespa-init` Timeout Recovery
```bash
cd /opt/vespa-poc

# Build and start ONLY vespa-poc containers and wait for healthchecks
docker compose up -d --build --wait
```

**If `vespa-poc-vespa-init` exits `1` around `~313s` on first cold boot** (Vespa's ONNX Runtime initialization can slightly exceed `VESPA_DEPLOY_TIMEOUT=300` on a CPU-capped shared host):
```bash
# 1. Inspect logs & verify Vespa did NOT OOM
docker compose logs --tail=60 vespa-init
docker compose logs --tail=60 vespa
docker inspect vespa-poc-vespa --format "Status={{.State.Status}} OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}} Restarts={{.RestartCount}}"

# 2. Once Vespa shows Status=running, OOMKilled=false, and "Changing health status code from 'initializing' to 'up'":
docker compose up -d --wait    # No --build needed! Completes in ~8s and boots api + frontend
```

### 2.3 Live Boot & Resource Verification
```bash
cd /opt/vespa-poc
docker compose ps -a
docker stats --no-stream vespa-poc-db vespa-poc-vespa vespa-poc-api vespa-poc-frontend
free -h
```

### 2.4 Binary-Safe Windows → Linux Data Migration & Vespa Sync
**Step A — Export on Windows PowerShell** *(NEVER use `>` redirection in Windows PowerShell 5.1 — it converts binary stdout to UTF-16LE and breaks `pg_restore`!)*:
```powershell
docker compose exec -T db pg_dump -U vespa_user -d vespa_poc -Fc -f /tmp/vespa_poc_dump.dump
docker cp vespa-poc-db:/tmp/vespa_poc_dump.dump .\vespa_poc_dump.dump
docker compose exec -T db rm -f /tmp/vespa_poc_dump.dump
(Get-Item .\vespa_poc_dump.dump).Length / 1MB
```

**Step B — Transfer to Server**:
- **WinSCP (with `dev1.ppk`)**: Drag `vespa_poc_dump.dump` into `/tmp/` (click the `/` toolbar button) or `/home/developer1/`. Wait until `.filepart` disappears.
- **OpenSSH `scp`**: `scp vespa_poc_dump.dump developer1@<SERVER_IP>:/tmp/vespa_poc_dump.dump` *(type **`yes`** literally at the host-key prompt)*.

**Step C — Restore, Reset Sync Flags & Trigger Gentle Indexing on Linux**:
```bash
cd /opt/vespa-poc
ls -lh /tmp/vespa_poc_dump.dump

# Restore strictly into vespa-poc-db
docker compose exec -T db pg_restore -U vespa_user -d vespa_poc --clean --if-exists --no-owner < /tmp/vespa_poc_dump.dump

# Force remote Vespa to embed & index all restored rows
docker compose exec -T db psql -U vespa_user -d vespa_poc -c \
  "UPDATE emails SET vespa_synced = FALSE, vespa_synced_at = NULL; UPDATE documents SET vespa_synced = FALSE;"

# Confirm row counts & clean up /tmp immediately
docker compose exec -T db psql -U vespa_user -d vespa_poc -c \
  "SELECT count(*) AS emails FROM emails; SELECT count(*) AS docs FROM documents;"
rm -f /tmp/vespa_poc_dump.dump

# Start gentle background sync (concurrency: 4 keeps shared CPU calm)
curl -X POST http://127.0.0.1:8009/api/v1/sync/start \
  -H "Content-Type: application/json" \
  -d '{"mode":"incremental","batch_size":500,"concurrency":4}'
```

**Sync Monitoring & Control Commands**:
```bash
# Poll live sync status (pretty-printed JSON)
curl -s http://127.0.0.1:8009/api/v1/sync/status | python3 -m json.tool

# Pause / stop sync anytime if the shared server gets busy
curl -X POST http://127.0.0.1:8009/api/v1/sync/stop

# Check synced vs unsynced counts directly in PostgreSQL
docker compose exec -T db psql -U vespa_user -d vespa_poc -c \
  "SELECT vespa_synced, count(*) FROM emails GROUP BY vespa_synced; SELECT vespa_synced, count(*) FROM documents GROUP BY vespa_synced;"
```

---

## 3. Post-Deployment Access, Smoke Checks & Day-2 Operations

### 3.1 Accessing the UI
1. **Immediate Private Access (PuTTY SSH Tunnel — works right now, zero DNS/firewall needed)**:
   - PuTTY → **Connection → SSH → Tunnels** → Source port `3080`, Destination `127.0.0.1:3080` → **Add** → **Open** → visit **`http://localhost:3080`**.
2. **Permanent Company HTTPS URL (Once DNS `A` Record `dev.vespa.<domain> → <SERVER_IP>` Is Live)**:
   ```bash
   # 1. Confirm DNS resolved
   getent hosts dev.vespa.<company-domain>

   # 2. Link isolated Nginx config (created per Step 8 Option 2 of Guide 05)
   sudo ln -s /etc/nginx/sites-available/vespa-ai.conf /etc/nginx/sites-enabled/vespa-ai.conf

   # 3. Validate syntax BEFORE reload (zero downtime for ews-chat/notebook/memos!)
   sudo nginx -t && sudo systemctl reload nginx

   # 4. Issue HTTPS certificate
   sudo certbot --nginx -d dev.vespa.<company-domain>
   ```
   *(After HTTPS works, bind `frontend` to `127.0.0.1:${FRONTEND_HOST_PORT:-3080}:3000` in `/opt/vespa-poc/docker-compose.override.yml` and run `docker compose up -d frontend`.)*
3. **Temporary Public HTTPS Link (Cloudflare Quick Tunnel)**:
   ```bash
   tmux kill-session -t vespa-tunnel 2>/dev/null || true
   tmux new -s vespa-tunnel
   docker run --rm --network host cloudflare/cloudflared:latest tunnel --url http://127.0.0.1:3080
   # Detach with Ctrl+B then D; kill later with: tmux kill-session -t vespa-tunnel
   ```

### 3.2 End-to-End Health & SSE Smoke Suite
```bash
PORT=3080

# 1. Verify all 6 Next.js UI screens return HTTP 200
for p in / /explorer /sync /hardware /connectors /monitor; do
  printf "%-14s -> HTTP %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$p")"
done

# 2. Verify 5/5 hardware health & real project RAM via Next.js -> FastAPI -> Vespa -> Postgres chain
curl -fsS "http://127.0.0.1:$PORT/api/backend/api/v1/monitor/hardware" | python3 -c \
  "import sys,json; d=json.load(sys.stdin); print('Healthy:', d['summary']['healthy_services'], '/', d['summary']['total_services'], '| Project RAM GiB:', round(d['summary']['project_ram_bytes']/1024**3, 2))"

# 3. Verify live Groq SSE streaming works end-to-end
curl -N -s -X POST "http://127.0.0.1:$PORT/api/backend/api/v1/rag/chat/stream" \
  -H "Content-Type: application/json" \
  -d '{"question":"How many emails and documents are indexed?","mode":"hybrid"}' | head -n 20

# 4. Confirm existing company containers were never restarted or affected
docker ps --format "table {{.Names}}\t{{.Status}}"
```

### 3.3 Day-2 Updates, Backups, Pause & Surgical Removal
| Scenario | Exact Safe Command(s) *(run inside `/opt/vespa-poc`)* |
| :--- | :--- |
| **Deploy new Git commits** | `git status && git pull --ff-only origin main && git log -n 3 --stat` |
| **Rebuild ONLY frontend** *(0s DB/Vespa downtime)* | `docker compose up -d --build --wait frontend` |
| **Rebuild ONLY backend API** *(0s DB/Vespa downtime)* | `docker compose up -d --build --wait api` |
| **Rollback to release tag** | `git checkout v0.9.0 && docker compose up -d --build --wait api frontend` |
| **Backup `vespa_poc` DB** | `docker compose exec -T db pg_dump -U vespa_user -d vespa_poc -Fc > ~/vespa_poc_backup_$(date +%F).dump` |
| **Soft pause (free ~4–5 GiB RAM instantly, keep data)** | `docker compose stop` *(resume anytime: `docker compose start`)* |
| **Clean container reset (keep volumes)** | `docker compose down` *(bring back: `docker compose up -d`)* |
| **Full surgical wipe (`vespa-poc` ONLY)** | `docker compose down -v --rmi local --remove-orphans` → see [Step 10 of Guide 05](./05-vespa-safe-shared-server-deployment.md#level-3--complete-surgical-wipe-of-vespa-poc-only-leaves-server-100-as-you-found-it) |

---

## 4. Essential Linux Server Mastery (Ace Like a DevOps Engineer)

Master these 6 categories and you can diagnose almost any production Linux/Docker server in under 2 minutes.

### 4.1 Memory, CPU & OOM-Killer Diagnostics
| Command | What It Does & Pro Tip |
| :--- | :--- |
| `free -h` | Human-readable RAM & Swap. Always judge headroom by **`available`**, never `free`. |
| `watch -n 2 free -h` | Live-refresh RAM every 2 seconds while running a heavy sync or build (`Ctrl+C` exits). |
| `sudo dmesg -T \| grep -iE "oom\|killed process"` | **#1 DevOps lifesaver on `0B Swap` servers**: proves instantly if the Linux kernel OOM-killed a process and shows exact timestamp (`-T`). |
| `ps aux --sort=-%mem \| head -n 15` | Top 15 RAM-consuming processes across the entire server. |
| `ps aux --sort=-%cpu \| head -n 15` | Top 15 CPU-consuming processes right now. |
| `uptime` | Shows server uptime + 1/5/15-minute **load averages** (on an 8-vCPU host, load `< 8.0` is comfortable; `> 8.0` means CPU queueing). |
| `vmstat 2 5` | Prints 5 snapshots (2s apart) of CPU wait (`wa` = disk I/O bottleneck), idle (`id`), and memory paging (`si`/`so`). |

### 4.2 Disk Space, Inodes & Hunting Big Files
| Command | What It Does & Pro Tip |
| :--- | :--- |
| `df -h` | Disk usage per mounted filesystem. Watch `/` — if it hits `100%`, Docker & Postgres crash. |
| `df -i` | Inode usage per filesystem. |
| `du -sh /opt/* 2>/dev/null \| sort -hr` | Folder sizes inside `/opt`, sorted largest-first (`-h` human-readable, `-r` reverse). |
| `du -sh /tmp/* 2>/dev/null \| sort -hr \| head -n 15` | Find forgotten dump/temp files eating `/tmp`. |
| `docker system df` | Shows exact disk space consumed by Docker images, containers, volumes, and build cache (read-only!). |
| `ls -lhS /path` | List files in a folder sorted by size (`-S`), largest at the top. |

### 4.3 Networking, Ports, HTTP & DNS Troubleshooting
| Command | What It Does & Pro Tip |
| :--- | :--- |
| `sudo ss -tulpn` | Every listening TCP/UDP port + owning PID/binary (`-t` TCP, `-u` UDP, `-l` listening, `-p` process, `-n` numeric). |
| `curl -Iv http://127.0.0.1:3080` | Fetch HTTP response headers + verbose connection/TLS trace (`-I` HEAD only, `-v` verbose). |
| `curl -s -o /dev/null -w "%{http_code} %{time_total}s\n" URL` | Measure exact HTTP status code and latency in one line. |
| `getent hosts <hostname>` | Resolves a domain using the exact OS resolver chain (`/etc/hosts` + systemd-resolved DNS). |
| `nslookup -type=ns <domain>` | Shows authoritative nameservers (registrar / DNS provider). |
| `nslookup <subdomain> 1.1.1.1` | Queries Cloudflare's public DNS (`1.1.1.1`) directly to bypass stale local/ISP DNS caches! |
| `ip -brief addr` | Clean one-line summary of the server's network interfaces and internal IPs. |

### 4.4 `systemd` Services & Log Investigation
| Command | What It Does & Pro Tip |
| :--- | :--- |
| `sudo systemctl status nginx --no-pager` | Check service state, PID, memory, and last 10 log lines without entering a pager. |
| `sudo nginx -t && sudo systemctl reload nginx` | Test Nginx config syntax and gracefully reload with **zero dropped connections**. |
| `sudo journalctl -u nginx -n 50 --no-pager` | View the last 50 systemd journal logs for Nginx. |
| `sudo tail -f /var/log/nginx/error.log` | Stream live Nginx errors while testing a new vhost (`Ctrl+C` exits). |
| `sudo tail -n 100 /var/log/nginx/access.log` | Inspect recent incoming HTTP requests & status codes. |

### 4.5 Files, Permissions & Text Processing Power Tricks
| Command | What It Does & Pro Tip |
| :--- | :--- |
| `ls -la` / `ls -ld /opt/vespa-poc` | Inspect hidden files, symlinks, owners, and permission bits (`-d` inspects the folder itself). |
| `chmod 600 <file>` | Owner read/write only (`rw-------`) — mandatory for `.env`, `.pem`, and private keys. |
| `chown -R "$USER:$USER" <dir>` | Recursively give directory ownership to your current user. |
| `grep -Rn "pattern" /dir` | Recursive search that **follows symlinks** (capital `-R` vs lowercase `-r`, which skips symlinks like `/etc/nginx/sites-enabled/`!). |
| `sed -i 's/^KEY=.*/KEY=VALUE/' file` | Safe in-place line replacement anchored to start-of-line (`^`) so partial matches aren't corrupted. |
| `head -n 20` / `tail -n 50` | Preview top or bottom lines of any file or piped output. |
| `file /path/to/file` | Inspects magic bytes to tell you what a file actually is (e.g., `PostgreSQL custom database dump` vs `UTF-16 text`). |

### 4.6 Docker & Compose Scoped Power Commands
| Command | What It Does & Pro Tip |
| :--- | :--- |
| `docker compose ps -a` | Status of **only** this project's containers (including one-shot exited containers like `vespa-init`). |
| `docker compose logs -f --tail=100 api vespa` | Live-stream logs for specific services (`--since 10m` filters to last 10 minutes). |
| `docker stats --no-stream <c1> <c2>` | Single-shot CPU/RAM/Net/IO snapshot for named containers. |
| `docker inspect <name> --format "{{json .State.Health}}"` | Inspect exact healthcheck failure output when a container is `(unhealthy)`. |
| `docker compose exec -T db psql -U vespa_user -d vespa_poc -c "SQL"` | Run one non-interactive SQL statement cleanly (no TTY needed). |
| `docker volume ls --filter label=com.docker.compose.project=vespa-poc` | List **only** volumes owned by `vespa-poc`. |

---

## 5. Real-World Incident Triage Matrix (Battle-Tested Fixes)

| Symptom | Root Cause | Exact Fix |
| :--- | :--- | :--- |
| **`vespa-init` exits `1` at `~313s` on first boot** | Vespa ONNX Runtime cold-boot took just past `VESPA_DEPLOY_TIMEOUT=300` | Check `docker inspect vespa-poc-vespa` (`OOMKilled=false`) + `docker compose logs --tail=30 vespa` (`status code ... 'up'`), then run `docker compose up -d --wait`. |
| **`pg_restore: error: input file does not appear to be a valid archive`** | Windows PowerShell 5.1 `>` operator re-encoded binary `pg_dump -Fc` to UTF-16LE | Dump with `-f /tmp/vespa_poc_dump.dump` inside container + `docker cp vespa-poc-db:/tmp/vespa_poc_dump.dump .\vespa_poc_dump.dump` instead of `>`. |
| **`scp` fails with `Host key verification failed`** | Pressed Enter instead of typing `yes` (or using PuTTY `.ppk` key with OpenSSH `scp`) | Type **`yes`** at the prompt, or use **WinSCP** with `dev1.ppk`. |
| **`grep -rn "server_name" /etc/nginx/sites-enabled/` returns empty** | GNU `grep -r` ignores symlinks inside `sites-enabled/` | Run `grep -n "server_name" /etc/nginx/sites-available/*` (or capital `-R`). |
| **`http://<SERVER_IP>:3080` gives `ERR_CONNECTION_TIMED_OUT`** | Cloud Security Group blocks port `3080` externally | Use **PuTTY SSH Tunnel** (`3080 → 127.0.0.1:3080` → `http://localhost:3080`) or Nginx on `80/443`. |
| **Cloudflare Quick Tunnel shows `DNS_PROBE_FINISHED_NXDOMAIN`** | New `trycloudflare.com` DNS takes 30–60s (or ISP DNS caches NXDOMAIN) | Wait 60s, run `ipconfig /flushdns` on Windows, reload — or switch to **PuTTY SSH Tunnel**. |
| **Cloudflare Quick Tunnel shows `Error 1033`** | Opened an old/different tunnel URL or `cloudflared` was killed with `Ctrl+C` | Check `tmux attach -t vespa-tunnel` for active URL, or restart cleanly and detach with `Ctrl+B` then `D`. |
| **Server feels sluggish during large Vespa sync** | High concurrent embedding/indexing load on shared CPU | Pause with `curl -X POST http://127.0.0.1:8009/api/v1/sync/stop`, then resume with lower `"concurrency": 2`. |

---

## 6. Red-Alert Forbidden Commands on This Shared Server

Never run these global commands on a shared multi-app server — they can take down or wipe `ews-chat-postgres-1`, `notebook-surrealdb-1`, or `memos`:

| ⛔ NEVER Run | ✅ Safe Scoped Alternative (inside `/opt/vespa-poc`) |
| :--- | :--- |
| `docker system prune -a --volumes` | `docker compose down -v --rmi local --remove-orphans` |
| `docker volume prune` | `docker compose down -v` *(only deletes `vespa-poc_*` volumes)* |
| `docker stop $(docker ps -q)` / `docker rm -f $(docker ps -aq)` | `docker compose stop` / `docker compose down` |
| `sudo systemctl restart docker` | `docker compose restart <service>` |
| `sudo systemctl restart nginx` *(drops active connections)* | `sudo nginx -t && sudo systemctl reload nginx` |
| Editing `/etc/nginx/sites-available/ewschat` or `/opt/certbot-godaddy` | Add **only** `/etc/nginx/sites-available/vespa-ai.conf` |
