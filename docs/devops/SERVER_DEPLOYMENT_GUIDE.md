# Production-Style Server Deployment Guide (`vespa-poc` / `email-chat`)

> **Repository**: https://github.com/Gokulsidd/email-chat.git · **Release Tag**: `v0.9.0` (see [`VERSIONS.md`](../../VERSIONS.md)) · **Shared-Server Series**: [`01`–`05`](./01-linux-server-beginners-guide.md)
>
> **Goal**: Deploy this **exact** Enterprise Hybrid Search & Agentic AI RAG stack (**PostgreSQL 16 + Vespa 8 (`768d bfloat16` HNSW) + FastAPI LangGraph + FastEmbed ONNX (`bge-base-en-v1.5` & `bge-reranker-base`) + Ollama/API LLM + Next.js 15 Antigravity UI with live SSE streaming**) onto a **Linux company dev server** (or Windows/macOS/Cloud VM) and **share one direct URL** with your team.

---

## Quick 10-Step Deployment Checklist

Follow these steps in exact order on your Linux dev server:

| Step | Action | Where to Run | Section |
| :---: | :--- | :--- | :---: |
| **1** | Install Docker Engine + Compose v2, set `vm.max_map_count=262144` (+ NVIDIA toolkit if GPU) | Linux Server | [Step 2.1](#step-21--install-docker--apply-linux-kernel-tuning) |
| **2** | `git clone https://github.com/Gokulsidd/email-chat.git /opt/vespa-poc` | Linux Server | [Step 2.2](#step-22--clone-the-repository-to-the-server) |
| **3** | `cp .env.example .env`, set strong `POSTGRES_PASSWORD` & pick your LLM provider | Linux Server | [Step 2.3](#step-23--configure-env) |
| **4** | Create `docker-compose.override.yml` (locks DB/Vespa/API to localhost + adds Ollama if local) | Linux Server | [Step 2.4](#step-24--configure-docker-composeoverrideyml-ports--optional-ollama) |
| **5** | Launch all containers: `docker compose up -d --build --wait` | Linux Server | [Step 2.5](#step-25--build--launch-the-stack) |
| **6** | Pull LLM (`ollama pull qwen2.5:7b`) OR copy local `.ollama/models` if server is restricted | Linux Server | [Step 2.5](#step-25--build--launch-the-stack) / [2.7](#step-27--heavy-assets-cheat-sheet-ollama-models-onnx-weights--raw-sources) |
| **7** | Restore your `pg_dump` (all 73k emails + XecTec docs) OR stage raw `emails.csv` (`1.33 GB`) | Laptop → Server | [Step 2.6](#step-26--load-data-onto-the-dev-server) |
| **8** | Start PostgreSQL → Vespa `768d bfloat16` sync via `/sync` UI or `POST /api/v1/sync/start` | Browser / Server | [Step 2.6](#step-26--load-data-onto-the-dev-server) |
| **9** | Expose & share URL: LAN `:3000`, Nginx HTTPS (`proxy_buffering off`), Caddy, or Tunnel | Linux Server | [Section 3](#3-share-the-deployed-url-directly-inside-your-company) |
| **10** | Run the 6-command health, SSE streaming, Hardware (`5/5`), and 12-case Eval verification | Linux Server | [Section 5](#5-post-deployment-verification-checklist) |

---

## Architecture Overview (Why Only 1 Port Needs to Be Shared)

All browser traffic — including real-time **SSE thinking/token streams** (`/api/backend/api/v1/rag/chat/stream`), **Hybrid Search Explorer** (`/explorer`), **Sync Manager** (`/sync`), and **Hardware Monitor** (`/hardware`) — enters through Next.js on port **`3000`** and is proxied privately over the internal Docker network (`vespa_poc_net`):

```mermaid
flowchart LR
    Team["Team Browsers<br/>https://vespa-ai.company.local<br/>or http://SERVER_IP:3000"] --> Proxy["Optional Reverse Proxy<br/>Nginx / Caddy (443/80)<br/>SSE proxy_buffering off"]
    Proxy --> UI["vespa-poc-frontend<br/>Next.js 15 (:3000)<br/>Same-Origin /api/backend/*"]
    UI -->|Internal Docker Net| API["vespa-poc-api<br/>FastAPI + LangGraph + FastEmbed (:8000)"]
    API --> PG["vespa-poc-db<br/>PostgreSQL 16 (:5432)"]
    API --> Vespa["vespa-poc-vespa<br/>Vespa 8 (:8080 / :19071 / :19092)"]
    API --> LLM["Ollama GPU (:11434)<br/>or OpenAI / Azure / vLLM"]
```

**Security Win**: On a shared company dev server, you only expose **port `3000`** (or **`80/443`** via Nginx/Caddy). PostgreSQL (`5433`), FastAPI (`8000`), and Vespa (`8080`, `19071`) stay closed to the outside network.

---

## 1. Server Sizing & Prerequisites

### Hardware Requirements (Grounded in Live Measured Telemetry)

| Tier | CPU | RAM | Storage (SSD/NVMe) | GPU (Only if running local Ollama) | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Minimum (Dev POC)** | 8 vCPU | **16 GB** | 40 GB free | None (use OpenAI/Azure/vLLM) or 6–8 GB NVIDIA GPU (`qwen2.5:3b` / `7b`) | Up to ~100k emails, 1–5 concurrent users |
| **Recommended (Company Dev)** | 12–16 vCPU | **32 GB** | 100 GB+ NVMe | **12–24 GB NVIDIA GPU** (RTX 4070 / L4 / A10G) for `qwen2.5:7b`–`14b` | Up to 500k emails, team demos & QA |
| **Scale (1M+ Emails)** | 16–32 vCPU | **64 GB** | 250 GB+ NVMe | 24 GB+ NVIDIA GPU (or dedicated vLLM server) | 1M+ emails (`768d bfloat16` + `paged` cold fields) |

> **Current live footprint (73,007 emails)**: `~5.6 GiB` RAM (Vespa `3.5 GiB` + FastAPI/ONNX `1.9 GiB` + PG + Next.js) + `~11.5 GiB` disk + `~4–5 GiB` VRAM when `qwen2.5:7b` is active.

### Required Software
- **Linux**: Ubuntu `22.04` / `24.04` LTS, Debian `12`, or RHEL / Rocky / AlmaLinux `9`
- **Docker Engine `24+`** & **Docker Compose v2 (`docker compose version`)**
- *(Only for local GPU Ollama)*: NVIDIA driver (`nvidia-smi`) + **NVIDIA Container Toolkit**

---

## 2. Step-by-Step Deployment on a Linux Dev Server

### Step 2.1 — Install Docker & Apply Linux Kernel Tuning

```bash
# 1. Verify existing specs
uname -a && nproc && free -h && df -h

# 2. Install Docker Engine + Compose plugin (Ubuntu / Debian)
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"
newgrp docker

# Verify Docker Compose v2
docker --version
docker compose version
```

> **RHEL / Rocky / AlmaLinux 9**:
> ```bash
> sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
> sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
> sudo systemctl enable --now docker
> sudo usermod -aG docker "$USER"
> ```

**Recommended Linux Kernel Setting for Vespa Proton (HNSW memory mappings):**
```bash
# Vespa maps many index files via mmap — raise vm.max_map_count cleanly
sudo sysctl -w vm.max_map_count=262144
echo "vm.max_map_count=262144" | sudo tee /etc/sysctl.d/99-vespa.conf
```

*(Optional — Install NVIDIA Container Toolkit ONLY if this Linux server has an NVIDIA GPU for local Ollama):*
```bash
nvidia-smi  # confirm host driver works first

# Ubuntu / Debian:
curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | sudo gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
curl -s -L https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list | \
  sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' | \
  sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list
sudo apt-get update && sudo apt-get install -y nvidia-container-toolkit
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
```

---

### Step 2.2 — Clone the Repository to the Server

Create a clean deployment folder (e.g. `/opt/vespa-poc`):

```bash
sudo mkdir -p /opt/vespa-poc
sudo chown -R "$USER:$USER" /opt/vespa-poc
```

#### Option A — Git Clone (Recommended — Easy Updates)
```bash
git clone https://github.com/Gokulsidd/email-chat.git /opt/vespa-poc
cd /opt/vespa-poc

# Optional: pin to the verified release tag
# git checkout v0.8.4
```
*(If the repo is private on GitHub, either authenticate via SSH `git@github.com:Gokulsidd/email-chat.git` or use a GitHub Personal Access Token when prompted.)*

#### Option B — Copy Directly from Your Windows Machine (`tar` + `scp`)
Do **not** transfer `node_modules`, `.next`, `.env`, or the raw Enron CSV (you can copy the CSV or Postgres dump separately in Step 2.6):

```powershell
# Run in PowerShell on your Windows machine inside vespa-poc:
tar --exclude=".git" --exclude=".env" --exclude="frontend/.env.local" `
    --exclude="frontend/node_modules" --exclude="frontend/.next" `
    --exclude="enron email dataset" --exclude="__pycache__" --exclude=".venv" `
    -czf vespa-poc-deploy.tar.gz .

scp vespa-poc-deploy.tar.gz user@<SERVER_IP>:/opt/vespa-poc/
Remove-Item vespa-poc-deploy.tar.gz
```

Then extract on the Linux server:
```bash
cd /opt/vespa-poc
tar -xzf vespa-poc-deploy.tar.gz
rm vespa-poc-deploy.tar.gz
```

---

### Step 2.3 — Configure `.env`

```bash
cd /opt/vespa-poc
cp .env.example .env
nano .env
```

Use this exact production-ready `.env` template (replace `CHANGE_ME_STRONG_DB_PASSWORD` and select **ONE** LLM option):

```dotenv
APP_NAME=Vespa AI Enterprise RAG
APP_ENV=production
LOG_LEVEL=INFO
LOG_FORMAT=json

# PostgreSQL 16 (USE A STRONG PASSWORD ON SHARED DEV SERVERS)
POSTGRES_USER=vespa_user
POSTGRES_PASSWORD=CHANGE_ME_STRONG_DB_PASSWORD
POSTGRES_DB=vespa_poc
POSTGRES_HOST=db
POSTGRES_PORT=5432
POSTGRES_HOST_PORT=5433

# Ports & Single-Port Next.js Proxy
API_HOST_PORT=8000
FRONTEND_HOST_PORT=3000
NEXT_PUBLIC_API_BASE_URL=/api/backend

# Vespa 8 Engine
VESPA_URL=http://vespa:8080
VESPA_CONFIG_URL=http://vespa:19071
VESPA_HTTP_PORT=8080
VESPA_CONFIG_PORT=19071
VESPA_NAMESPACE=poc
VESPA_DOCUMENT_TYPE=doc
VESPA_EMAIL_TYPE=email
ENRON_CSV_PATH=/data/enron/emails.csv

# Embedding & Cross-Encoder Reranker (768-dim bfloat16 HNSW + 278M BGE Reranker)
RAG_AGENT_MODE=langgraph
RAG_MAX_TOOL_ITERATIONS=3
QUERY_EMBEDDER_BACKEND=fastembed
QUERY_EMBEDDER_MODEL=BAAI/bge-base-en-v1.5
VESPA_VECTOR_DIMENSIONS=768
RERANKER_ENABLED=true
RERANKER_MODEL=BAAI/bge-reranker-base
RERANKER_MIN_SCORE=-5.5

# ==============================================================================
# CHOOSE ONE LLM PROVIDER BELOW:
# ==============================================================================

# OPTION 1 (Recommended for Linux GPU Server — Containerized Ollama):
RAG_LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://ollama:11434
OLLAMA_MODEL=qwen2.5:7b
OLLAMA_NUM_CTX=8192

# OPTION 2 (Host-Installed Linux Ollama — requires docker-compose.override.yml below):
# RAG_LLM_PROVIDER=ollama
# OLLAMA_BASE_URL=http://host.docker.internal:11434
# OLLAMA_MODEL=qwen2.5:7b
# OLLAMA_NUM_CTX=8192

# OPTION 3 (Zero-GPU Server — Groq Cloud Ultra-Fast Inference, https://console.groq.com/keys):
# RAG_LLM_PROVIDER=groq
# GROQ_API_KEY=gsk_...
# GROQ_BASE_URL=https://api.groq.com/openai/v1
# GROQ_MODEL=openai/gpt-oss-120b

# OPTION 4 (Zero-GPU Server — OpenAI / Azure OpenAI / Company vLLM / LiteLLM):
# RAG_LLM_PROVIDER=openai
# OPENAI_API_KEY=sk-...
# OPENAI_BASE_URL=https://api.openai.com/v1
# OPENAI_MODEL=gpt-4o-mini

# OPTION 4 (Zero-GPU Server — Google AI Studio Gemini):
# RAG_LLM_PROVIDER=gemini
# GEMINI_API_KEY=AIza...
# GEMINI_MODEL=gemini-2.5-flash
```

Lock down `.env` file permissions:
```bash
chmod 600 /opt/vespa-poc/.env
```

---

### Step 2.4 — Configure `docker-compose.override.yml` (Ports + Optional Ollama)

Docker Compose automatically merges `docker-compose.override.yml` with `docker-compose.yml` so you **never have to edit the core compose file**.

#### Case A — Linux Server WITH NVIDIA GPU (Containerized Ollama — Cleanest!)
Create `/opt/vespa-poc/docker-compose.override.yml`:

```yaml
services:
  # Bind internal admin/DB ports to localhost ONLY — only :3000 is network-accessible
  db:
    ports: !override
      - "127.0.0.1:${POSTGRES_HOST_PORT:-5433}:5432"
  vespa:
    ports: !override
      - "127.0.0.1:${VESPA_HTTP_PORT:-8080}:8080"
      - "127.0.0.1:${VESPA_CONFIG_PORT:-19071}:19071"
  api:
    ports: !override
      - "127.0.0.1:${API_HOST_PORT:-8000}:8000"
    depends_on:
      ollama:
        condition: service_started

  ollama:
    image: ollama/ollama:latest
    container_name: vespa-poc-ollama
    restart: unless-stopped
    volumes:
      - ollama_models:/root/.ollama
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu]
    networks:
      - vespa_poc_net

volumes:
  ollama_models:
```

> **CPU-Only Ollama Server (No NVIDIA GPU)?** Remove the `deploy:` block above and set `OLLAMA_MODEL=qwen2.5:3b` in `.env`.

#### Case B — Host-Installed Ollama on Linux (Not in Docker)
On Linux, `host.docker.internal` is **not** resolved automatically unless you add `extra_hosts`. Also bind host Ollama to Docker's bridge interface:

```bash
# On host Linux (systemd override so Ollama accepts Docker bridge traffic):
sudo mkdir -p /etc/systemd/system/ollama.service.d
printf "[Service]\nEnvironment=\"OLLAMA_HOST=0.0.0.0:11434\"\n" | sudo tee /etc/systemd/system/ollama.service.d/override.conf
sudo systemctl daemon-reload && sudo systemctl restart ollama
ollama pull qwen2.5:7b
```

And create `/opt/vespa-poc/docker-compose.override.yml`:
```yaml
services:
  db:
    ports: !override
      - "127.0.0.1:${POSTGRES_HOST_PORT:-5433}:5432"
  vespa:
    ports: !override
      - "127.0.0.1:${VESPA_HTTP_PORT:-8080}:8080"
      - "127.0.0.1:${VESPA_CONFIG_PORT:-19071}:19071"
  api:
    ports: !override
      - "127.0.0.1:${API_HOST_PORT:-8000}:8000"
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

#### Case C — Using OpenAI / Azure OpenAI / vLLM / Gemini (Zero GPU, No Ollama)
Create `/opt/vespa-poc/docker-compose.override.yml` just to lock internal ports to localhost:
```yaml
services:
  db:
    ports: !override
      - "127.0.0.1:${POSTGRES_HOST_PORT:-5433}:5432"
  vespa:
    ports: !override
      - "127.0.0.1:${VESPA_HTTP_PORT:-8080}:8080"
      - "127.0.0.1:${VESPA_CONFIG_PORT:-19071}:19071"
  api:
    ports: !override
      - "127.0.0.1:${API_HOST_PORT:-8000}:8000"
```

---

### Step 2.5 — Build & Launch the Stack

```bash
cd /opt/vespa-poc
docker compose up -d --build --wait
```

> **First boot timing (`~3–6 minutes`)**:
> 1. `vespa-poc-vespa` initializes its Proton storage & downloads the HuggingFace `BAAI/bge-base-en-v1.5` ONNX model (`~430 MB`) when `vespa-init` deploys `vespa/app`.
> 2. `vespa-poc-api` warms `BAAI/bge-base-en-v1.5` and `BAAI/bge-reranker-base` into the persistent `model_cache` Docker volume in the background (so subsequent restarts take `<5 seconds`).
> 3. `vespa-poc-frontend` compiles the Next.js 15 standalone production bundle.

**If using Case A (Containerized Ollama), pull your LLM model once:**
```bash
docker compose exec ollama ollama pull qwen2.5:7b
# Optional smaller fallback (100% GPU on 6 GB VRAM):
# docker compose exec ollama ollama pull qwen2.5:3b
```

Check all containers are `Up (healthy)`:
```bash
docker compose ps
```

---

### Step 2.6 — Load Data onto the Dev Server

Choose either **Option A** (clone your exact local emails/docs database) or **Option B** (fresh CSV staging).

#### Option A — Clone Your Exact Local PostgreSQL Corpus (Fastest & Exact Match)

1. **On your Windows laptop** (dumps all 73,007 emails, attachments, XecTec Outlook/Exchange emails, and OneDrive/Laserfiche docs):
   ```powershell
   docker compose exec -T db pg_dump -U vespa_user -d vespa_poc -Fc > vespa_poc_dump.dump
   scp vespa_poc_dump.dump user@<SERVER_IP>:/opt/vespa-poc/
   ```

2. **On the Linux dev server** (restore into Postgres and reset sync flags so Vespa builds fresh 768d `bfloat16` vectors):
   ```bash
   cd /opt/vespa-poc
   docker compose exec -T db pg_restore -U vespa_user -d vespa_poc --clean --if-exists --no-owner < vespa_poc_dump.dump
   docker compose exec -T db psql -U vespa_user -d vespa_poc -c \
     "UPDATE emails SET vespa_synced = FALSE, vespa_synced_at = NULL; UPDATE documents SET vespa_synced = FALSE;"
   rm vespa_poc_dump.dump
   ```

3. **Kick off Vespa 768d HNSW sync** (either from the UI at **`http://<SERVER_IP>:3000/sync`** by clicking **Start Sync**, or via curl):
   ```bash
   curl -X POST http://127.0.0.1:8000/api/v1/sync/start \
     -H "Content-Type: application/json" \
     -d '{"mode":"incremental","batch_size":500,"concurrency":4}'
   ```
   *(The Sync Manager automatically priority-syncs enterprise docs and Outlook/Exchange emails in `<2 seconds` first, then streams the remaining Enron dataset in safe batches while you watch live progress, throughput, and ETA at `/sync`!)*

#### Option B — Fresh Dataset Staging (Enron CSV + UI Uploads)
```bash
# Copy emails.csv (~1.33 GB) from your laptop to the server, then stage into the Docker volume:
scp "enron email dataset/emails.csv" user@<SERVER_IP>:/tmp/emails.csv
# On the server:
docker cp /tmp/emails.csv vespa-poc-api:/data/enron/emails.csv
rm /tmp/emails.csv
```
Then open **`http://<SERVER_IP>:3000/sync`** to ingest batches into PostgreSQL and sync to Vespa, or drag-and-drop `.pdf` / `.docx` / `.xlsx` / `.eml` files directly onto the chatbox at **`/`**!

---

### Step 2.7 — Heavy Assets Cheat Sheet (Ollama Models, ONNX Weights & Raw Sources)

You **do not** push large binaries or raw datasets into Git. Handle each asset cleanly depending on whether your dev server has internet access:

| Asset | Current Size | If Dev Server Has Internet (Recommended) | If Server Is Slow / Restricted (Copy from Your Laptop) |
| :--- | :---: | :--- | :--- |
| **Ollama LLM (`qwen2.5:7b`)** | `~4.7 GB` (`qwen2.5:3b` is `~1.9 GB`) | Run `docker compose exec ollama ollama pull qwen2.5:7b` (or `ollama pull qwen2.5:7b` on host). | Copy `%USERPROFILE%\.ollama\models` directly into the server's `/root/.ollama/models` (or `ollama_models` Docker volume) — **zero re-download needed!** |
| **Raw Enron CSV (`emails.csv`)** | `1.33 GB` (517k emails total) | **Only needed** if you want to ingest *more* Enron rows beyond what's already in your `pg_dump`. Stage with `scp` + `docker cp` into `vespa-poc-api:/data/enron/emails.csv`. | Same: `scp "enron email dataset/emails.csv" user@<IP>:/tmp/` → `docker cp /tmp/emails.csv vespa-poc-api:/data/enron/emails.csv`. |
| **FastEmbed ONNX Models** (`bge-base-en-v1.5` + `bge-reranker-base`) | `~1.5 GB` | Auto-downloaded once on first `api` startup into persistent Docker volume `model_cache`. | Export `vespa-poc_model_cache` tar from laptop & extract into server's `model_cache` volume (commands below). |
| **Vespa Document Embedder ONNX** (`bge-base-en-v1.5`) | `~430 MB` | Auto-downloaded once by Vespa from HuggingFace when `vespa-init` deploys `vespa/app`. | Place local `.onnx` + `tokenizer.json` inside `vespa/app/models/` and change `url=` to `path=` in `vespa/app/services.xml`. |
| **Raw Enterprise Sources** (Outlook, Exchange, OneDrive, Laserfiche) | Varies | Set `MS_GRAPH_*` / `LASERFICHE_*` in `.env` for live connectors, or upload `.pdf`/`.docx`/`.xlsx`/`.eml` via chatbox drag-and-drop & `POST /api/v1/connectors/{source}/upload`. | Already preserved inside your PostgreSQL `pg_dump` (`emails`, `email_attachments`, `documents` tables). |

#### Copy Ollama Models Directly from Windows Laptop → Linux Server (Skip 4.7 GB Download)
```powershell
# 1. On Windows (PowerShell): tar your local Ollama models directory
tar -C "$env:USERPROFILE\.ollama" -cf ollama-models.tar models
scp ollama-models.tar user@<SERVER_IP>:/tmp/
Remove-Item ollama-models.tar
```
```bash
# 2a. On Linux server — if using Containerized Ollama (Case A):
docker compose exec -T ollama sh -c "mkdir -p /root/.ollama && tar -xf - -C /root/.ollama" < /tmp/ollama-models.tar
rm /tmp/ollama-models.tar
docker compose exec ollama ollama list

# 2b. On Linux server — if using Host-Installed Ollama (Case B):
sudo tar -xf /tmp/ollama-models.tar -C /usr/share/ollama/.ollama/
sudo chown -R ollama:ollama /usr/share/ollama/.ollama/models
rm /tmp/ollama-models.tar
ollama list
```

#### Copy FastEmbed ONNX Cache Volume (`model_cache`) Laptop → Linux Server (Optional Air-Gap)
```powershell
# 1. On Windows: export model_cache volume
docker run --rm -v vespa-poc_model_cache:/src alpine tar -czf - -C /src . > model_cache.tar.gz
scp model_cache.tar.gz user@<SERVER_IP>:/tmp/
Remove-Item model_cache.tar.gz
```
```bash
# 2. On Linux server (after `docker compose up -d` creates the volume):
docker run --rm -i -v vespa-poc_model_cache:/dst alpine tar -xzf - -C /dst < /tmp/model_cache.tar.gz
rm /tmp/model_cache.tar.gz
docker compose restart api
```

> **Key Rule on Raw `emails.csv`**:
> - If you restore your `pg_dump` (Option A), **all 73,007 ingested emails + 10,038 attachments + 7 XecTec emails + 2 OneDrive/Laserfiche docs are already inside PostgreSQL** — you do **NOT** need `emails.csv` to search, chat, or re-sync those 73,007 emails to Vespa!
> - You **only** need to copy `emails.csv` (`1.33 GB`) onto the dev server if you plan to click **"Ingest Enron Batch"** on `/sync` to load *more* rows from the 517k dataset (row `73,001+`).

---

## 3. Share the Deployed URL Directly Inside Your Company

Choose the option that matches your company IT setup:

### Option 1 — Direct Company LAN / VPN URL (Zero Reverse Proxy Needed — Fastest)

If teammates are on the same corporate LAN or VPN as the dev server:

```bash
# Find the dev server's internal IP
hostname -I

# Ubuntu UFW firewall: allow ONLY SSH (22) and the app (3000)
sudo ufw allow 22/tcp
sudo ufw allow 3000/tcp
sudo ufw enable
sudo ufw status
```
> **RHEL / Rocky / AlmaLinux (`firewalld`)**:
> ```bash
> sudo firewall-cmd --permanent --add-port=3000/tcp
> sudo firewall-cmd --reload
> ```

**Share directly with your team:**
- Chat Workspace: **`http://<SERVER_IP>:3000`**
- Search Explorer & 12-Case Eval: **`http://<SERVER_IP>:3000/explorer`**
- Sync Manager: **`http://<SERVER_IP>:3000/sync`**
- Nested Hardware Monitor: **`http://<SERVER_IP>:3000/hardware`**

---

### Option 2 — Clean Company Domain + HTTPS via Nginx (Recommended for Shared Dev Server)

Point an internal DNS record (e.g. `vespa-ai.dev.yourcompany.com`) to `<SERVER_IP>`, install Nginx, and use this **exact SSE-safe configuration** (note `proxy_buffering off` — **required** so live agent thinking & token streaming do not buffer!):

```bash
sudo apt-get update && sudo apt-get install -y nginx apache2-utils
# Optional: protect your dev URL with a simple team password:
sudo htpasswd -c /etc/nginx/.htpasswd vespa-team
```

Create `/etc/nginx/sites-available/vespa-poc`:
```nginx
server {
    listen 80;
    server_name vespa-ai.dev.yourcompany.com;

    # Optional: comment out these 2 lines if your company VPN/SSO handles auth
    auth_basic "Vespa AI Dev Environment";
    auth_basic_user_file /etc/nginx/.htpasswd;

    # Allow binary PDF/DOCX/XLSX uploads via chatbox & connectors
    client_max_body_size 50M;

    # Zero-buffer SSE streaming route (live agent thinking + token streaming)
    location = /api/backend/api/v1/rag/chat/stream {
        proxy_pass http://127.0.0.1:3000;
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

    # Standard UI pages + JSON API proxy
    location / {
        proxy_pass http://127.0.0.1:3000;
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

Enable and reload Nginx:
```bash
sudo ln -sf /etc/nginx/sites-available/vespa-poc /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# Optional HTTPS with Let's Encrypt (if public DNS) or your company's internal CA cert:
# sudo certbot --nginx -d vespa-ai.dev.yourcompany.com
```

*(If running behind Nginx on `80/443`, also bind `frontend` to `127.0.0.1:3000:3000` in `docker-compose.override.yml` so all traffic enters through Nginx.)*

---

### Option 3 — Caddy Reverse Proxy (6 Lines, Auto-HTTPS + Native Zero-Buffer SSE)

Caddy handles TLS certificates and SSE streaming automatically with zero extra directives:

```caddyfile
vespa-ai.dev.yourcompany.com {
    reverse_proxy 127.0.0.1:3000 {
        flush_interval -1
    }
}
```

---

### Option 4 — Instant Shareable HTTPS URL with Zero Firewall Changes (Cloudflare Tunnel / Tailscale)

If your IT team does not allow opening inbound ports on the dev server:

```bash
# Temporary quick tunnel (gives an instant https://<random>.trycloudflare.com URL):
docker run --rm --network host cloudflare/cloudflared:latest \
  tunnel --url http://127.0.0.1:3000
```
*(For a permanent company URL like `https://vespa-ai.company.com`, create a Named Tunnel in Cloudflare Zero Trust or use `tailscale serve 3000` inside your company Tailnet.)*

---

## 4. Deploying on Other Servers (Optional)

### A. Windows Server (`2022` / `11 Pro`)
1. Install **Docker Desktop** (WSL2 backend) + NVIDIA GPU driver (if using local GPU).
2. Copy the repo, create `.env` (with `OLLAMA_BASE_URL=http://host.docker.internal:11434` if running Windows Ollama, or use `ollama` container).
3. Run `docker compose up -d --build --wait`.
4. Open inbound port `3000` in Windows Defender Firewall (Domain/Private profile only):
   ```powershell
   New-NetFirewallRule -DisplayName "Vespa AI UI (3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Domain,Private
   ```
5. Share `http://<WINDOWS_SERVER_IP>:3000` on your corporate LAN/VPN.

### B. macOS Server / Mac Studio (Apple Silicon M1/M2/M3/M4)
1. Install **Docker Desktop for Mac** (allocate `>= 12 GB` RAM in Docker Settings -> Resources) and native **Ollama for macOS** (native Metal GPU acceleration is much faster than Linux containers on Apple Silicon!).
2. Start Ollama on host with `OLLAMA_HOST=0.0.0.0:11434 ollama serve` and run `ollama pull qwen2.5:7b`.
3. In `.env`, set `OLLAMA_BASE_URL=http://host.docker.internal:11434` and `OLLAMA_MODEL=qwen2.5:7b`.
4. Run `docker compose up -d --build --wait` and share `http://<MAC_IP>:3000`.

### C. Cloud VMs (AWS EC2 / Azure VM / GCP Compute Engine)
- **Recommended instances**:
  - *With GPU*: AWS `g5.xlarge` / `g6.xlarge` (L4/A10G 24 GB VRAM), Azure `Standard_NC4as_T4_v3`, GCP `g2-standard-8` (L4 24 GB)
  - *Zero GPU (with OpenAI/Azure OpenAI/Gemini)*: AWS `m7i.2xlarge` (8 vCPU / 32 GB RAM), Azure `Standard_D8s_v5`, GCP `e2-standard-8`
- **Security Group / NSG Rules**: Allow inbound `443` (or `3000`) **restricted strictly to your company office/VPN CIDR** (never expose an unauthenticated dev app to `0.0.0.0/0`).
- Follow the exact Linux instructions in **Section 2**.

---

## 5. Post-Deployment Verification Checklist

Run these 6 checks right after `docker compose up -d --build --wait`:

```bash
# 1. All containers healthy
docker compose ps

# 2. Frontend + same-origin backend health
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS http://127.0.0.1:3000/api/backend/health

# 3. All UI pages return HTTP 200
for p in / /explorer /sync /hardware; do
  printf "%-12s -> HTTP %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3000$p")"
done

# 4. Nested Hardware Telemetry (expect healthy_services: 5/5)
curl -fsS http://127.0.0.1:3000/api/backend/api/v1/monitor/hardware | python3 -c \
  "import sys,json; d=json.load(sys.stdin); print('Healthy:', d['summary']['healthy_services'], '/', d['summary']['total_services'], 'collection_ms:', d['collection_ms'])"

# 5. Live SSE Agent Streaming (verify status -> trace -> citations -> token -> done)
curl -N -s -X POST http://127.0.0.1:3000/api/backend/api/v1/rag/chat/stream \
  -H "Content-Type: application/json" \
  -d '{"question":"How many emails and documents are currently indexed?","mode":"hybrid"}' | head -n 30

# 6. 12-Case Golden Search Evaluation (if XecTec + Enron corpus loaded)
curl -fsS -X POST "http://127.0.0.1:3000/api/backend/api/v1/rag/eval?use_reranker=true" | python3 -c \
  "import sys,json; d=json.load(sys.stdin); print('Hybrid Recall@5:', d['summary']['hybrid'])"
```

---

## 6. Day-2 Operations (Updates, Backups & Maintenance)

### Deploy New Code Updates (Zero Data Loss)
All persistent state lives in named Docker volumes (`postgres_data`, `vespa_data`, `enron_data`, `model_cache`, `ollama_models`). Updating code never wipes data:
```bash
cd /opt/vespa-poc
git pull origin main
docker compose up -d --build --wait api frontend
```
*(Never run `docker compose down -v` in dev/staging — the `-v` flag deletes volumes!)*

### Automated Daily PostgreSQL Backup (Cron)
```bash
mkdir -p /opt/vespa-poc/backups
# Add to `crontab -e` (runs daily at 02:00, keeps last 7 days):
# 0 2 * * * cd /opt/vespa-poc && docker compose exec -T db pg_dump -U vespa_user -d vespa_poc -Fc > /opt/vespa-poc/backups/vespa_poc_$(date +\%F).dump && find /opt/vespa-poc/backups -name "*.dump" -mtime +7 -delete
```

### Live Monitoring & Logs
- **Browser UI**: Open **`/hardware`** for live nested CPU/RAM/VRAM/Disk/daemon/table/index telemetry and **`/sync`** for sync health.
- **CLI Logs**:
  ```bash
  docker compose logs -f --tail=100 api frontend
  ```

---

## 7. Troubleshooting Common Server Issues

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| **Chat answer pops all at once instead of streaming** | Nginx / corporate proxy is buffering SSE chunks | Ensure `proxy_buffering off; proxy_cache off; gzip off;` on `/api/backend/api/v1/rag/chat/stream` (see Section 3, Option 2). |
| **`ollama` shows `unreachable` in `/hardware`** | Host Ollama only listens on `127.0.0.1` or Linux container lacks `host-gateway` | Use containerized Ollama (Case A) OR add `extra_hosts: ["host.docker.internal:host-gateway"]` + `OLLAMA_HOST=0.0.0.0:11434` (Case B). |
| **Vespa fails to start or crashes under load** | Low RAM (`< 8 GB` free) or low `vm.max_map_count` | Run `sudo sysctl -w vm.max_map_count=262144` and verify `free -h` has at least `6+ GB` available. |
| **Next.js Docker build fails fetching Google Fonts** | Air-gapped corporate network blocks `fonts.googleapis.com` or transient timeout | Retry `docker compose build frontend`; for air-gapped servers, replace `next/font/google` in `frontend/src/app/layout.tsx` with system UI / monospace font stacks. |
| **Port `3000` or `5433` already in use** | Another service owns the host port | Change `FRONTEND_HOST_PORT` or `POSTGRES_HOST_PORT` in `.env` and re-run `docker compose up -d`. |
| **First LLM response takes ~15–20s** | Cold model load into GPU VRAM (Ollama auto-unloads after 5m idle) | Normal on first turn; keep warm longer by setting `OLLAMA_KEEP_ALIVE=30m` on the Ollama service. |
