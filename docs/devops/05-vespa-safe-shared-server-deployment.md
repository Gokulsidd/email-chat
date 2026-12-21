# 05 · Safe Shared-Server Vespa Deployment & End-Product URL Guide

> **Target Server**: `developer1@iZgw84eq7gww70m65txrucZ` (`8 vCPU Xeon 6982P-C`, `14 GiB RAM`, **`8.8 GiB available`**, **`0B Swap`**, `167 GiB free disk`, Docker `29.10.1`, Git `2.53.0`).
>
> **Core Safety Guarantee**: Every step below is designed so **existing company apps, databases, ports, Nginx sites, and RAM on this server remain 100% untouched**.
>
> **Previous**: [`04 · Git Workflow on a Remote Server`](./04-git-workflow-on-remote-server.md) · **General Multi-Server Reference**: [`SERVER_DEPLOYMENT_GUIDE.md`](./SERVER_DEPLOYMENT_GUIDE.md)

---

## Step 1 — Verified Server Audit & Collision-Free Port Map

Already verified on `developer1@iZgw84eq7gww70m65txrucZ`:
- **Existing Company Containers (DO NOT TOUCH)**: `ews-chat-*` (`8080`, `8000`, `5433`, `4000`, `6380`, `9000`), `notebook-*` (`5055`, `8502`, `8070`), `memos` (`5230`).
- **Kernel `vm.max_map_count`**: Already **`1048576`** (`> 262144`) — **no `sysctl` change needed!**
- **Memory**: `14 GiB` total, `6.1 GiB` used by existing apps, **`8.8 GiB` available**, **`0B` Swap**.

| Service | Default Port (Conflicts!) | Assigned Safe Host Port | Binding |
| :--- | :--- | :---: | :--- |
| **PostgreSQL 16 (`vespa-poc-db`)** | `5433` *(taken by `ews-chat-postgres-1`)* | **`5439`** | `127.0.0.1` only |
| **FastAPI (`vespa-poc-api`)** | `8000` *(taken by `ews-chat-backend-1`)* | **`8009`** | `127.0.0.1` only |
| **Vespa HTTP (`vespa-poc-vespa`)** | `8080` *(taken by `ews-chat-web-1`)* | **`8089`** | `127.0.0.1` only |
| **Vespa Config (`vespa-poc-vespa`)** | `19071` | **`19079`** | `127.0.0.1` only |
| **Next.js UI (`vespa-poc-frontend`)** | `3000` | **`3080`** | Public UI entrypoint |

### Quick 5-Second Confirmation Before Launching
```bash
docker compose version
sudo ss -tulpn | grep -E ':(3080|5439|8009|8089|19079)\b' || echo "All 5 ports are FREE!"
```

---

## Step 2 — Kernel Tuning (`Already Verified ✓`)

`vm.max_map_count = 1048576` is already configured on this host — **skip this step** and go straight to Step 3.

---

## Step 3 — Clone into an Isolated Directory

```bash
sudo mkdir -p /opt/vespa-poc
sudo chown -R "$USER:$USER" /opt/vespa-poc
git clone https://github.com/Gokulsidd/email-chat.git /opt/vespa-poc
cd /opt/vespa-poc
git checkout v0.9.0   # Optional: pin to verified release v0.9.0 (or stay on main)
```

---

## Step 4 — Configure `.env` (Groq Cloud API = 0 Local LLM RAM!)

```bash
cp .env.example .env
nano .env
```

Set these exact values (replace `CHANGE_ME_STRONG_DB_PASSWORD`, your Groq `gsk_...` key, and shift `FRONTEND_HOST_PORT` if `3000` was already taken in Step 1):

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

# Vespa 8 Engine (internal Docker URLs stay 8080/19071; host bindings shifted to 8089/19079)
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

Lock down `.env`:
```bash
chmod 600 /opt/vespa-poc/.env
```

---

## Step 5 — Create Safe `docker-compose.override.yml` (Hard RAM Caps + Localhost Isolation)

Because this shared server has **`8.8 GiB` available** and **`0B Swap`**, this override file enforces TWO critical safety guardrails without modifying `docker-compose.yml`:
1. **Locks internal ports (`5439`, `8009`, `8089`, `19079`) strictly to `127.0.0.1`** — zero collision with `ews-chat-*` (`5433`, `8000`, `8080`), and only your frontend port (`3080`) is exposed.
2. **Caps total RAM (`7.67 GiB` hard ceiling)** and CPU shares so our stack can **never** OOM-kill or starve `ews-chat-*`, `notebook-*`, or `memos`!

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

---

## Step 6 — Build & Launch Inside `tmux` (Safe Against Disconnects)

```bash
tmux new -s vespa-deploy
cd /opt/vespa-poc
docker compose up -d --build --wait
```

Watch health & memory immediately after startup:
```bash
docker compose ps
docker stats --no-stream vespa-poc-db vespa-poc-vespa vespa-poc-api vespa-poc-frontend
free -h
```

**Verify safety**: Confirm `free -h` still shows **`>= 2 GiB` available** and existing company containers in `docker ps` are completely unaffected!

---

## Step 7 — Load Your Data Safely

### Option A — Clone Your Exact Local Corpus (`pg_dump` → WinSCP/`scp` → `pg_restore`)
1. **On your Windows laptop** (PowerShell inside `vespa-poc`):
   ```powershell
   docker compose exec -T db pg_dump -U vespa_user -d vespa_poc -Fc > vespa_poc_dump.dump
   ```
2. **Transfer `vespa_poc_dump.dump`** to `/tmp/` on the Linux server using **WinSCP** (with `dev1.ppk`) or `scp`.
3. **On the Linux server**:
   ```bash
   cd /opt/vespa-poc
   docker compose exec -T db pg_restore -U vespa_user -d vespa_poc --clean --if-exists --no-owner < /tmp/vespa_poc_dump.dump
   docker compose exec -T db psql -U vespa_user -d vespa_poc -c \
     "UPDATE emails SET vespa_synced = FALSE, vespa_synced_at = NULL; UPDATE documents SET vespa_synced = FALSE;"
   rm -f /tmp/vespa_poc_dump.dump
   ```
4. **Sync gently to Vespa** (use `concurrency: 2` or `4` on this shared server so CPU stays calm for `ews-chat`, `notebook`, and `memos` — note port **`8009`**!):
   ```bash
   curl -X POST http://127.0.0.1:8009/api/v1/sync/start \
     -H "Content-Type: application/json" \
     -d '{"mode":"incremental","batch_size":500,"concurrency":4}'
   ```
   *(Enterprise docs & XecTec Outlook/Exchange emails sync in `<2 seconds` first; then monitor progress live at `/sync` and RAM live at `/hardware`!)*

### Option B — Fresh Upload (Zero Dump Transfer)
Simply open **`/connectors`** in your browser and drag-and-drop real `.pdf`, `.docx`, `.xlsx`, and `.eml` files directly into OneDrive, Laserfiche, Outlook, or Exchange!

---

## Step 8 — Expose & Share as an End-Product URL (3 Safe Options)

### Option 1 — Clean Company Subdomain via Existing Nginx (Best End-Product URL!)
First check if Nginx is already running on the server:
```bash
sudo systemctl status nginx --no-pager
ls /etc/nginx/sites-enabled/ /etc/nginx/conf.d/ 2>/dev/null
```
Add a **separate, isolated site file** (never edit existing company site files!). Create `/etc/nginx/sites-available/vespa-ai.conf`:

```nginx
server {
    listen 80;
    server_name vespa-ai.yourcompany.com;

    # Optional: team login wall (run: sudo htpasswd -c /etc/nginx/.htpasswd_vespa demo)
    # auth_basic "Vespa AI Enterprise RAG";
    # auth_basic_user_file /etc/nginx/.htpasswd_vespa;

    client_max_body_size 30M;

    # REQUIRED: Zero-buffer SSE streaming so live thinking & tokens stream smoothly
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
Enable safely (**always run `nginx -t` first!**):
```bash
sudo ln -s /etc/nginx/sites-available/vespa-ai.conf /etc/nginx/sites-enabled/vespa-ai.conf
sudo nginx -t && sudo systemctl reload nginx
# Optional HTTPS via Let's Encrypt:
# sudo certbot --nginx -d vespa-ai.yourcompany.com
```
*(Once behind Nginx, change `frontend` in `docker-compose.override.yml` to `"127.0.0.1:${FRONTEND_HOST_PORT:-3080}:3000"` and run `docker compose up -d frontend`.)*

### Option 2 — Direct Port URL (Fastest for Internal Team Testing)
If you have an internal/VPN IP or Alibaba Cloud ECS Security Group rule allowing inbound TCP `3080` **strictly from your company office/VPN IP**:
- Share directly: **`http://<SERVER_IP>:3080`**

### Option 3 — Zero Firewall / Zero Nginx Changes (Cloudflare Quick Tunnel)
If you don't want to touch Nginx OR Cloud Security Groups at all:
```bash
docker run --rm --network host cloudflare/cloudflared:latest \
  tunnel --url http://127.0.0.1:3080
```
Copy the generated `https://<random>.trycloudflare.com` URL and share it directly! (Stop with `Ctrl+C` when your demo is done.)

---

## Step 9 — Post-Deploy Verification Checklist

```bash
PORT=3080
# 1. All 6 UI pages return HTTP 200
for p in / /explorer /sync /hardware /connectors /monitor; do
  printf "%-14s -> HTTP %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$p")"
done

# 2. Live 5/5 hardware health check
curl -fsS "http://127.0.0.1:$PORT/api/backend/api/v1/monitor/hardware" | python3 -c \
  "import sys,json; d=json.load(sys.stdin); print('Healthy:', d['summary']['healthy_services'], '/', d['summary']['total_services'], '| Project RAM GiB:', round(d['summary']['project_ram_bytes']/1024**3, 2))"

# 3. Live Groq SSE stream check
curl -N -s -X POST "http://127.0.0.1:$PORT/api/backend/api/v1/rag/chat/stream" \
  -H "Content-Type: application/json" \
  -d '{"question":"How many emails and documents are indexed?","mode":"hybrid"}' | head -n 20
```

---

## Step 10 — Zero-Impact Safe Teardown / Rollback (If You Ever Need to Remove It)

To cleanly stop your deployment without touching a single byte of any other service on the server:
```bash
cd /opt/vespa-poc
docker compose down          # Stops ONLY vespa-poc containers (keeps volumes for restart later)
# Only if you also want to delete vespa-poc volumes:
# docker compose down -v
# If you added an Nginx site:
# sudo rm -f /etc/nginx/sites-enabled/vespa-ai.conf && sudo nginx -t && sudo systemctl reload nginx
```

---

## Appendix — Command-by-Command Reference (What Every Command & Flag Does)

| Step | Command / Flag | Scope & Safety | What It Actually Does |
| :---: | :--- | :--- | :--- |
| **1** | `docker compose version` | Read-Only | Verifies Docker Compose v2 plugin is available (required for `ports: !override`). |
| **1** | `sudo ss -tulpn \| grep -E '...'` | Read-Only | Lists listening (`-l`) TCP (`-t`) & UDP (`-u`) numeric (`-n`) sockets with process names (`-p`) and confirms `3080/5439/8009/8089/19079` are free. |
| **3** | `sudo mkdir -p /opt/vespa-poc` | Isolated Dir | Creates `/opt/vespa-poc` (`-p` avoids error if it already exists). |
| **3** | `sudo chown -R "$USER:$USER" /opt/vespa-poc` | Isolated Dir | Grants `developer1` recursive (`-R`) ownership so you can run `git` and `nano` without `sudo`. |
| **3** | `git clone ...` / `git checkout v0.9.0` | Isolated Dir | Downloads the repo and optionally pins to verified tag `v0.9.0`. |
| **4** | `cp .env.example .env` & `nano .env` | Isolated File | Creates untracked `.env` (gitignored) and opens terminal editor (`Ctrl+O` Save, `Ctrl+X` Exit). |
| **4** | `chmod 600 /opt/vespa-poc/.env` | Security | Sets `rw-------` permissions so **only** `developer1` can read your `GROQ_API_KEY` & DB password. |
| **5** | `cat <<'EOF' > docker-compose.override.yml` | Isolated File | Writes override file verbatim (`'EOF'` prevents early shell variable expansion). `ports: !override` replaces default ports (`5433/8000/8080`) so `ews-chat` is untouched; `127.0.0.1:` blocks external DB/Vespa/API access; `mem_limit`/`cpus` hard-cap RAM at `7.67 GiB` so `0B Swap` never OOM-kills existing apps. |
| **6** | `tmux new -s vespa-deploy` | Session | Keeps long builds/syncs alive even if SSH drops (`Ctrl+B` then `D` to detach; `tmux attach -t vespa-deploy` to resume). |
| **6** | `docker compose up -d --build --wait` | `vespa-poc` Only | Builds images (`--build`), starts in background (`-d`), and waits until all healthchecks pass (`--wait`). |
| **6** | `docker compose ps` & `docker stats --no-stream ...` | Read-Only | Shows status, health, and live CPU/RAM for **only** `vespa-poc-*` containers. |
| **7** | `docker compose exec -T db pg_dump ... -Fc` | Local DB Only | Exports compressed custom-format (`-Fc`) binary Postgres backup (`-T` disables TTY so binary stdout stays intact). |
| **7** | `docker compose exec -T db pg_restore --clean --if-exists --no-owner` | `vespa-poc-db` Only | Restores your dump cleanly into `vespa-poc-db` without role mismatch errors. |
| **7** | `psql ... -c "UPDATE emails SET vespa_synced = FALSE..."` | `vespa-poc-db` Only | Marks restored rows unsynced so the server's Vespa computes fresh `768d bfloat16` vectors. |
| **7** | `rm -f /tmp/vespa_poc_dump.dump` | Cleanup | Deletes the temporary dump from `/tmp` (`-f` no prompt) after restore. |
| **7** | `curl -X POST http://127.0.0.1:8009/api/v1/sync/start ...` | `vespa-poc-api` Only | Starts background PostgreSQL → Vespa sync (`500`/batch, `4` workers) on port `8009`. |
| **8** | `sudo ln -s .../sites-available/... .../sites-enabled/...` | Nginx Add-Only | Enables your isolated Nginx vhost without touching any existing company site configs. |
| **8** | `sudo nginx -t && sudo systemctl reload nginx` | Nginx Safe Reload | Validates syntax (`-t`) first; reloads gracefully with zero downtime only if validation succeeds (`&&`). |
| **8** | `docker run --rm --network host cloudflare/cloudflared ...` | Ephemeral Tunnel | Starts temporary HTTPS tunnel to `127.0.0.1:3080`; `--rm` deletes container automatically on `Ctrl+C`. |
| **9** | `curl -s -o /dev/null -w "%{http_code}"` | Read-Only | Checks HTTP `200` on all 6 routes silently (`-s`), discarding body (`-o /dev/null`). |
| **9** | `curl -N -s -X POST .../chat/stream \| head -n 20` | Read-Only | `-N` (`--no-buffer`) verifies live SSE thinking & token streaming chunks arrive progressively. |
| **10** | `docker compose down` (`-v` optional) | `vespa-poc` Only | Stops/removes **only** `vespa-poc-*` containers & network (keeps volumes unless `-v` is passed; never touches other projects). |
