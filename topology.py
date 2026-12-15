#!/usr/bin/env python3
"""Live server topology discovery and relationship catalog."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import time
from typing import Any

import control
import overrides
import telemetry

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = Path(os.environ.get("SERVICE_MAP_CONFIG", str(BASE_DIR / "config.json")))

CATEGORIES: dict[str, dict[str, str]] = {
    "ingress": {"label": "Network & Proxy", "color": "#06b6d4", "bg": "#083344"},
    "webapp": {"label": "Web Apps & Sites", "color": "#10b981", "bg": "#064e3b"},
    "engine": {"label": "Workers & Engines", "color": "#8b5cf6", "bg": "#2e1065"},
    "ai": {"label": "AI & Agents", "color": "#f59e0b", "bg": "#451a03"},
    "database": {"label": "Databases", "color": "#3b82f6", "bg": "#172554"},
    "infra": {"label": "Infra, Cron & Security", "color": "#f43f5e", "bg": "#4c0519"},
}

EDGE_TYPES: dict[str, dict[str, str]] = {
    "proxy": {"label": "Reverse Proxy / Ingress", "color": "#22d3ee"},
    "database": {"label": "Database", "color": "#60a5fa"},
    "api": {"label": "HTTP / API", "color": "#fbbf24"},
    "tunnel": {"label": "VPN / Tunnel", "color": "#34d399"},
    "cron": {"label": "Cron / Automation", "color": "#c084fc"},
    "monitor": {"label": "Monitoring / Backup", "color": "#fb7185"},
}


def _load_config() -> dict[str, Any]:
    if CONFIG_PATH.is_file():
        try:
            return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def _demo_nodes() -> list[dict[str, Any]]:
    return [
        {
            "id": "edge_cdn",
            "name": "CDN & Edge WAF",
            "subtitle": "TLS termination & routing",
            "category": "ingress",
            "kind": "external",
            "domains": ["example.com", "api.example.com"],
            "ports": ["443"],
            "description": "Public edge ingress.",
            "x": 60,
            "y": 140,
            "probe": {"type": "always_up"},
        },
        {
            "id": "caddy_proxy",
            "name": "Caddy Reverse Proxy",
            "subtitle": "HTTP/HTTPS router",
            "category": "ingress",
            "kind": "docker",
            "container": "caddy",
            "ports": ["80", "443"],
            "description": "Internal reverse proxy.",
            "x": 360,
            "y": 140,
            "probe": {"type": "docker", "container": "caddy"},
        },
        {
            "id": "web_app",
            "name": "Example Web App",
            "subtitle": "FastAPI / SSR",
            "category": "webapp",
            "kind": "docker",
            "container": "web_app",
            "domains": ["https://example.com"],
            "ports": ["127.0.0.1:8000"],
            "description": "Main application container.",
            "x": 700,
            "y": 80,
            "probe": {"type": "docker", "container": "web_app"},
        },
        {
            "id": "service_map",
            "name": "Service Map Dashboard",
            "subtitle": "Live topology & telemetry",
            "category": "infra",
            "kind": "systemd_user",
            "unit": "service-map.service",
            "ports": ["0.0.0.0:8092"],
            "description": "This dashboard.",
            "x": 700,
            "y": 240,
            "probe": {"type": "port", "port": 8092},
        },
        {
            "id": "postgres_db",
            "name": "PostgreSQL / SQLite",
            "subtitle": "Primary storage",
            "category": "database",
            "kind": "docker",
            "container": "postgres",
            "ports": ["127.0.0.1:5432"],
            "description": "Application database.",
            "x": 1040,
            "y": 140,
            "probe": {"type": "docker", "container": "postgres"},
        },
    ]


def _demo_edges() -> list[dict[str, str]]:
    return [
        {"from": "edge_cdn", "to": "caddy_proxy", "type": "proxy", "label": "HTTPS"},
        {"from": "caddy_proxy", "to": "web_app", "type": "proxy", "label": ":8000"},
        {"from": "caddy_proxy", "to": "service_map", "type": "proxy", "label": ":8092"},
        {"from": "web_app", "to": "postgres_db", "type": "database", "label": "SQL"},
    ]


def _run(cmd: list[str], timeout: float = 2.5) -> tuple[int, str]:
    try:
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=timeout,
            check=False,
        )
        return proc.returncode, proc.stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return 1, ""


def _collect_docker() -> dict[str, dict[str, Any]]:
    rc, out = _run(["docker", "ps", "-a", "--format", "{{.Names}}|{{.State}}|{{.Status}}|{{.Image}}|{{.Ports}}"])
    if rc != 0 or not out:
        return {}
    result: dict[str, dict[str, Any]] = {}
    for line in out.splitlines():
        parts = line.split("|", 4)
        if len(parts) < 4:
            continue
        name, state, status, image = parts[0], parts[1], parts[2], parts[3]
        ports = parts[4] if len(parts) > 4 else ""
        result[name] = {"state": state, "status": status, "image": image, "ports": ports}
    return result


def _collect_systemd_states(units: list[str], user: bool = False) -> dict[str, str]:
    if not units:
        return {}
    cmd = ["systemctl"] + (["--user"] if user else []) + ["is-active", *units]
    _, out = _run(cmd, timeout=2.0)
    lines = out.splitlines() if out else []
    return {u: (lines[i].strip() if i < len(lines) else "unknown") for i, u in enumerate(units)}


def _check_port(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.6):
            return True
    except OSError:
        return False


def _collect_host_stats() -> dict[str, Any]:
    uptime_s = 0
    try:
        uptime_s = int(float(Path("/proc/uptime").read_text().split()[0]))
    except Exception:
        pass
    load_avg = "—"
    try:
        load_avg = " ".join(Path("/proc/loadavg").read_text().split()[:3])
    except Exception:
        pass
    mem_pct = 0
    try:
        mem_info: dict[str, int] = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            k, v = line.split(":", 1)
            mem_info[k] = int(v.strip().split()[0])
        total = mem_info.get("MemTotal", 1)
        avail = mem_info.get("MemAvailable", total)
        mem_pct = int(((total - avail) / total) * 100)
    except Exception:
        pass
    return {
        "hostname": socket.gethostname(),
        "uptimeHours": round(uptime_s / 3600, 1),
        "loadAvg": load_avg,
        "memPct": mem_pct,
    }


def build_topology() -> dict[str, Any]:
    cfg = _load_config()
    raw_nodes = cfg.get("nodes") or _demo_nodes()
    raw_edges = cfg.get("edges") or _demo_edges()

    docker_map = _collect_docker()
    sys_units = [n["unit"] for n in raw_nodes if n.get("kind") == "systemd" and n.get("unit")]
    user_units = [n["unit"] for n in raw_nodes if n.get("kind") == "systemd_user" and n.get("unit")]
    sys_states = _collect_systemd_states(sys_units, user=False)
    user_states = _collect_systemd_states(user_units, user=True)
    probes, docker_stats = telemetry.CACHE.get_snapshot()

    nodes: list[dict[str, Any]] = []
    for n in raw_nodes:
        node = dict(n)
        probe = node.get("probe") or {}
        ptype = probe.get("type", "always_up")
        status = "unknown"
        detail = ""

        if ptype == "always_up":
            status = "online"
        elif ptype == "docker":
            cname = probe.get("container", node.get("container", ""))
            d = docker_map.get(cname)
            if d:
                status = "online" if d["state"] == "running" else "stopped"
                detail = d["status"]
            else:
                status = "stopped"
                detail = "container not found"
            if cname in docker_stats:
                node["stats"] = docker_stats[cname]
        elif ptype == "port":
            ok = _check_port(probe.get("host", "127.0.0.1"), int(probe.get("port", 80)))
            status = "online" if ok else "stopped"
        elif node.get("kind") == "systemd":
            st = sys_states.get(node.get("unit", ""), "unknown")
            status = "online" if st == "active" else "stopped"
            detail = st
        elif node.get("kind") == "systemd_user":
            st = user_states.get(node.get("unit", ""), "unknown")
            status = "online" if st == "active" else "stopped"
            detail = st

        if node["id"] in probes:
            node["httpProbe"] = probes[node["id"]]

        node["status"] = status
        node["statusDetail"] = detail
        node["canControl"] = control.can_control(node)
        nodes.append(node)

    ov_nodes = (overrides.load_overrides() or {}).get("nodes", {})
    filtered_nodes: list[dict[str, Any]] = []
    for n in nodes:
        patch = ov_nodes.get(n["id"], {})
        if patch.get("hidden"):
            continue
        for k in ("name", "subtitle", "description", "category"):
            if k in patch:
                n[k] = patch[k]
        filtered_nodes.append(n)
    nodes = filtered_nodes
    node_ids = {n["id"] for n in nodes}
    edges = [e for e in raw_edges if e.get("from") in node_ids and e.get("to") in node_ids]

    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "host": _collect_host_stats(),
        "categories": CATEGORIES,
        "edgeTypes": EDGE_TYPES,
        "nodes": nodes,
        "edges": edges,
    }
