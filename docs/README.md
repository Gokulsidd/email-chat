# Documentation Hub (`vespa-poc` / `email-chat`)

> Clean, modular documentation organized by purpose so you never have to dig through a single giant file.

---

## 1. Remote Linux & DevOps Guides (`docs/devops/`)

Follow in order if you are deploying to a **shared company Linux dev server** (`8 vCPU / 14 GiB RAM / 0B Swap` + `dev1.ppk`):

| Guide | What You Will Learn |
| :--- | :--- |
| [`01 · Remote Linux Server Beginner's Guide`](./devops/01-linux-server-beginners-guide.md) | Reading `lscpu`/`free -h`/`ss`, daily commands, `tmux` disconnect protection, OOM-killer awareness, and shared-server safety rules |
| [`02 · File Transfer (WinSCP, SCP, PuTTY .ppk & VS Code)`](./devops/02-file-transfer-winscp-scp-ssh.md) | Using **WinSCP** natively with `dev1.ppk`, converting `.ppk` → `.pem` for PowerShell `ssh`/`scp` & VS Code Remote-SSH, and checksum verification |
| [`03 · Docker on a Remote Server (Pro Guide)`](./devops/03-docker-on-remote-server-pro-guide.md) | Auditing existing company containers/ports, scoped `docker compose` ops, hard `mem_limit` caps for `0B Swap` hosts, and commands NEVER to run |
| [`04 · Git Workflow on a Remote Server`](./devops/04-git-workflow-on-remote-server.md) | Cloning with read-only Deploy Keys or PATs, pinning tags (`v0.9.0`), zero-downtime `git pull --ff-only`, and instant rollbacks |
| [`05 · Safe Shared-Server Vespa Deployment & URL Guide`](./devops/05-vespa-safe-shared-server-deployment.md) | Exact 10-step zero-impact deployment (`mem_limit` caps, port isolation, Groq zero-VRAM config, binary-safe `pg_dump`/`docker cp`, PuTTY/Nginx/Tunnel access, safe teardown) |
| [`06 · Vespa DevOps Command Playbook`](./devops/06-vespa-devops-command-playbook.md) | Complete pre/during/post-deployment command manual, Day-2 operations, Linux server DevOps mastery cheatsheet, and battle-tested incident triage matrix |
| [`Multi-Server Deployment Reference`](./devops/SERVER_DEPLOYMENT_GUIDE.md) | General deployment reference covering Linux GPU/CPU, Windows Server, macOS Apple Silicon, Cloud VMs (AWS/Azure/GCP), and offline model/CSV transfers |

---

## 2. System & Search Architecture (`docs/architecture/`)

| Document | Purpose |
| :--- | :--- |
| [`HOW_SEARCH_WORKS.md`](./architecture/HOW_SEARCH_WORKS.md) | Deep dive into PostgreSQL vs Vespa storage, indexing flow, 8-stage hybrid search + reranking pipeline, and ranking math |
| [`HOW_SECURITY_GROUP_SEARCH_WORKS.md`](./architecture/HOW_SECURITY_GROUP_SEARCH_WORKS.md) | Plain-English + deep technical guide to Security Group & Collection ACLs, Vespa `fast-search` pre-filtering, partial updates, and 6-layer security enforcement |
| [`ARCHITECTURE_AND_INFRA_REPORT.md`](./architecture/ARCHITECTURE_AND_INFRA_REPORT.md) | Full system topology, Docker container footprint, and hardware scaling tiers (`100k` → `1M+` emails) |
| [`FRONTEND_ARCHITECTURE.md`](./architecture/FRONTEND_ARCHITECTURE.md) | Next.js 15 modular layout, 3-layer HTTP client pool, CSP/security headers, and UI Phases 1–5 verification logs |
| [`PORTS_AND_ENDPOINTS.md`](./architecture/PORTS_AND_ENDPOINTS.md) | Complete reference for every host/container port, FastAPI REST/SSE endpoint, and Next.js frontend route |
| [`SECURITY_GROUP_SEARCH_PLAN.md`](./architecture/SECURITY_GROUP_SEARCH_PLAN.md) | Architecture, design Q&A log, open trade-offs for lead review, and phased plan for Security Group–scoped search & chat |

---

## 3. Project History, Status & Operations (`docs/project/`)

| Document | Purpose |
| :--- | :--- |
| [`PROJECT_STATUS_REPORT.md`](./project/PROJECT_STATUS_REPORT.md) | Complete tech stack, package-by-package inventory ("for what"), completed capabilities, and status summary |
| [`POST_POC_ROADMAP.md`](./project/POST_POC_ROADMAP.md) | Production hardening backlog (SSO/OAuth2 RBAC, live MS Graph webhooks, persistent chat DB, CI/CD) |
| [`PROJECT_MEMORY.md`](./project/PROJECT_MEMORY.md) | Chronological engineering decision log & iteration memory (`Iterations 1–10`) |
| [`COMMAND_LOG.md`](./project/COMMAND_LOG.md) | Complete audited developer command manual (`#1`–`#74`) |

---

## 4. Root Release Files
- [`README.md`](../README.md) — Project landing page & quick start
- [`VERSIONS.md`](../VERSIONS.md) — Release changelog (`v0.4.0` → `v0.9.0`) & pinned package/model matrix
- [`VERSION`](../VERSION) — Current semantic version (`0.9.0`)
