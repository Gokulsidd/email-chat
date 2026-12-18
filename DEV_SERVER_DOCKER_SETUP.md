# Dev Server Deployment Guide via Docker (`vespa-poc`)

> **Document Purpose**: Complete, copy-paste-ready runbook to stand up the exact same **PostgreSQL 16 + Vespa 8 + FastAPI LangGraph Agent + FastEmbed ONNX + Ollama/Cloud LLM + Next.js 15** stack on a Linux (Ubuntu/Debian/RHEL) or Windows dev server using Docker Compose.
>
> Because Next.js proxies all backend traffic through `/api/backend/* -> http://api:8000/*`, **only port `3000` needs to be exposed** to your team or reverse proxy.
>
> **Companion Docs**: [`ARCHITECTURE_AND_INFRA_REPORT.md`](./ARCHITECTURE_AND_INFRA_REPORT.md) | [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md) | [`HOW_SEARCH_WORKS.md`](./HOW_SEARCH_WORKS.md) | [`COMMAND_LOG.md`](./COMMAND_LOG.md)

---

## 1. Dev Server Prerequisites

| Resource | Minimum (POC / Small Team) | Recommended (Department Dev) |
| :--- | :--- | :--- |
| **OS** | Ubuntu 22.04 / 24.04 LTS (or RHEL 9 / Debian 12) | Ubuntu 24.04 LTS |
| **CPU** | 6–8 vCPU | 12–16 vCPU |
| **RAM** | **16 GB** (`Vespa ~4.2 GiB + API ~0.6 GiB + DB + UI`) | **32 GB** |
| **Disk** | **30 GB NVMe/SSD** (OS + Docker images + volumes) | **100 GB+ NVMe** |
| **GPU** | Optional: 6 GB+ NVIDIA GPU (for local Ollama `qwen2.5:3b`) — or **0 GPU** if using OpenAI / Gemini / vLLM API | 16–24 GB NVIDIA GPU (L4 / RTX 4090 / A10G) |
| **Software** | Docker Engine `24+` & Docker Compose plugin `v2.20+` | + NVIDIA Container Toolkit (if using GPU) |

### Verify Docker on the Dev Server
```bash
docker --version
docker compose version
free -h
df -h /var/lib/docker
```

*(Optional — if installing Docker on a fresh Ubuntu server:)*
```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
newgrp docker
```

---

## 2. Copy the Project to the Dev Server

### Option A — Git Clone (Recommended)
```bash
git clone <your-repo-url> vespa-poc
cd vespa-poc
```

### Option B — Direct `scp` / `rsync` from Your Windows Laptop
Do **not** copy `frontend/node_modules`, `frontend/.next`, `.env`, or the raw `enron email dataset/` folder (Docker builds cleanly inside Linux and we stage CSVs separately if needed):
```bash
# Run from WSL/Git Bash or rsync-enabled terminal on your machine:
rsync -avz \
  --exclude '.git' \
  --exclude '.env' \
  --exclude 'frontend/.env.local' \
  --exclude 'frontend/node_modules' \
  --exclude 'frontend/.next' \
  --exclude 'enron email dataset' \
  --exclude '__pycache__' \
  ./vespa-poc/ user@<dev-server-ip>:/opt/vespa-poc/
```

---

## 3. Configure `.env` on the Dev Server

Create `.env` from `.env.example`:
```bash
cd /opt/vespa-poc
cp .env.example .env
nano .env
```

Set these core values (change `POSTGRES_PASSWORD` to a strong dev-server secret):
```dotenv
APP_NAME=Vespa Postgres POC
APP_ENV=development
LOG_LEVEL=INFO
LOG_FORMAT=json

# PostgreSQL (change password on shared dev server!)
POSTGRES_USER=vespa_user
POSTGRES_PASSWORD=CHANGE_ME_STRONG_PASSWORD
POSTGRES_DB=vespa_poc
POSTGRES_HOST=db
POSTGRES_PORT=5432
POSTGRES_HOST_PORT=5433

# API & Frontend (Single-port same-origin proxy via :3000)
API_HOST_PORT=8000
FRONTEND_HOST_PORT=3000
NEXT_PUBLIC_API_BASE_URL=/api/backend

# Vespa Engine
VESPA_URL=http://vespa:8080
VESPA_CONFIG_URL=http://vespa:19071
VESPA_HTTP_PORT=8080
VESPA_CONFIG_PORT=19071
VESPA_NAMESPACE=poc
VESPA_DOCUMENT_TYPE=doc
VESPA_EMAIL_TYPE=email
ENRON_CSV_PATH=/data/enron/emails.csv

# --- Choose ONE LLM Provider Below ---

# Option 1 (Recommended for GPU Dev Server — Containerized Ollama):
RAG_LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://ollama:11434
OLLAMA_MODEL=qwen2.5:3b

# Option 2 (Host-installed Ollama on Linux Dev Server):
# RAG_LLM_PROVIDER=ollama
# OLLAMA_BASE_URL=http://host.docker.internal:11434
# OLLAMA_MODEL=qwen2.5:3b

# Option 3 (OpenAI / Azure OpenAI / vLLM / OpenRouter — Zero GPU Needed):
# RAG_LLM_PROVIDER=openai
# OPENAI_API_KEY=sk-...
# OPENAI_BASE_URL=https://api.openai.com/v1
# OPENAI_MODEL=gpt-4o-mini

# Option 4 (Google AI Studio Gemini — Zero GPU Needed):
# RAG_LLM_PROVIDER=gemini
# GEMINI_API_KEY=AIza...
# GEMINI_MODEL=gemini-2.5-flash
```

---

## 4. Linux Dev Server Override (`docker-compose.override.yml`)

Docker Compose automatically merges `docker-compose.override.yml` if present. Pick **ONE** of the two snippets below depending on how you run the LLM:

### Case A — Run Ollama Inside Docker on the Dev Server (Cleanest on Linux!)
Create `docker-compose.override.yml`:
```yaml
services:
  ollama:
    image: ollama/ollama:latest
    container_name: vespa-poc-ollama
    restart: unless-stopped
    volumes:
      - ollama_data:/root/.ollama
    networks:
      - vespa_poc_net
    # Uncomment the 'deploy' block below if your Linux dev server has an NVIDIA GPU + nvidia-container-toolkit:
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu]

  api:
    depends_on:
      ollama:
        condition: service_started

volumes:
  ollama_data:
```
*(If your Linux dev server has **NO GPU** and you still want local CPU Ollama, remove the `deploy:` block above and use a lighter model like `qwen2.5:3b` or switch to OpenAI/Gemini.)*

### Case B — Use Ollama Already Installed on the Linux Host (Outside Docker)
On Linux, `host.docker.internal` requires an explicit `extra_hosts` mapping AND Ollama listening on `0.0.0.0:11434`:
1. Configure host Ollama systemd service to bind `0.0.0.0:11434`:
   ```bash
   sudo systemctl edit ollama.service
   # Add:
   # [Service]
   # Environment="OLLAMA_HOST=0.0.0.0:11434"
   sudo systemctl daemon-reload && sudo systemctl restart ollama
   ```
2. Create `docker-compose.override.yml`:
   ```yaml
   services:
     api:
       extra_hosts:
         - "host.docker.internal:host-gateway"
   ```

*(If using **Cloud LLM — OpenAI or Gemini**, you do NOT need `docker-compose.override.yml` at all!)*

---

## 5. Build, Launch & Verify the Stack

### 5.1 Start All Containers
```bash
cd /opt/vespa-poc
docker compose up -d --build --wait
```
*First run takes ~3–5 minutes (pulls Postgres, Vespa 8, installs Python/Node dependencies, deploys Vespa schemas via `vespa-init`, and warms FastEmbed ONNX models in `model_cache`).*

### 5.2 Pull the Local Model (If Using Containerized Ollama — Case A)
```bash
docker compose exec ollama ollama pull qwen2.5:3b
# Optional larger model if server has 16-24 GB VRAM:
# docker compose exec ollama ollama pull qwen2.5:7b
```

### 5.3 Verify All Health Endpoints
```bash
# 1. Confirm every container is Up (healthy)
docker compose ps

# 2. Check API -> DB -> Vespa -> Frontend proxy chain (all via port 3000!)
curl -fsS http://localhost:3000/api/health
curl -fsS http://localhost:3000/api/backend/health
curl -fsS http://localhost:3000/api/backend/health/db
curl -fsS http://localhost:3000/api/backend/health/vespa
```

### 5.4 Confirm ONNX Models Warmed Into `model_cache`
```bash
docker compose logs api | grep -i "Loaded fastembed"
```
Expected output:
```text
Loaded fastembed query encoder BAAI/bge-small-en-v1.5 ...
Loaded fastembed cross-encoder Xenova/ms-marco-MiniLM-L-6-v2 ...
```

---

## 6. Load Data Into the Dev Server (3 Options)

### Option 1 — Clone Your Exact Current Local Database (`23,007` Emails + `2` Docs)
Because PostgreSQL is the source of truth, migrating takes only a SQL dump + Vespa re-sync:

1. **On your Windows laptop (export Postgres)**:
   ```powershell
   docker compose exec -T db pg_dump -U vespa_user -d vespa_poc --clean --if-exists > vespa_poc_dump.sql
   ```
2. **Copy `vespa_poc_dump.sql` to the dev server** (`scp vespa_poc_dump.sql user@<dev-server-ip>:/opt/vespa-poc/`).
3. **On the dev server (restore Postgres + mark unsynced + re-embed into Vespa)**:
   ```bash
   docker compose exec -T db psql -U vespa_user -d vespa_poc < vespa_poc_dump.sql
   docker compose exec -T db psql -U vespa_user -d vespa_poc -c "UPDATE emails SET vespa_synced = FALSE, vespa_synced_at = NULL; UPDATE documents SET vespa_synced = FALSE;"

   # Sync documents immediately (~1s)
   curl -X POST http://localhost:8000/api/v1/vespa/sync

   # Sync all 23,007 emails in detached chunked batches (~10-15 min on CPU)
   docker compose exec -d api sh -c "python scripts/ingest_enron.py --sync-only --sync-batch-size 1000 --concurrency 8 > /tmp/vespa_sync.log 2>&1"

   # Watch live progress:
   watch -n 5 "curl -s http://localhost:8000/api/v1/emails/stats | python3 -m json.tool | head -n 15"
   ```

### Option 2 — Fresh Enron CSV Ingestion on Dev Server
```bash
# Copy emails.csv into the native Docker volume
docker cp /path/to/emails.csv vespa-poc-api:/data/enron/emails.csv

# Ingest first 5,000 emails into Postgres and sync to Vespa
docker compose exec -T api python scripts/ingest_enron.py --limit 5000 --chunk-size 500 --sync --sync-batch-size 1000 --concurrency 8
```

### Option 3 — Upload Your Own Company Files Immediately (Zero CSV Needed)
Open `http://<dev-server-ip>:3000` and use the **paperclip Upload button** in the chat composer (supports `.pdf`, `.docx`, `.xlsx`, `.eml`, `.txt`, `.md`, `.csv`) or call the API directly:
```bash
curl -X POST http://localhost:3000/api/backend/api/v1/connectors/onedrive/upload \
  -F "file=@./company_policy.pdf" \
  -F "sync_to_vespa=true"
```

---

## 7. Production-Safe Dev Server Networking & Reverse Proxy

### 7.1 Lock Down Internal Ports on Firewall (`ufw`)
Since the frontend proxies all backend calls via `/api/backend/*`, **only expose port `3000` (or `80`/`443` behind Nginx/Caddy)** to your office VPN/LAN — keep Postgres (`5433`), Vespa (`8080`, `19071`), and FastAPI (`8000`) closed externally:
```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# Or if exposing :3000 directly inside private VPN only:
# sudo ufw allow from 10.0.0.0/8 to any port 3000 proto tcp
sudo ufw enable
```

### 7.2 Optional Nginx Reverse Proxy (Clean HTTPS URL `https://rag-dev.yourcompany.internal`)
```nginx
server {
    listen 80;
    server_name rag-dev.yourcompany.internal;

    client_max_body_size 50M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
```
*(Important: keep `proxy_read_timeout 120s;` so cold LLM loads and large document uploads never return `504 Gateway Timeout`.)*

---

## 8. Day-2 Operations & Troubleshooting

### Common Day-2 Commands
```bash
# View live API logs (structured JSON, secrets automatically redacted)
docker compose logs -f --tail=50 api

# Deploy code updates without losing DB, Vespa index, or ONNX cache
git pull
docker compose up -d --build --wait api frontend

# Check container RAM/CPU usage
docker stats --no-stream

# Safe full stop (PRESERVES all volumes & indexed data)
docker compose down

# Nuclear wipe (DELETES Postgres DB, Vespa index, and model cache!)
# docker compose down -v
```

### Quick Troubleshooting Table

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| `api` cannot reach host Ollama (`Connection refused`) on Linux | Missing `host-gateway` mapping or Ollama bound only to `127.0.0.1` | Use **Case A** (containerized Ollama at `http://ollama:11434`) or configure `OLLAMA_HOST=0.0.0.0:11434` + `extra_hosts` (**Case B**). |
| `vespa-poc-vespa` OOM-killed or stuck starting | Server has `<8 GB` free RAM | Ensure at least `8–10 GB` free RAM for Docker (`free -h`). |
| Chat works on `localhost:3000` but fails from teammate's browser | `NEXT_PUBLIC_API_BASE_URL` accidentally set to `http://localhost:8000` | Verify `.env` has `NEXT_PUBLIC_API_BASE_URL=/api/backend` and rebuild: `docker compose up -d --build --wait frontend`. |
| First chat query takes ~10–15s, next queries take ~1–3s | Ollama cold-loading `qwen2.5:3b` into VRAM | Normal on first request after 5 min idle. Set `OLLAMA_KEEP_ALIVE=30m` on the Ollama service to keep the model warm longer. |
| Permission error writing `/app/.cache/fastembed` | Volume mounted with root ownership | `docker compose exec -u root api chown -R appuser:appuser /app/.cache` then `docker compose restart api`. |
