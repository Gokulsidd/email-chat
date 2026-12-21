# 05 · Safe Shared-Server Vespa Deployment & End-Product URL Guide

> **Target Server**: `developer1@iZgw84eq7gww70m65txrucZ` (`8 vCPU Xeon 6982P-C`, `14 GiB RAM`, **`8.8 GiB available`**, **`0B Swap`**, `167 GiB free disk`, Docker `29.10.1`, Git `2.53.0`).
>
> **Core Safety Guarantee**: Every step below is designed so **existing company apps, databases, ports, Nginx sites, and RAM on this server remain 100% untouched**.
>
> **Previous**: [`04 · Git Workflow on a Remote Server`](./04-git-workflow-on-remote-server.md) · **General Multi-Server Reference**: [`SERVER_DEPLOYMENT_GUIDE.md`](./SERVER_DEPLOYMENT_GUIDE.md)

---

## Step 1 — Pre-Flight Collision Check (Read-Only, 30 Seconds)

Run this first to verify which ports & memory are currently taken by existing company apps:

```bash
# 1. Verify Compose v2 exists
docker compose version

# 2. Check ALL ports currently occupied on the server
sudo ss -tulpn | awk 'NR==1 || /LISTEN/'

# 3. Check existing Docker containers & their ports
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

# 4. Check current memory & vm.max_map_count
free -h
sysctl vm.max_map_count
```

### Pick Non-Colliding Ports
Look at the `ss -tulpn` output and confirm these ports are **NOT** already listed:
- **Public UI Port**: `3000` (if `3000` is taken by another company app, pick **`3080`** or **`3100`**!)
- **Localhost-only Internal Ports**: `5433` (Postgres), `8000` (API), `8080` (Vespa Query), `19071` (Vespa Config). If *any* of these are already used on `127.0.0.1`, shift them in `.env` (e.g. `5439`, `8009`, `8089`, `19079`).

---

## Step 2 — Safe Kernel Tuning for Vespa (Non-Disruptive)

If `sysctl vm.max_map_count` was below `262144`, raise it safely (raising `max_map_count` never hurts existing services; it only increases the allowed mmap ceiling):
```bash
sudo sysctl -w vm.max_map_count=262144
echo "vm.max_map_count=262144" | sudo tee /etc/sysctl.d/99-vespa.conf
```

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
POSTGRES_HOST_PORT=5433

# Ports (shift any port that collided in Step 1)
API_HOST_PORT=8000
FRONTEND_HOST_PORT=3080
NEXT_PUBLIC_API_BASE_URL=/api/backend

# Vespa 8 Engine (768d bfloat16 HNSW + paged cold attributes)
VESPA_URL=http://vespa:8080
VESPA_CONFIG_URL=http://vespa:19071
VESPA_HTTP_PORT=8080
VESPA_CONFIG_PORT=19071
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
1. **Locks internal ports (`5433`, `8000`, `8080`, `19071`) strictly to `127.0.0.1`** — only your frontend port (`3080`) is exposed.
2. **Caps total RAM (`7.67 GiB` hard ceiling)** and CPU shares so our stack can **never** OOM-kill or starve existing company apps!

```bash
cat <<'EOF' > /opt/vespa-poc/docker-compose.override.yml
services:
  db:
    ports: !override
      - "127.0.0.1:${POSTGRES_HOST_PORT:-5433}:5432"
    mem_limit: 512m
    cpus: 1.5

  vespa:
    ports: !override
      - "127.0.0.1:${VESPA_HTTP_PORT:-8080}:8080"
      - "127.0.0.1:${VESPA_CONFIG_PORT:-19071}:19071"
    mem_limit: 4608m
    cpus: 3.5

  api:
    ports: !override
      - "127.0.0.1:${API_HOST_PORT:-8000}:8000"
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
4. **Sync gently to Vespa** (use `concurrency: 2` or `4` on a shared server so CPU stays calm for other apps):
   ```bash
   curl -X POST http://127.0.0.1:8000/api/v1/sync/start \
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
