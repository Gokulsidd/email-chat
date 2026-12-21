# 02 · Transferring Files & Connecting from Windows (`dev1.ppk`, WinSCP, SCP & VS Code)

> **Context**: You are connecting from Windows using a PuTTY private key (**`dev1.ppk`**) to `developer1@<SERVER_IP>`.
>
> **Previous**: [`01 · Remote Linux Server Beginner's Guide`](./01-linux-server-beginners-guide.md) · **Next**: [`03 · Docker on a Remote Server (Pro Guide)`](./03-docker-on-remote-server-pro-guide.md)

---

## 1. Is WinSCP Feasible? **YES — 100%!**

**WinSCP is one of the best GUI tools on Windows** when you have a `.ppk` key, because WinSCP natively reads PuTTY `.ppk` files without any conversion!

### How to Connect WinSCP Using `dev1.ppk`
1. Open **WinSCP** → Click **New Session**.
2. Set:
   - **File protocol**: `SFTP`
   - **Host name**: `<YOUR_SERVER_IP>`
   - **Port number**: `22`
   - **User name**: `developer1`
   - **Password**: *(leave blank)*
3. Click **Advanced...** → **SSH** → **Authentication** → **Private key file**: select `dev1.ppk` → **OK**.
4. Click **Save** (name it `Company-Dev-Server`) → **Login**.

### When to Use WinSCP vs Git vs CLI `scp`

| What You Are Moving | Best Tool | Why |
| :--- | :--- | :--- |
| **Source Code** (`app/`, `frontend/`, `vespa/`) | **Git (`git clone` / `git pull`)** — *NOT WinSCP!* | Keeps clean history, never uploads `node_modules` or `.next`, 1-command rollback. |
| **Database Dump** (`vespa_poc_dump.dump` ~`150–300 MB`) | **WinSCP** (drag-and-drop) or **`scp`** | Binary data excluded from Git; WinSCP shows a visual progress bar & auto-resumes drops! |
| **Raw Dataset** (`emails.csv` `1.33 GB`, only if needed) | **WinSCP** or **`rsync` / `scp`** | Large single file; WinSCP lets you pause/resume cleanly. |
| **Editing `.env` or `docker-compose.override.yml`** | **VS Code Remote-SSH**, **WinSCP editor**, or **`nano`** | Fast, clean, never commits secrets to Git. |

> **NEVER drag-and-drop your whole `vespa-poc/` folder in WinSCP!**
> Your local folder contains `frontend/node_modules/` (tens of thousands of tiny files — takes 30+ minutes over SFTP!), `frontend/.next/`, `archive.zip`, and `enron email dataset/`. Always clone code with **Git**, and only use WinSCP for data files (`.dump`, `.csv`)!

---

## 2. Converting `dev1.ppk` → OpenSSH `.pem` (Unlocks PowerShell `ssh`/`scp` & VS Code Remote-SSH)

PuTTY & WinSCP use `.ppk` format, while **Windows PowerShell (`ssh` / `scp`)** and **VS Code Remote-SSH** expect OpenSSH (`.pem`) format. Converting takes 20 seconds:

1. Open **PuTTYgen** (installed alongside PuTTY/WinSCP).
2. Click **Load** → choose `dev1.ppk`.
3. Top menu: **Conversions** → **Export OpenSSH key** → save as `C:\Users\GOKUL\.ssh\dev1.pem`.
4. Lock Windows file permissions on `dev1.pem` (OpenSSH rejects keys readable by other users):
   ```powershell
   icacls "$env:USERPROFILE\.ssh\dev1.pem" /inheritance:r /grant:r "$($env:USERNAME):(R)"
   ```

### Add an SSH Alias So You Never Type Long Commands Again
Create/edit `C:\Users\GOKUL\.ssh\config`:
```sshconfig
Host company-dev
    HostName <YOUR_SERVER_IP>
    User developer1
    IdentityFile C:\Users\GOKUL\.ssh\dev1.pem
    ServerAliveInterval 60
    ServerAliveCountMax 3
```
*(Notice `ServerAliveInterval 60` — prevents idle SSH disconnects!)*

Now connecting from PowerShell is just:
```powershell
ssh company-dev
```

And copying a PostgreSQL dump from Windows to the Linux server is just:
```powershell
scp vespa_poc_dump.dump company-dev:/tmp/
```

---

## 3. Pro Option: VS Code / Antigravity Remote-SSH

Once `company-dev` is in `~/.ssh/config`:
1. Install the **Remote - SSH** extension.
2. Press `Ctrl+Shift+P` → **Remote-SSH: Connect to Host...** → select **`company-dev`**.
3. Open folder `/opt/vespa-poc` — you get a full graphical file explorer, editor, integrated terminal, and drag-and-drop file upload directly on the remote Linux server!

---

## 4. Handling Large Binary Transfers Safely (Integrity Check)

Whenever you transfer a large file (`vespa_poc_dump.dump` or `emails.csv`) via WinSCP or `scp`, verify it wasn't truncated:

```powershell
# On Windows (PowerShell):
(Get-FileHash vespa_poc_dump.dump -Algorithm SHA256).Hash
```
```bash
# On Linux server:
sha256sum /tmp/vespa_poc_dump.dump
```
If the two hashes match, your file arrived 100% intact.

---

## 5. Key Security Hygiene

- **NEVER** commit `dev1.ppk` or `dev1.pem` to any Git repo or copy private keys onto the shared server.
- **NEVER** leave `.env` world-readable on the server (`chmod 600 .env`).
- Delete temporary dumps from `/tmp/` immediately after restoring (`rm /tmp/vespa_poc_dump.dump`) so other users on the shared server cannot read them.
