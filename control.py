"""Safe service control (start/stop/restart) and live log retrieval."""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = Path(os.environ.get("SERVICE_MAP_CONFIG", str(BASE_DIR / "config.json")))

ALLOWED_ACTIONS = {"start", "stop", "restart"}


def _load_control_cfg() -> dict[str, Any]:
    if CONFIG_PATH.is_file():
        try:
            return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def _blocked_containers() -> set[str]:
    cfg = _load_control_cfg()
    return set(cfg.get("blocked_containers", ["caddy"]))


def _allowed_system_units() -> set[str]:
    cfg = _load_control_cfg()
    return set(cfg.get("allowed_system_units", []))


def _run(cmd: list[str], timeout: float = 10.0) -> tuple[int, str]:
    try:
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=timeout,
            check=False,
        )
        return proc.returncode, proc.stdout.strip()
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 1, str(exc)


def can_control(node: dict[str, Any]) -> bool:
    kind = node.get("kind")
    if kind == "docker":
        return node.get("container") not in _blocked_containers()
    if kind == "systemd_user":
        return bool(node.get("unit"))
    if kind == "systemd":
        return node.get("unit") in _allowed_system_units()
    return False


def control_service(node: dict[str, Any], action: str) -> tuple[bool, str]:
    if action not in ALLOWED_ACTIONS:
        return False, f"Invalid action: {action}"
    if not can_control(node):
        return False, "Service control is blocked by security policy"

    kind = node.get("kind")
    if kind == "docker":
        cname = node["container"]
        rc, out = _run(["docker", action, cname], timeout=20.0)
        return rc == 0, out or f"docker {action} {cname}: {'OK' if rc == 0 else 'FAIL'}"

    if kind == "systemd_user":
        unit = node["unit"]
        if unit == "service-map.service" and action == "stop":
            return False, "Cannot stop the dashboard itself from the UI"
        rc, out = _run(["systemctl", "--user", action, unit], timeout=12.0)
        return rc == 0, out or f"systemctl --user {action} {unit}: OK"

    if kind == "systemd":
        unit = node["unit"]
        rc, out = _run(["sudo", "-n", "systemctl", action, unit], timeout=12.0)
        return rc == 0, out or f"systemctl {action} {unit}: OK"

    return False, "Unsupported service kind"


def get_logs(node: dict[str, Any], lines: int = 80) -> tuple[bool, str]:
    lines = max(10, min(300, lines))
    kind = node.get("kind")
    if kind == "docker" and node.get("container"):
        rc, out = _run(["docker", "logs", "--tail", str(lines), node["container"]], timeout=5.0)
        return rc == 0, out or "(logs empty)"

    if kind == "systemd" and node.get("unit"):
        rc, out = _run(["sudo", "-n", "journalctl", "-u", node["unit"], "-n", str(lines), "--no-pager"], timeout=5.0)
        return rc == 0, out or "(logs empty)"

    if kind == "systemd_user" and node.get("unit"):
        rc, out = _run(["journalctl", "--user", "-u", node["unit"], "-n", str(lines), "--no-pager"], timeout=5.0)
        return rc == 0, out or "(logs empty)"

    cfg = _load_control_cfg()
    log_map = cfg.get("log_map", {})
    log_path = log_map.get(node.get("id", ""))
    if log_path:
        return read_log_file(log_path, lines)

    return False, "Log viewing is not available for this node"


def read_log_file(path_str: str, lines: int = 100) -> tuple[bool, str]:
    p = Path(path_str).resolve()
    home_root = Path.home().resolve()
    if home_root not in p.parents and p != home_root:
        return False, "Access denied"
    if not p.is_file():
        return False, f"File not found: {path_str}"
    try:
        content = p.read_text(encoding="utf-8", errors="ignore").splitlines()
        return True, "\n".join(content[-lines:]) or "(file empty)"
    except OSError as exc:
        return False, str(exc)
