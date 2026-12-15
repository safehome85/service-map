# Service Map — Interactive Server Topology & Telemetry Dashboard

Zero-dependency Python 3 + Vanilla JS interactive dashboard for visualizing server architecture, Docker containers, systemd services, HTTP health probes, live logs, and cron schedules.

## Features
- Interactive node-graph canvas (pan, zoom, drag-and-drop node positions, animated edge flows)
- Live Docker container stats (`cpu`, `mem`), systemd service status, and HTTP probe latency
- Safe service controls (`start` / `stop` / `restart`) with container/unit allowlists & blocklists
- Built-in Cron schedule viewer & log tailing
- HMAC-signed cookie authentication with IP rate limiting

## Quick Start
1. Copy `.env.example` to `.env` and set `DASHBOARD_USER`, `DASHBOARD_PASSWORD`, and `SESSION_SECRET`.
2. Copy `config.example.json` to `config.json` and define your nodes, edges, and HTTP probes (runs with a built-in demo topology if omitted).
3. Run:
   ```bash
   python3 server.py
   ```
4. Open `http://127.0.0.1:8092/`.
