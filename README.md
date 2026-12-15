# Service Map — Interactive Server Topology & Telemetry Dashboard

![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero%20(Stdlib%20Only)-22C55E)
![License](https://img.shields.io/badge/License-MIT-blue)
![Security](https://img.shields.io/badge/Auth-HMAC--SHA256%20%2B%20Rate%20Limit-orange)

A lightweight, **zero-dependency** interactive web dashboard for visualizing server infrastructure, Docker containers, systemd services, HTTP health probes, live logs, and cron schedules on an interactive node-graph canvas.

Built with **Python 3 standard library** (`http.server`, `subprocess`, `threading`, `socket`) on the backend and **Vanilla JS + SVG + CSS** on the frontend — no Node.js, no heavy agent daemons, and no database required.

---

## Architecture

```mermaid
flowchart LR
    Browser["Browser UI (Pan/Zoom Canvas + Inspector)"] -->|HTTPS / Cookie Auth| Proxy["Reverse Proxy (Caddy / Nginx)"]
    Proxy -->|HTTP :8092| Server["server.py (ThreadingHTTPServer)"]
    Server --> Auth["auth.py (HMAC-SHA256 + IP Rate Limit)"]
    Server --> Topo["topology.py (Docker + systemd + Port Probes)"]
    Server --> Tele["telemetry.py (Background HTTP Probes + Stats)"]
    Server --> Ctrl["control.py (Allowlisted Start/Stop/Logs)"]
```

---

## Key Features

- **Interactive Topology Canvas**:
  - Smooth pan, zoom, and drag-and-drop node positioning (persisted in `localStorage`).
  - Animated SVG Bezier edges for reverse proxy, database, API, tunnel, and cron relationships.
  - Instant search (`/` shortcut), category filters, and an inspector drawer with live metrics.
- **Live Telemetry & Probes**:
  - Background thread (`telemetry.py`) polls configured HTTP/HTTPS endpoints and `docker stats` (`CPU%`, `Memory`) every 20 seconds without blocking API requests.
  - Host health bar displaying hostname, uptime, load average, and memory usage.
- **Safe Service Controls & Log Tailing**:
  - Start, stop, or restart Docker containers, `systemd --user` units, or allowlisted system units directly from the UI.
  - Built-in security guardrails (`blocked_containers`, `allowed_system_units`, path-traversal protection on log files).
  - Live log viewer for Docker containers, `journalctl` units, and cron log files.
- **Cron Schedule Explorer**:
  - Dedicated tab parsing user crontabs into human-readable schedules with one-click log inspection.
- **Zero-Config Demo Mode**:
  - Runs out of the box with a built-in `example.com` demo topology if `config.json` is not present.

---

## Quick Start

### 1. Clone & Configure

```bash
git clone git@github.com:safehome85/service-map.git
cd service-map

cp .env.example .env
cp config.example.json config.json
```

Edit `.env` with strong credentials:

```ini
DASHBOARD_USER=admin
DASHBOARD_PASSWORD=your-strong-password
SESSION_SECRET=your-64-char-random-hex-secret
HOST=0.0.0.0
PORT=8092
```

### 2. Run Locally

```bash
python3 server.py
```

Open `http://127.0.0.1:8092/` in your browser.

---

## Configuration (`config.json`)

| Key | Type | Description |
|---|---|---|
| `blocked_containers` | `string[]` | Docker container names that cannot be stopped/restarted from the UI (e.g., `["caddy"]`). |
| `allowed_system_units` | `string[]` | System-level `systemd` units allowed for `start`/`stop`/`restart` via `sudo -n systemctl`. |
| `log_map` | `object` | Map of `node_id -> /path/to/logfile.log` for non-container/cron nodes (restricted to `$HOME`). |
| `http_probes` | `object` | Map of `node_id -> https://...` endpoints polled by the background telemetry thread. |
| `nodes` | `array` | List of topology node definitions (`id`, `name`, `category`, `kind`, `x`, `y`, `probe`, etc.). |
| `edges` | `array` | List of directed edges (`from`, `to`, `type`, `label`). |

---

## Production Deployment

### Systemd User Service

Create `~/.config/systemd/user/service-map.service`:

```ini
[Unit]
Description=Interactive Server Service Map Dashboard
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/service-map
ExecStart=/usr/bin/python3 /opt/service-map/server.py
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
```

Enable and start:

```bash
systemctl --user daemon-reload
systemctl --user enable --now service-map
```

### Caddy Reverse Proxy (Subpath `/map/`)

```caddyfile
monitor.example.com {
    redir /map /map/ 308
    handle_path /map/* {
        reverse_proxy 127.0.0.1:8092 {
            header_up X-Real-IP {remote_host}
        }
    }
}
```

---

## API Reference

All `/api/*` endpoints (except `/api/health` and `/api/login`) require a valid `sm_session` HMAC cookie.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Unauthenticated health check (`{"ok": true}`). |
| `POST` | `/api/login` | Authenticates user and sets `HttpOnly; SameSite=Lax` session cookie. |
| `POST` | `/api/logout` | Clears the session cookie. |
| `GET` | `/api/topology` | Returns full topology graph, host metrics, probe states, and container stats. |
| `GET` | `/api/cron` | Returns parsed crontab entries for the current user. |
| `GET` | `/api/cron/log?path=...` | Tails a cron log file (path-restricted to `$HOME`). |
| `GET` | `/api/logs?id=...&lines=80` | Tails Docker / journald / file logs for a node. |
| `POST` | `/api/control` | Executes `start`, `stop`, or `restart` on an allowlisted node. |
| `POST` | `/api/node/override` | Saves UI overrides (name, subtitle, description, hidden state). |
| `POST` | `/api/node/restore-hidden` | Restores all hidden nodes. |

---

## Security

- **HMAC-SHA256 Session Cookies**: Signed with `SESSION_SECRET` (or an ephemeral 256-bit secret if unset), `HttpOnly`, `SameSite=Lax`, and `Secure` behind HTTPS proxies.
- **Brute-Force Protection**: Per-IP sliding-window rate limiting (`5` failed attempts per `600s` window) with audit logging to `auth.log`.
- **CSRF Origin Validation**: Verifies `Origin` matches `Host` on all state-changing `POST` requests.
- **Security Headers**: Sends `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: same-origin`.

See [SECURITY.md](./SECURITY.md) for reporting vulnerabilities.

---

## License

Licensed under the [MIT License](./LICENSE).
