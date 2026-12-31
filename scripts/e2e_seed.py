"""Local BitTorrent swarm used by the development end-to-end check.

Starts a real loopback seeder and a tiny HTTP tracker, prints one JSON object,
and stays alive until stdin closes. No public tracker, DHT or internet needed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlparse

import libtorrent as lt


DEFAULT_FILES = {
    "sample.bin": 720_000,
    "extras/notes.txt": 12_000,
}


def make_tracker(state: dict):
    class TrackerHandler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802 - stdlib naming
            parsed = urlparse(self.path)
            if parsed.path != "/announce":
                self.send_response(404)
                self.end_headers()
                return
            seeder = state.get("seeder")
            peers = []
            if seeder is not None:
                peers.append({"ip": "127.0.0.1", "port": seeder["port"]})
            body = lt.bencode({"interval": 1, "complete": 1, "incomplete": 0, "peers": peers})
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    return TrackerHandler


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True, help="directory for seed content and .torrent")
    parser.add_argument("--upload-limit-kbps", type=int, default=72)
    parser.add_argument("--piece-length", type=int, default=16_384)
    args = parser.parse_args()

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    root = Path(args.root).resolve()
    content_dir = root / "seed-content"
    content_dir.mkdir(parents=True, exist_ok=True)

    state: dict = {}
    tracker = ThreadingHTTPServer(("127.0.0.1", 0), make_tracker(state))
    tracker_thread = threading.Thread(target=tracker.serve_forever, daemon=True)
    tracker_thread.start()
    tracker_url = f"http://127.0.0.1:{tracker.server_address[1]}/announce"

    rng = random.Random(20261231)
    contents: dict[str, bytes] = {}
    storage = lt.file_storage()
    for rel, size in DEFAULT_FILES.items():
        data = rng.randbytes(size)
        target = content_dir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        contents[f"seed-content/{rel}"] = data
        storage.add_file(f"seed-content/{rel}", size)

    creator = lt.create_torrent(storage, args.piece_length)
    creator.add_tracker(tracker_url)
    lt.set_piece_hashes(creator, str(root))
    torrent_bytes = lt.bencode(creator.generate())
    torrent_path = root / "sample.torrent"
    torrent_path.write_bytes(torrent_bytes)

    ti = lt.torrent_info(str(torrent_path))
    info_hashes = ti.info_hashes()
    info_id = str(info_hashes.v1) if info_hashes.has_v1() else str(info_hashes.v2)

    settings = {
        "listen_interfaces": "127.0.0.1:0",
        "enable_dht": False,
        "enable_lsd": False,
        "enable_upnp": False,
        "enable_natpmp": False,
        "upload_rate_limit": max(8, args.upload_limit_kbps) * 1024,
        # Local peers would otherwise bypass the seeder's upload limit, making
        # the whole 715 KB fixture finish before the UI test can observe
        # downloading or pause at an intermediate checkpoint.
        "ignore_limits_on_local_network": False,
        "alert_mask": int(
            lt.alert.category_t.error_notification | lt.alert.category_t.status_notification
        ),
    }
    session = lt.session(settings, flags=lt.session_flags_t.add_default_plugins)
    params = lt.add_torrent_params()
    params.ti = ti
    params.save_path = str(root)
    params.flags = int(lt.torrent_flags.default_flags) & ~int(lt.torrent_flags.paused)
    handle = session.add_torrent(params)

    deadline = time.monotonic() + 20
    while time.monotonic() < deadline and not handle.status().is_seeding:
        time.sleep(0.05)
    if not handle.status().is_seeding:
        raise SystemExit("seeder did not finish hash check")

    port = int(session.listen_port())
    state["seeder"] = {"port": port}
    magnet = lt.make_magnet_uri(ti)
    if "&tr=" not in magnet:
        magnet = f"{magnet}&tr={quote(tracker_url, safe='')}"

    info = {
        "id": info_id,
        "name": str(ti.name()),
        "total": sum(DEFAULT_FILES.values()),
        "torrent": str(torrent_path),
        "contentDir": str(content_dir),
        "saveRoot": str(root),
        "magnet": magnet,
        "port": port,
        "tracker": tracker_url,
        "files": [
            {"path": rel, "size": (root / rel).stat().st_size, "sha256": hashlib.sha256(data).hexdigest()}
            for rel, data in contents.items()
        ],
    }
    print(json.dumps(info, ensure_ascii=False), flush=True)

    try:
        for line in sys.stdin:
            if line.strip().lower() == "quit":
                break
    except KeyboardInterrupt:
        pass
    finally:
        try:
            session.remove_torrent(handle)
            session.pause()
        except Exception:
            pass
        tracker.shutdown()
        tracker.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
