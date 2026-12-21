# 01 · Remote Linux Server Beginner's Guide (Commands, Monitoring & Pro Tricks)

> **Audience**: Developers deploying onto a shared remote Linux server (`developer1@iZgw84eq7gww70m65txrucZ` — `8 vCPU`, `14 GiB RAM`, `8.8 GiB available`, `0B Swap`, `167 GiB free disk`).
>
> **Next Guide**: [`02 · File Transfer (WinSCP, SCP, PuTTY .ppk & VS Code)`](./02-file-transfer-winscp-scp-ssh.md)

---

## 1. Understanding Your Server's Numbers First

Before running anything on a **shared company server**, always read its health like a pilot checking instruments:

```bash
lscpu | grep -E "Model name|CPU\(s\)|Core"   # CPU cores & threads
free -h                                       # Memory & Swap
df -h /                                       # Disk free space
uptime                                        # How busy the server is right now
```

### How to Read Your Exact Output (`free -h`)
```text
               total        used        free      shared  buff/cache   available
Mem:            14Gi       6.1Gi       1.4Gi       1.7Gi       9.5Gi       8.8Gi
Swap:             0B          0B          0B
```
- **`used` (`6.1 Gi`)**: RAM actively consumed by **existing company apps already running on this server**. Do NOT disturb them.
- **`available` (`8.8 Gi`)**: The **real RAM budget left** (Linux counts `free` + reclaimable disk cache `buff/cache` together). **Always read `available`, never just `free`.**
- **`Swap: 0B` (CRITICAL WARNING!)**: There is **zero emergency disk swap**. If total RAM hits `14 Gi`, the Linux **OOM-Killer** will immediately terminate a process — possibly an existing company database! That is why Guide 03 & Guide 05 enforce strict Docker `mem_limit` caps.

---

## 2. Essential Daily Linux Commands (Cheat Sheet)

### Navigation & Files
```bash
pwd                     # Print current directory ("Where am I?")
ls -lah                 # List all files (including hidden .env) with human sizes
cd /opt/vespa-poc       # Change directory
cd -                    # Jump back to your previous directory (huge time-saver!)
mkdir -p a/b/c          # Create nested folders safely
cp -r src/ dst/         # Copy folder recursively
mv old new              # Rename or move file/folder
cat .env                # Print small file
less -S big.log         # Scroll huge file safely (press / to search, q to quit)
head -n 30 file.txt     # First 30 lines
tail -f app.log         # Live-stream new lines as they happen (Ctrl+C to stop)
nano .env               # Beginner-friendly terminal editor (Ctrl+O Save, Ctrl+X Exit)
```

### Searching Files & Text
```bash
grep -rn "VESPA_URL" .              # Search text recursively with line numbers
find . -maxdepth 2 -name "*.yml"    # Find files by name
du -sh * | sort -h                  # See which folder is eating disk space!
```

### Networking, Ports & Processes (CRITICAL on Shared Servers)
```bash
# See EVERY port currently occupied on this server (run BEFORE choosing your port!)
sudo ss -tulpn

# Check if a specific port (e.g. 3000 or 3080) is already taken
sudo ss -tulpn | grep ':3000'

# Live CPU & RAM monitor (press q to quit; M sorts by RAM, P sorts by CPU)
top
# (If installed, htop is even cleaner: htop)

# Find which process is running
ps aux | grep nginx
```

### Permissions (`chmod` & `chown`)
```bash
chmod 600 .env                      # Only YOU can read/write secrets (.env, .pem keys)
chmod +x deploy.sh                  # Make a script executable
sudo chown -R "$USER:$USER" /opt/vespa-poc   # Give yourself ownership of a folder
```

---

## 3. Senior DevOps Pro Tricks You Will Use Every Day

### Trick 1 — Use `tmux` So SSH Disconnects NEVER Kill Long Commands
If your Wi-Fi drops while running `docker compose build` or a 15-minute Vespa sync, a normal SSH session dies and aborts the command. **`tmux`** keeps your terminal alive on the server:
```bash
tmux new -s vespa       # Start a named persistent session
# ... run docker compose build or sync ...
# Detach safely (keeps running in background): press Ctrl+B, then D
tmux ls                 # List active sessions after reconnecting
tmux attach -t vespa    # Re-attach right where you left off!
```
*(If `tmux` isn't installed: `screen -S vespa`, detach with `Ctrl+A` then `D`, resume with `screen -r vespa`.)*

### Trick 2 — Shell History & Speed Shortcuts
- **`Ctrl + R`**: Reverse-search every command you ever typed (type `docker` and press `Ctrl+R` again to cycle).
- **`!!`**: Repeat the last command (`sudo !!` re-runs your last command with `sudo`!).
- **`Ctrl + C`**: Cancel the current command safely.
- **`Ctrl + L`**: Clear the screen (keep scrollback).
- **`Tab`**: Auto-complete paths & commands (press twice to see options).

### Trick 3 — Inspect System Logs Without Guessing
```bash
# Check if Linux OOM-Killer ever killed anything (vital on a 0B Swap server!)
dmesg -T | grep -i -E "oom|killed process" | tail -n 10

# Inspect nginx or docker daemon logs
sudo journalctl -u nginx -n 50 --no-pager
sudo journalctl -u docker -n 50 --no-pager
```

---

## 4. Golden Safety Rules on a Shared Company Server

| NEVER Do This | Safe Alternative | Why |
| :--- | :--- | :--- |
| `rm -rf /...` or `rm -rf *` without checking `pwd` | Always run `pwd && ls` first, and target explicit paths like `rm -rf /opt/vespa-poc/tmp` | Linux has no Recycle Bin — deleted files are gone forever. |
| Work as `root` (`sudo su -`) for daily tasks | Stay as `developer1` and prefix individual admin commands with `sudo` | Limits blast radius of typos. |
| Edit `/etc/nginx/nginx.conf` directly without backup | Backup first (`sudo cp file file.bak`), add your own site file in `/etc/nginx/sites-available/`, test with `sudo nginx -t` before `reload` | Prevents taking down existing company sites. |
| Run heavy jobs directly in `/home/developer1` mixed with other projects | Isolate your project in its own directory (e.g. `~/vespa-poc` or `/opt/vespa-poc`) | Clean separation & easy cleanup. |
| Change global firewall (`ufw enable`) blindly on a cloud server | Check `sudo ufw status` and **always allow SSH (`22/tcp`) first**; on Alibaba Cloud/AWS, manage ports via Cloud Security Groups too | Enabling a firewall without port `22` locks everyone out of SSH! |
