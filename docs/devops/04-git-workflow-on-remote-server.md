# 04 · Git Workflow on a Remote Linux Server (Safe Cloning, Pulling & Rollbacks)

> **Repository**: `https://github.com/Gokulsidd/email-chat.git` · **Latest Verified Tag**: `v0.9.0`
>
> **Previous**: [`03 · Docker on a Remote Server (Pro Guide)`](./03-docker-on-remote-server-pro-guide.md) · **Next**: [`05 · Safe Shared-Server Vespa Deployment & Sharing the URL`](./05-vespa-safe-shared-server-deployment.md)

---

## 1. Golden Rule of Git on a Server

**The server is a DEPLOYMENT target, NOT a code-editing workstation.**
- Always write, test, and commit code on your local machine → push to GitHub (`origin/main`).
- On the remote server, only **`git pull`** (or `git checkout <tag>`).
- Server-specific files (`.env`, `docker-compose.override.yml`, `backups/`) are in `.gitignore`, so **`git pull` will NEVER overwrite your server secrets or port overrides!**

---

## 2. Cloning Your Repository on the Server

Create an isolated directory for your project:
```bash
sudo mkdir -p /opt/vespa-poc
sudo chown -R "$USER:$USER" /opt/vespa-poc
```

### Option A — Public Repo or HTTPS with Personal Access Token (Simplest)
```bash
git clone https://github.com/Gokulsidd/email-chat.git /opt/vespa-poc
cd /opt/vespa-poc
```
*(If your repo is private on GitHub, GitHub does NOT accept account passwords — generate a **Fine-Grained Read-Only Personal Access Token** at `GitHub → Settings → Developer settings → Personal access tokens` with `Contents: Read-only` permission strictly for `email-chat`.)*

### Option B — Read-Only SSH Deploy Key (Best Security Practice for Company Servers)
Never copy your personal GitHub SSH key onto a shared company server! Instead, generate a **repo-specific, read-only Deploy Key** on the server:
```bash
# 1. Generate a dedicated deploy key on the server (press Enter for no passphrase)
ssh-keygen -t ed25519 -C "vespa-poc-dev-server" -f ~/.ssh/vespa_deploy_key

# 2. Print the PUBLIC key and add it in GitHub:
#    Repo -> Settings -> Deploy keys -> Add deploy key (leave "Allow write access" UNCHECKED!)
cat ~/.ssh/vespa_deploy_key.pub

# 3. Clone using that dedicated key
GIT_SSH_COMMAND="ssh -i ~/.ssh/vespa_deploy_key" git clone git@github.com:Gokulsidd/email-chat.git /opt/vespa-poc
```

---

## 3. Deploying a Specific Release Tag vs Latest `main`

```bash
cd /opt/vespa-poc

# Check current commit & tags
git log -n 5 --oneline
git tag -l

# Pin to a verified stable release (recommended for demos!)
git checkout v0.9.0

# Or stay on latest main branch
git checkout main
```

---

## 4. Day-2 Updates: Deploying New Changes Safely (Zero Data Loss)

After you push a new feature from your laptop to GitHub:
```bash
cd /opt/vespa-poc

# 1. Always check nothing was accidentally edited on the server
git status

# 2. Pull latest commits cleanly (fast-forward only — fails safely instead of creating messy merge commits)
git pull --ff-only origin main

# 3. Check what changed so you only rebuild what's needed!
git log -n 3 --stat

# 4. Rebuild ONLY affected service(s) (keeps DB & Vespa data 100% untouched)
docker compose up -d --build --wait api frontend
```

---

## 5. Instant Rollback If an Update Breaks Something

If a newly pulled commit has a bug, roll back to the previous working commit or release tag in 60 seconds:
```bash
cd /opt/vespa-poc
git log -n 5 --oneline          # Find the previous good commit hash or tag (e.g. v0.9.0)
git checkout v0.9.0             # Roll back code
docker compose up -d --build --wait api frontend
```

---

## 6. Troubleshooting Common Server Git Pitfalls

| Situation | Fix |
| :--- | :--- |
| **`git pull` fails: "Your local changes would be overwritten"** | Inspect with `git diff`. If it was an accidental edit on the server, discard with `git checkout -- <file>` and re-run `git pull --ff-only origin main`. |
| **Accidentally committed `.env` or a key?** | Verify before every commit locally with `git status` (our `.gitignore` already blocks `.env` and `docker-compose.override.yml`). Never run `git add -f .env`. |
| **Need to verify `.env` & `docker-compose.override.yml` are untracked** | Run `git status --ignored` — both should appear under `Ignored files`, never under `Changes to be committed`. |
