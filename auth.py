"""Cookie-based HMAC authentication helper for Service Map."""

from __future__ import annotations

import hashlib
import hmac
from http.cookies import SimpleCookie
import ipaddress
import os
from pathlib import Path
import secrets
import threading
import time

ENV_PATH = Path(__file__).resolve().parent / ".env"
AUTH_LOG_PATH = Path(__file__).resolve().parent / "auth.log"
COOKIE_NAME = "sm_session"
SESSION_TTL_SECONDS = 7 * 24 * 3600
RATE_WINDOW_SEC = 600
RATE_MAX_FAILS = 5

_EPHEMERAL_SECRET = secrets.token_hex(32)
_rate_lock = threading.Lock()
_failed_attempts: dict[str, list[float]] = {}


def load_env() -> dict[str, str]:
    data: dict[str, str] = {}
    if ENV_PATH.is_file():
        for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            data[k.strip()] = v.strip()
    return data


def verify_credentials(username: str, candidate: str) -> bool:
    env = load_env()
    expected_user = env.get("DASHBOARD_USER") or os.environ.get("DASHBOARD_USER", "admin")
    expected_pass = env.get("DASHBOARD_PASSWORD") or os.environ.get("DASHBOARD_PASSWORD", "")
    if not expected_user or not expected_pass:
        return False
    user_ok = hmac.compare_digest(username.strip().encode("utf-8"), expected_user.encode("utf-8"))
    pass_ok = hmac.compare_digest(candidate.encode("utf-8"), expected_pass.encode("utf-8"))
    return user_ok and pass_ok


def _secret() -> bytes:
    env = load_env()
    sec = env.get("SESSION_SECRET") or os.environ.get("SESSION_SECRET") or _EPHEMERAL_SECRET
    return sec.encode("utf-8")


def create_session_token(username: str = "admin") -> str:
    exp = int(time.time()) + SESSION_TTL_SECONDS
    safe_user = username.strip().replace(":", "_") or "admin"
    payload = f"{safe_user}:{exp}"
    sig = hmac.new(_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}:{sig}"


def verify_session_cookie(cookie_header: str | None) -> bool:
    if not cookie_header:
        return False
    jar = SimpleCookie()
    try:
        jar.load(cookie_header)
    except Exception:
        return False
    morsel = jar.get(COOKIE_NAME)
    if not morsel:
        return False
    parts = morsel.value.split(":")
    if len(parts) != 3:
        return False
    user, exp_str, sig = parts
    try:
        exp = int(exp_str)
    except ValueError:
        return False
    if exp < int(time.time()):
        return False
    payload = f"{user}:{exp}"
    expected_sig = hmac.new(_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig, expected_sig)


def normalize_ip(raw_ip: str) -> str:
    try:
        return str(ipaddress.ip_address(raw_ip.strip()))
    except ValueError:
        return "0.0.0.0"


def is_rate_limited(ip: str) -> bool:
    now = time.time()
    cutoff = now - RATE_WINDOW_SEC
    with _rate_lock:
        recent = [t for t in _failed_attempts.get(ip, []) if t >= cutoff]
        _failed_attempts[ip] = recent
        return len(recent) >= RATE_MAX_FAILS


def record_auth_failure(ip: str, username: str = "") -> None:
    now = time.time()
    cutoff = now - RATE_WINDOW_SEC
    with _rate_lock:
        recent = [t for t in _failed_attempts.get(ip, []) if t >= cutoff]
        recent.append(now)
        _failed_attempts[ip] = recent
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    safe_u = "".join(c for c in username[:32] if c.isalnum() or c in "-_.") or "-"
    try:
        with AUTH_LOG_PATH.open("a", encoding="utf-8") as f:
            f.write(f"{ts} user={safe_u} AUTH_FAIL ip={ip}\n")
    except OSError:
        pass


def clear_auth_failures(ip: str) -> None:
    with _rate_lock:
        _failed_attempts.pop(ip, None)
