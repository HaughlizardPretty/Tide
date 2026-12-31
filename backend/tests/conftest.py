from __future__ import annotations

import random
import sys
import time
import warnings
from pathlib import Path

import pytest

# Windows: under this project's sandbox runner, a directory created with
# ``Path.mkdir(mode=0o700)`` can become unreadable even to its creator.
# pytest creates its basetemp with mode=0o700; relax only that mode so the
# test harness can create and clean up temporary directories.
if sys.platform == "win32":
    _original_path_mkdir = Path.mkdir

    def _sandbox_safe_mkdir(self, mode=0o777, parents=False, exist_ok=False):
        if mode == 0o700:
            mode = 0o777
        return _original_path_mkdir(self, mode, parents, exist_ok)

    Path.mkdir = _sandbox_safe_mkdir  # type: ignore[method-assign]

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import libtorrent as lt  # noqa: E402

from tide_backend.engine import TorrentEngine  # noqa: E402

warnings.simplefilter("ignore", DeprecationWarning)

LOCAL_ONLY = {
    "listen_interfaces": "127.0.0.1:0",
    "enable_dht": False,
    "enable_lsd": False,
    "enable_upnp": False,
    "enable_natpmp": False,
}


def wait_until(predicate, timeout: float = 25.0, interval: float = 0.05, what: str = "condition"):
    deadline = time.monotonic() + timeout
    value = None
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(interval)
    raise AssertionError(f"Timed out after {timeout}s waiting for {what} (last value: {value!r})")


def hash_id(info_hashes) -> str:
    return str(info_hashes.v1) if info_hashes.has_v1() else str(info_hashes.v2)


class Seeder:
    """A real libtorrent seeder on loopback. No tracker and no DHT."""

    def __init__(self, root: Path, files: dict[str, int] | None = None, piece_length: int = 16_384):
        files = files or {"sample.bin": 384 * 1024}
        self.root = root
        self.content_dir = root / "seed-content"
        self.content_dir.mkdir(parents=True)
        rng = random.Random(20261231)
        self.contents: dict[str, bytes] = {}
        storage = lt.file_storage()
        # libtorrent's multi-file layout is rooted at the storage name. Prefix
        # every payload path with the shared folder (single-file torrents have
        # no folder), otherwise create_torrent misplaces nested entries.
        multi_file = len(files) > 1
        prefix = f"{self.content_dir.name}/" if multi_file else ""
        for rel, size in files.items():
            data = rng.randbytes(size)
            target = self.content_dir / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            payload_rel = f"{prefix}{rel}"
            self.contents[payload_rel] = data
            storage.add_file(payload_rel, size)
        creator = lt.create_torrent(storage, piece_length)
        lt.set_piece_hashes(creator, str(self.root if multi_file else self.content_dir))
        self.torrent_bytes = lt.bencode(creator.generate())
        self.torrent_path = root / "sample.torrent"
        self.torrent_path.write_bytes(self.torrent_bytes)
        self.ti = lt.torrent_info(str(self.torrent_path))
        self.id = hash_id(self.ti.info_hashes())
        self.name = str(self.ti.name())
        self.total_size = sum(files.values())
        self.save_root = self.root if multi_file else self.content_dir
        self.session = lt.session(
            {
                **LOCAL_ONLY,
                "alert_mask": int(
                    lt.alert.category_t.error_notification | lt.alert.category_t.status_notification
                ),
            },
            flags=lt.session_flags_t.add_default_plugins,
        )
        params = lt.add_torrent_params()
        params.ti = self.ti
        params.save_path = str(self.save_root)
        params.flags = int(lt.torrent_flags.default_flags) & ~int(lt.torrent_flags.paused)
        self.handle = self.session.add_torrent(params)
        wait_until(lambda: self.handle.status().is_seeding, timeout=15, what="seeder hash check")
        self.port = self.session.listen_port()

    def magnet(self) -> str:
        return lt.make_magnet_uri(self.ti)

    def payload_uploaded(self) -> int:
        status = self.handle.status()
        return int(getattr(status, "total_payload_upload", status.total_upload))

    def close(self) -> None:
        try:
            self.session.remove_torrent(self.handle)
            self.session.pause()
        except Exception:
            pass


@pytest.fixture
def seeder_factory(tmp_path):
    created: list[Seeder] = []

    def make(files: dict[str, int] | None = None, piece_length: int = 16_384) -> Seeder:
        seeder = Seeder(tmp_path / f"swarm-{len(created)}", files=files, piece_length=piece_length)
        created.append(seeder)
        return seeder

    yield make
    for seeder in created:
        seeder.close()


@pytest.fixture
def engine_factory(tmp_path):
    created: list[TorrentEngine] = []

    def make(name: str = "engine", *, local_only: bool = True, **kwargs) -> TorrentEngine:
        overrides = dict(LOCAL_ONLY) if local_only else {}
        overrides.update(kwargs.pop("session_overrides", {}))
        engine = TorrentEngine(
            data_dir=tmp_path / name / "data",
            default_download_dir=tmp_path / name / "downloads",
            session_overrides=overrides,
            **kwargs,
        )
        created.append(engine)
        return engine

    yield make
    for engine in reversed(created):
        try:
            engine.shutdown()
        except Exception:
            pass


def current_torrent(engine: TorrentEngine, task_id: str):
    engine.tick()
    for item in engine.snapshot()["torrents"]:
        if item["id"] == task_id:
            return item
    return None


def wait_for_torrent(engine: TorrentEngine, task_id: str, predicate, timeout: float = 30.0, what: str = "torrent state"):
    return wait_until(lambda: (lambda t: t if t and predicate(t) else None)(current_torrent(engine, task_id)), timeout=timeout, what=what)


def assert_download_matches(seeder: Seeder, engine: TorrentEngine, task_id: str) -> None:
    task = wait_for_torrent(engine, task_id, lambda t: t["completed"], what="download completion")
    assert task["progress"] == pytest.approx(1.0, abs=1e-3)
    # libtorrent may mark the last piece as done before its disk write is
    # flushed. Give the disk thread a brief window to settle, then verify bytes.
    deadline = time.monotonic() + 10.0
    while True:
        mismatch = None
        for rel, expected in seeder.contents.items():
            actual_path = Path(task["save_path"]) / rel
            actual = actual_path.read_bytes() if actual_path.exists() else None
            if actual != expected:
                if actual is None:
                    mismatch = f"{rel} is missing"
                elif len(actual) != len(expected):
                    mismatch = f"{rel} size {len(actual)} != {len(expected)}"
                else:
                    diff = next((i for i, (a, b) in enumerate(zip(actual, expected)) if a != b), None)
                    mismatch = f"{rel} differs at byte {diff}"
                break
        if mismatch is None:
            return
        if time.monotonic() >= deadline:
            raise AssertionError(f"content mismatch in {mismatch}")
        engine.tick()
        time.sleep(0.05)
