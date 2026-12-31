"""Line-oriented JSON protocol shared with the Electron main process."""

from __future__ import annotations

import logging
from typing import Any

from . import __version__
from .engine import EngineError, TorrentEngine

log = logging.getLogger("tide_backend.protocol")


def _dispatch(engine: TorrentEngine, method: str, params: dict[str, Any]) -> Any:
    if method == "ping":
        return {"pong": True, "version": __version__}
    if method == "state.get":
        return engine.snapshot()
    if method == "torrent.add":
        return engine.add(
            uri=params.get("uri"),
            torrent_path=params.get("torrent_path"),
            save_path=params.get("save_path"),
        )
    if method == "torrent.pause":
        return engine.pause(params.get("id"))
    if method == "torrent.pause_all":
        return engine.pause_all()
    if method == "torrent.resume":
        return engine.resume(params.get("id"))
    if method == "torrent.recheck":
        return engine.recheck(params.get("id"))
    if method == "torrent.files":
        return engine.files(params.get("id"))
    if method == "torrent.remove":
        delete_files = params.get("delete_files", False)
        if not isinstance(delete_files, bool):
            raise EngineError("BAD_REQUEST", "delete_files 必须是布尔值")
        return engine.remove(params.get("id"), delete_files=delete_files)
    if method == "settings.update":
        patch = params.get("patch")
        if not isinstance(patch, dict):
            raise EngineError("INVALID_SETTING", "设置参数格式不正确")
        return engine.update_settings(patch)
    if method == "app.shutdown":
        engine.shutdown()
        return {"bye": True}
    raise EngineError("UNKNOWN_METHOD", f"未知的方法：{method}")


def _error(request_id: Any, code: str, message: str) -> dict[str, Any]:
    return {"id": request_id, "ok": False, "error": {"code": code, "message": message}}


def handle_request(engine: TorrentEngine, request: Any) -> dict[str, Any]:
    if not isinstance(request, dict):
        return _error(None, "BAD_REQUEST", "请求必须是 JSON 对象")
    request_id = request.get("id")
    method = request.get("method")
    raw_params = request.get("params")
    params = {} if raw_params is None else raw_params
    if not isinstance(method, str) or not method:
        return _error(request_id, "BAD_REQUEST", "缺少 method 字段")
    if not isinstance(params, dict):
        return _error(request_id, "BAD_REQUEST", "params 必须是 JSON 对象")
    try:
        result = _dispatch(engine, method, params)
        return {"id": request_id, "ok": True, "result": result}
    except EngineError as exc:
        return _error(request_id, exc.code, exc.message)
    except Exception as exc:  # no traceback may ever reach stdout
        log.exception("unhandled error in %s", method)
        return _error(request_id, "INTERNAL", f"内部错误：{exc}")
