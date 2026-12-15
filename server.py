#!/usr/bin/env python3
"""HTTP server for the Interactive Server Service Map dashboard."""

from __future__ import annotations

from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import auth
import control
import overrides
import telemetry
import topology

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8092"))
STATIC_DIR = Path(__file__).resolve().parent / "static"


class ServiceMapHandler(BaseHTTPRequestHandler):
    """Serve static assets, auth, telemetry, logs, cron, and control API."""

    server_version = "ServiceMap/2.0"

    def log_message(self, format: str, *args: object) -> None:
        pass

    def _is_authenticated(self) -> bool:
        return auth.verify_session_cookie(self.headers.get("Cookie"))

    def _client_ip(self) -> str:
        peer = self.client_address[0]
        if peer.startswith("172.") or peer == "127.0.0.1":
            xff = self.headers.get("X-Real-IP") or (self.headers.get("X-Forwarded-For") or "").split(",")[0]
            if xff.strip():
                return auth.normalize_ip(xff)
        return auth.normalize_ip(peer)

    def _check_csrf_origin(self) -> bool:
        origin = self.headers.get("Origin")
        host = self.headers.get("Host")
        if not origin or not host:
            return True
        return urlparse(origin).netloc == host

    def _send_security_headers(self) -> None:
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")

    def _read_json_body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return {}
        if length <= 0 or length > 65536:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    def _send_json(
        self,
        payload: dict,
        status: HTTPStatus = HTTPStatus.OK,
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._send_security_headers()
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, file_path: Path) -> None:
        if not file_path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Not Found")
            return
        data = file_path.read_bytes()
        ctype, _ = mimetypes.guess_type(str(file_path))
        if file_path.suffix == ".js":
            ctype = "application/javascript"
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{ctype or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store, max-age=0")
        self._send_security_headers()
        self.end_headers()
        self.wfile.write(data)

    def _norm_path(self) -> tuple[str, dict[str, list[str]]]:
        parsed = urlparse(self.path)
        path = parsed.path
        if path.startswith("/map"):
            path = path[4:] or "/"
        return path, parse_qs(parsed.query)

    def do_HEAD(self) -> None:
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()

    def do_POST(self) -> None:
        path, _ = self._norm_path()

        if path == "/api/login":
            ip = self._client_ip()
            if auth.is_rate_limited(ip):
                self._send_json(
                    {"ok": False, "error": "Too many login attempts. Try again later."},
                    status=HTTPStatus.TOO_MANY_REQUESTS,
                )
                return
            body = self._read_json_body()
            username = str(body.get("username", ""))
            pw = str(body.get("password", ""))
            if auth.verify_credentials(username, pw):
                auth.clear_auth_failures(ip)
                token = auth.create_session_token(username)
                is_https = self.headers.get("X-Forwarded-Proto", "").lower() == "https"
                secure_attr = "; Secure" if is_https else ""
                cookie = (
                    f"{auth.COOKIE_NAME}={token}; HttpOnly; SameSite=Lax{secure_attr}; "
                    f"Path=/; Max-Age={auth.SESSION_TTL_SECONDS}"
                )
                self._send_json({"ok": True}, extra_headers=[("Set-Cookie", cookie)])
            else:
                auth.record_auth_failure(ip, username)
                self._send_json({"ok": False, "error": "Invalid username or password"}, status=HTTPStatus.UNAUTHORIZED)
            return

        if not self._check_csrf_origin():
            self._send_json({"ok": False, "error": "CSRF origin mismatch"}, status=HTTPStatus.FORBIDDEN)
            return

        if path == "/api/logout":
            cookie = f"{auth.COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
            self._send_json({"ok": True}, extra_headers=[("Set-Cookie", cookie)])
            return

        if not self._is_authenticated():
            self._send_json({"error": "Authentication required"}, status=HTTPStatus.UNAUTHORIZED)
            return

        if path == "/api/control":
            body = self._read_json_body()
            node_id = str(body.get("id", ""))
            action = str(body.get("action", ""))
            topo = topology.build_topology()
            node = next((n for n in topo["nodes"] if n["id"] == node_id), None)
            if not node:
                self._send_json({"ok": False, "error": "Service not found"}, status=HTTPStatus.NOT_FOUND)
                return
            ok, message = control.control_service(node, action)
            status = HTTPStatus.OK if ok else HTTPStatus.BAD_REQUEST
            self._send_json({"ok": ok, "message": message}, status=status)
            return

        if path == "/api/node/override":
            body = self._read_json_body()
            node_id = str(body.get("id", "")).strip()
            if not node_id:
                self._send_json({"ok": False, "error": "Missing node id"}, status=HTTPStatus.BAD_REQUEST)
                return
            overrides.update_node_override(node_id, body)
            self._send_json({"ok": True})
            return

        if path == "/api/node/restore-hidden":
            overrides.reset_hidden_nodes()
            self._send_json({"ok": True})
            return

        self._send_json({"error": "Not Found"}, status=HTTPStatus.NOT_FOUND)

    def do_GET(self) -> None:
        path, qs = self._norm_path()

        if path == "/api/health":
            self._send_json({"ok": True})
            return

        if path.startswith("/api/"):
            if not self._is_authenticated():
                self._send_json({"error": "Authentication required"}, status=HTTPStatus.UNAUTHORIZED)
                return

            if path == "/api/topology":
                try:
                    self._send_json(topology.build_topology())
                except Exception as exc:
                    self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
                return

            if path == "/api/cron":
                self._send_json({"jobs": telemetry.collect_cron_jobs()})
                return

            if path == "/api/cron/log":
                log_path = (qs.get("path") or [""])[0]
                ok, content = control.read_log_file(log_path, lines=120)
                self._send_json({"ok": ok, "log": content}, status=HTTPStatus.OK if ok else HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/logs":
                node_id = (qs.get("id") or [""])[0]
                try:
                    lines = int((qs.get("lines") or ["80"])[0])
                except ValueError:
                    lines = 80
                topo = topology.build_topology()
                node = next((n for n in topo["nodes"] if n["id"] == node_id), None)
                if not node:
                    self._send_json({"ok": False, "error": "Service not found"}, status=HTTPStatus.NOT_FOUND)
                    return
                ok, content = control.get_logs(node, lines=lines)
                self._send_json({"ok": ok, "log": content})
                return

            self._send_json({"error": "Not Found"}, status=HTTPStatus.NOT_FOUND)
            return

        if path in ("", "/"):
            self._send_file(STATIC_DIR / "index.html")
            return

        safe_rel = path.lstrip("/")
        target = (STATIC_DIR / safe_rel).resolve()
        if STATIC_DIR.resolve() not in target.parents:
            self.send_error(HTTPStatus.FORBIDDEN, "Forbidden")
            return
        self._send_file(target)


def main() -> None:
    topology.build_topology()
    telemetry.CACHE.start()
    server = ThreadingHTTPServer((HOST, PORT), ServiceMapHandler)
    print(f"Service Map listening on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
