"""stdio entrypoint: python -m tide_backend --data-dir <dir> [--download-dir <dir>]"""

from __future__ import annotations

import argparse
import json
import logging
import os
import queue
import signal
import sys
import threading
import time
from pathlib import Path
from typing import Any

from . import __version__
from .engine import TorrentEngine
from .protocol import handle_request

log = logging.getLogger("tide_backend")


def _write(message: dict[str, Any]) -> bool:
    try:
        sys.stdout.write(json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n")
        sys.stdout.flush()
        return True
    except (BrokenPipeError, OSError):
        return False


def _event(name: str, data: Any) -> dict[str, Any]:
    return {"type": "event", "event": name, "data": data}


def _configure_stdio() -> None:
    for name in ("stdin", "stdout", "stderr"):
        stream = getattr(sys, name)
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="tide_backend")
    parser.add_argument("--data-dir", default=os.environ.get("TIDE_DATA_DIR"))
    parser.add_argument("--download-dir", default=os.environ.get("TIDE_DOWNLOAD_DIR"))
    parser.add_argument("--log-level", default=os.environ.get("TIDE_LOG_LEVEL", "INFO"))
    args = parser.parse_args(argv)
    _configure_stdio()
    logging.basicConfig(
        stream=sys.stderr,
        level=getattr(logging, str(args.log_level).upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    data_dir = Path(args.data_dir or (Path.home() / ".tide"))

    engine = TorrentEngine(data_dir, default_download_dir=args.download_dir)
    lines: "queue.Queue[str | None]" = queue.Queue()
    stop_event = threading.Event()

    def _reader() -> None:
        try:
            for line in sys.stdin:
                lines.put(line)
        except Exception:
            pass
        finally:
            lines.put(None)

    def _stop(_signum: int, _frame: Any) -> None:
        stop_event.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _stop)
        except Exception:
            pass
    threading.Thread(target=_reader, name="tide-stdin", daemon=True).start()

    log.info("Tide engine %s (libtorrent %s) data=%s", __version__, __import__("libtorrent").__version__, engine.data_dir)
    if not _write(_event("ready", {"version": __version__, "libtorrent": __import__("libtorrent").__version__})):
        engine.shutdown()
        return 0

    next_emit = 0.0
    running = True
    try:
        while running and not stop_event.is_set():
            now = time.monotonic()
            if now >= next_emit:
                engine.tick()
                if not _write(_event("state", engine.snapshot())):
                    break
                next_emit = time.monotonic() + 0.5
            timeout = max(0.0, min(0.1, next_emit - time.monotonic()))
            try:
                line = lines.get(timeout=timeout)
            except queue.Empty:
                continue
            if line is None:
                break
            request: Any = None
            try:
                request = json.loads(line)
            except (ValueError, TypeError):
                response: dict[str, Any] = {
                    "id": None,
                    "ok": False,
                    "error": {"code": "BAD_REQUEST", "message": "请求不是有效的 JSON"},
                }
            else:
                response = handle_request(engine, request)
            if not _write(response):
                break
            if isinstance(request, dict) and request.get("method") == "app.shutdown" and response.get("ok"):
                running = False
                break
            next_emit = 0.0  # push a fresh snapshot right after every request
    finally:
        try:
            engine.shutdown()
        except Exception:
            log.exception("error while shutting down")
        log.info("Tide engine exited")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

