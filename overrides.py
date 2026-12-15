"""Persistent user overrides for node names, descriptions, visibility, and custom edges."""

from __future__ import annotations

import json
from pathlib import Path
import threading
from typing import Any

OVERRIDES_PATH = Path(__file__).resolve().parent / "overrides.json"
_lock = threading.Lock()


def load_overrides() -> dict[str, Any]:
    with _lock:
        if not OVERRIDES_PATH.is_file():
            return {"nodes": {}, "extra_edges": []}
        try:
            data = json.loads(OVERRIDES_PATH.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                return {"nodes": {}, "extra_edges": []}
            data.setdefault("nodes", {})
            data.setdefault("extra_edges", [])
            return data
        except Exception:
            return {"nodes": {}, "extra_edges": []}


def save_overrides(data: dict[str, Any]) -> None:
    with _lock:
        OVERRIDES_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def update_node_override(node_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    data = load_overrides()
    cur = data["nodes"].get(node_id, {})
    for key in ("name", "subtitle", "description", "category"):
        if key in patch and isinstance(patch[key], str):
            val = patch[key].strip()
            if val:
                cur[key] = val
            else:
                cur.pop(key, None)
    if "hidden" in patch:
        if patch["hidden"]:
            cur["hidden"] = True
        else:
            cur.pop("hidden", None)
    if cur:
        data["nodes"][node_id] = cur
    else:
        data["nodes"].pop(node_id, None)
    save_overrides(data)
    return data


def reset_hidden_nodes() -> dict[str, Any]:
    data = load_overrides()
    for node_id in list(data["nodes"].keys()):
        data["nodes"][node_id].pop("hidden", None)
        if not data["nodes"][node_id]:
            del data["nodes"][node_id]
    save_overrides(data)
    return data
