"""Background HTTP/HTTPS probe cache, Docker stats, and Cron parser."""

from __future__ import annotations

import getpass
import json
import os
from pathlib import Path
import re
import ssl
import subprocess
import threading
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = Path(os.environ.get("SERVICE_MAP_CONFIG", str(BASE_DIR / "config.json")))
CACHE_TTL_SEC = 20.0


def _load_probes() -> dict[str, str]:
    if CONFIG_PATH.is_file():
        try:
            cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            probes = cfg.get("http_probes")
            if isinstance(probes, dict):
                return {str(k): str(v) for k, v in probes.items()}
        except Exception:
            pass
    return {
        "service_map": "http://127.0.0.1:8092/api/health",
    }


def _probe_url(url: str, timeout: float = 3.0) -> dict[str, Any]:
    t0 = time.monotonic()
    ctx = ssl.create_default_context()
    req = Request(url, headers={"User-Agent": "ServiceMapProbe/1.0"})
    try:
        with urlopen(req, timeout=timeout, context=ctx) as resp:
            ms = int((time.monotonic() - t0) * 1000)
            return {"ok": resp.status < 500, "code": resp.status, "ms": ms}
    except HTTPError as err:
        ms = int((time.monotonic() - t0) * 1000)
        return {"ok": err.code < 500, "code": err.code, "ms": ms}
    except (URLError, OSError, ValueError):
        ms = int((time.monotonic() - t0) * 1000)
        return {"ok": False, "code": 0, "ms": ms}


def _collect_docker_stats() -> dict[str, dict[str, str]]:
    stats: dict[str, dict[str, str]] = {}
    try:
        proc = subprocess.run(
            ["docker", "stats", "--no-stream", "--format", "{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}"],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=4.0,
            check=False,
        )
        if proc.returncode == 0:
            for line in proc.stdout.splitlines():
                parts = line.strip().split("|")
                if len(parts) == 4:
                    name, cpu, mem_use, mem_pct = parts
                    stats[name] = {
                        "cpu": cpu.strip(),
                        "mem": mem_use.split("/")[0].strip(),
                        "memPct": mem_pct.strip(),
                    }
    except (OSError, subprocess.TimeoutExpired):
        pass
    return stats


class TelemetryCache:
    """Thread-safe background cache for HTTP probes and Docker stats."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._probes: dict[str, dict[str, Any]] = {}
        self._docker_stats: dict[str, dict[str, str]] = {}
        self._started = False

    def start(self) -> None:
        if self._started:
            return
        self._started = True
        self.refresh_once()
        t = threading.Thread(target=self._loop, name="telemetry-poller", daemon=True)
        t.start()

    def _loop(self) -> None:
        while True:
            time.sleep(CACHE_TTL_SEC)
            self.refresh_once()

    def refresh_once(self) -> None:
        new_probes: dict[str, dict[str, Any]] = {}
        for nid, url in _load_probes().items():
            new_probes[nid] = _probe_url(url)
        new_stats = _collect_docker_stats()
        with self._lock:
            self._probes = new_probes
            self._docker_stats = new_stats

    def get_snapshot(self) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, str]]]:
        with self._lock:
            return dict(self._probes), dict(self._docker_stats)


CACHE = TelemetryCache()


def _describe_cron_schedule(expr: str) -> str:
    parts = expr.split()
    if len(parts) != 5:
        return expr
    m, h, dom, mon, dow = parts
    if m == "*" and h == "*":
        return "Every minute"
    if m.startswith("*/") and h == "*":
        return f"Every {m[2:]} min"
    if h == "*" and m.isdigit():
        return f"Hourly at :{int(m):02d}"
    if h.isdigit() and m.isdigit() and dom == "*" and mon == "*" and dow == "*":
        return f"Daily at {int(h):02d}:{int(m):02d}"
    return expr


def collect_cron_jobs() -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    sources: list[tuple[str, str]] = []
    current_user = getpass.getuser()

    try:
        proc = subprocess.run(
            ["crontab", "-l"],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=2.0,
            check=False,
        )
        if proc.returncode == 0:
            sources.append((current_user, proc.stdout))
    except (OSError, subprocess.TimeoutExpired):
        pass

    for user, text in sources:
        for line in text.splitlines():
            s = line.strip()
            if not s or s.startswith("#") or re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", s):
                continue
            if s.startswith("@"):
                parts = s.split(None, 1)
                if len(parts) < 2:
                    continue
                sched, cmd = parts[0], parts[1]
                human = sched
            else:
                parts = s.split(None, 5)
                if len(parts) < 6:
                    continue
                sched = " ".join(parts[:5])
                cmd = parts[5]
                human = _describe_cron_schedule(sched)

            log_match = re.search(r">>\s*([^\s&]+)", cmd)
            log_path = log_match.group(1) if log_match else ""
            jobs.append(
                {
                    "user": user,
                    "schedule": sched,
                    "human": human,
                    "command": cmd,
                    "logPath": log_path,
                }
            )
    return jobs
