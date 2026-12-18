"""Package and deploy the local Vespa application package, then wait until Vespa HTTP is up."""

import io
import json
import os
from pathlib import Path
import sys
import time
import urllib.error
import urllib.request
import zipfile


def wait_for_health(url: str, label: str, timeout_seconds: int = 180) -> None:
    deadline = time.monotonic() + timeout_seconds
    health_url = f"{url.rstrip('/')}/state/v1/health"
    last_err = "no response yet"
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(health_url, timeout=5) as resp:
                if resp.status == 200:
                    payload = json.loads(resp.read().decode("utf-8"))
                    code = payload.get("status", {}).get("code")
                    if code == "up":
                        print(f"[vespa-deploy] {label} is UP ({health_url})", flush=True)
                        return
                    last_err = f"status.code={code}"
        except Exception as exc:
            last_err = str(exc)
        print(f"[vespa-deploy] Waiting for {label} ({last_err})...", flush=True)
        time.sleep(3)
    raise TimeoutError(f"Timed out waiting for {label} at {health_url}: {last_err}")


def build_app_zip(app_dir: Path) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(app_dir.rglob("*")):
            if path.is_file():
                arcname = path.relative_to(app_dir).as_posix()
                zf.write(path, arcname=arcname)
                print(f"[vespa-deploy] Packed {arcname}", flush=True)
    return buf.getvalue()


def deploy_application(config_url: str, zip_bytes: bytes) -> None:
    deploy_url = (
        f"{config_url.rstrip('/')}/application/v2/tenant/default/prepareandactivate"
    )
    req = urllib.request.Request(
        deploy_url,
        data=zip_bytes,
        headers={"Content-Type": "application/zip"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = resp.read().decode("utf-8")
            print(f"[vespa-deploy] Deploy response ({resp.status}): {body}", flush=True)
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        print(f"[vespa-deploy] Deploy FAILED ({exc.code}): {err_body}", file=sys.stderr, flush=True)
        raise


def main() -> int:
    app_dir = Path(os.environ.get("VESPA_APP_DIR", "/vespa-app"))
    config_url = os.environ.get("VESPA_CONFIG_URL", "http://vespa:19071")
    query_url = os.environ.get("VESPA_URL", "http://vespa:8080")
    timeout_seconds = int(os.environ.get("VESPA_DEPLOY_TIMEOUT", "180"))

    if not app_dir.exists():
        print(f"[vespa-deploy] App directory not found: {app_dir}", file=sys.stderr)
        return 1

    wait_for_health(config_url, "Vespa config server", timeout_seconds=timeout_seconds)
    zip_bytes = build_app_zip(app_dir)
    deploy_application(config_url, zip_bytes)
    wait_for_health(query_url, "Vespa container/query endpoint", timeout_seconds=timeout_seconds)
    print("[vespa-deploy] Application deployed and ready.", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
