"""TorrentEngine: a thin, stateful wrapper around one libtorrent session.

One engine process owns one session. All mutating methods are intended to be called
from a single thread (the protocol loop); libtorrent's own network threads run inside
the native session.
"""

from __future__ import annotations

import logging
import os
import re
import socket
import time
import warnings
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import libtorrent as lt

from . import __version__
from .store import atomic_write_bytes, atomic_write_json, read_json

log = logging.getLogger("tide_backend.engine")

DEFAULT_DHT_BOOTSTRAP = ",".join(
    [
        "router.bittorrent.com:6881",
        "router.utorrent.com:6881",
        "dht.transmissionbt.com:6881",
        "router.bitcomet.com:6881",
        "dht.libtorrent.org:25401",
    ]
)
HASH_RE = re.compile(r"^[0-9a-f]{40}$|^[0-9a-f]{64}$")
SETTING_KEYS = ("download_dir", "download_limit_kb", "upload_limit_kb")
_STATE_NAMES = {
    0: "checking",  # queued_for_checking
    1: "checking",  # checking_files
    2: "fetching",  # downloading_metadata
    3: "downloading",
    4: "finished",
    5: "seeding",
    6: "allocating",
    7: "checking",  # checking_resume_data
}


class EngineError(Exception):
    """An expected, user-presentable failure."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class _Task:
    meta: dict[str, Any]
    handle: Any


def _hash_id(hashes: Any) -> str:
    """v1 info-hash when present (also for hybrid torrents), else the v2 info-hash."""
    if hashes.has_v1():
        return str(hashes.v1)
    if hashes.has_v2():
        return str(hashes.v2)
    raise ValueError("torrent has no usable info hash")


def _torrent_info(handle: Any) -> Any:
    getter = getattr(handle, "torrent_file", None) or getattr(handle, "get_torrent_info")
    return getter()


def _magnet_display_name(uri: str) -> str | None:
    try:
        values = parse_qs(urlsplit(uri).query).get("dn")
        if values and values[0].strip():
            return values[0].strip()[:300]
    except Exception:
        pass
    return None


def _start_flags(paused: bool) -> int:
    """Default flags, with auto-management disabled while the task is paused.

    libtorrent's default flags combine ``paused`` and ``auto_managed``. Adding
    a restored torrent with both lets the auto-manager clear ``paused`` on
    its first update, silently starting a task the user had paused. Paused
    tasks stay outside the auto-managed queue; resume() puts them back in it.
    """
    flags = int(lt.torrent_flags.default_flags)
    if paused:
        flags |= int(lt.torrent_flags.paused)
        flags &= ~int(lt.torrent_flags.auto_managed)
    else:
        flags &= ~int(lt.torrent_flags.paused)
        flags |= int(lt.torrent_flags.auto_managed)
    return flags


def _pick_listen_port() -> int:
    preferred = int(os.environ.get("TIDE_LISTEN_PORT", "6881"))
    for candidate in (preferred, 0):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
                probe.bind(("0.0.0.0", candidate))
                return int(probe.getsockname()[1])
        except OSError:
            continue
    return 0


class TorrentEngine:
    def __init__(
        self,
        data_dir: str | Path,
        default_download_dir: str | Path | None = None,
        *,
        session_overrides: dict[str, Any] | None = None,
    ):
        self.data_dir = Path(data_dir).expanduser().resolve()
        self.resume_dir = self.data_dir / "resume"
        self.torrent_cache_dir = self.data_dir / "torrents"
        for directory in (self.data_dir, self.resume_dir, self.torrent_cache_dir):
            directory.mkdir(parents=True, exist_ok=True)
        self.settings_path = self.data_dir / "settings.json"
        self.tasks_path = self.data_dir / "tasks.json"
        self._started_at = time.time()
        self._closed = False
        self._tasks: dict[str, _Task] = {}
        self._pending_saves: set[str] = set()
        self._last_save_request: dict[str, float] = {}
        self._last_save_check: dict[str, float] = {}

        fallback_dir = Path(
            default_download_dir.expanduser()
            if isinstance(default_download_dir, Path)
            else str(default_download_dir or (Path.home() / "Downloads" / "Tide"))
        ).expanduser()
        self._settings = self._load_settings(fallback_dir)
        self._ensure_dir(Path(self._settings["download_dir"]), fallback=True)

        self._session = self._make_session(session_overrides or {})
        self._restore_tasks()

    # ------------------------------------------------------------------ settings
    def _ensure_dir(self, path: Path, *, fallback: bool = False) -> str:
        if path.exists() and not path.is_dir():
            raise EngineError("INVALID_SETTING", f"这个路径不是文件夹：{path}")
        try:
            path.mkdir(parents=True, exist_ok=True)
            return str(path.resolve())
        except OSError as exc:
            if fallback:
                alternative = self.data_dir / "downloads"
                try:
                    alternative.mkdir(parents=True, exist_ok=True)
                    log.warning("download dir %s unusable (%s); falling back to %s", path, exc, alternative)
                    self._settings["download_dir"] = str(alternative.resolve())
                    return str(alternative.resolve())
                except OSError:
                    pass
            raise EngineError("INVALID_SETTING", f"无法创建下载目录：{path}") from exc

    def _load_settings(self, fallback_dir: Path) -> dict[str, Any]:
        raw = read_json(self.settings_path, {})
        if not isinstance(raw, dict):
            raw = {}
        settings: dict[str, Any] = {
            "download_dir": str(fallback_dir),
            "download_limit_kb": 0,
            "upload_limit_kb": 0,
        }
        candidate = raw.get("download_dir")
        if isinstance(candidate, str) and candidate.strip():
            settings["download_dir"] = candidate.strip()
        for key in ("download_limit_kb", "upload_limit_kb"):
            value = raw.get(key)
            if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
                settings[key] = value
        try:
            settings["download_dir"] = str(Path(settings["download_dir"]).expanduser().resolve())
        except OSError:
            settings["download_dir"] = str(fallback_dir)
        return settings

    def _rate_settings(self) -> dict[str, int]:
        down = int(self._settings["download_limit_kb"]) * 1024
        up = int(self._settings["upload_limit_kb"]) * 1024
        return {
            "download_rate_limit": down,
            "upload_rate_limit": up,
            "local_download_rate_limit": down,
            "local_upload_rate_limit": up,
        }

    def _public_settings(self) -> dict[str, Any]:
        return {key: self._settings[key] for key in SETTING_KEYS}

    def update_settings(self, patch: Any) -> dict[str, Any]:
        if not isinstance(patch, dict) or not patch:
            raise EngineError("INVALID_SETTING", "没有需要保存的设置")
        unknown = set(patch) - set(SETTING_KEYS)
        if unknown:
            raise EngineError("INVALID_SETTING", f"未知的设置项：{', '.join(sorted(map(str, unknown)))}")
        new = dict(self._settings)
        if "download_dir" in patch:
            value = patch["download_dir"]
            if not isinstance(value, str) or not value.strip():
                raise EngineError("INVALID_SETTING", "下载目录不能为空")
            new["download_dir"] = self._ensure_dir(Path(value.strip()))
        for key in ("download_limit_kb", "upload_limit_kb"):
            if key in patch:
                value = patch[key]
                if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                    raise EngineError("INVALID_SETTING", "速度限制必须是不小于 0 的整数（KB/s，0 表示不限速）")
                if value > 1024 * 1024:
                    raise EngineError("INVALID_SETTING", "速度限制数值过大")
                new[key] = value
        self._settings = new
        try:
            atomic_write_json(self.settings_path, self._public_settings())
        except OSError as exc:
            log.exception("failed to write settings")
            raise EngineError("STORAGE", "无法保存设置文件，请检查磁盘空间或权限") from exc
        self._session.apply_settings(self._rate_settings())
        return self.snapshot()

    # ------------------------------------------------------------------ session
    def _make_session(self, overrides: dict[str, Any]) -> Any:
        category = lt.alert.category_t
        alert_mask = int(category.error_notification | category.status_notification | category.storage_notification)
        base: dict[str, Any] = {
            "listen_interfaces": f"0.0.0.0:{_pick_listen_port()}",
            "enable_dht": True,
            "enable_lsd": True,
            "enable_upnp": True,
            "enable_natpmp": True,
            "alert_mask": alert_mask,
            "user_agent": f"Tide/{__version__} libtorrent/{lt.__version__}",
            "dht_bootstrap_nodes": DEFAULT_DHT_BOOTSTRAP,
            "active_downloads": 5,
            "active_seeds": 5,
            "active_limit": 25,
            **self._rate_settings(),
        }
        base.update(overrides)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", DeprecationWarning)
            return lt.session(base, flags=lt.session_flags_t.add_default_plugins)

    def session_settings(self) -> dict[str, Any]:
        """Snapshot of libtorrent session settings (used by tests/diagnostics)."""
        return dict(self._session.get_settings())

    # ------------------------------------------------------------------ task helpers
    def _persist_tasks(self) -> None:
        try:
            atomic_write_json(self.tasks_path, [task.meta for task in self._tasks.values()])
        except OSError:
            log.exception("failed to persist tasks")

    def _lookup(self, task_id: Any) -> _Task:
        if not isinstance(task_id, str) or task_id not in self._tasks:
            raise EngineError("NOT_FOUND", "任务不存在，可能已被移除")
        return self._tasks[task_id]

    def _id_from_handle(self, handle: Any) -> str | None:
        try:
            return _hash_id(handle.info_hashes())
        except Exception:
            return None

    def _sync_metadata(self, task_id: str, task: _Task) -> bool:
        if task.meta.get("metadata_seen"):
            return False
        try:
            if not task.handle.has_metadata():
                return False
            info = _torrent_info(task.handle)
            name = str(info.name()).strip() or task.meta.get("name") or "未命名任务"
        except Exception:
            return False
        task.meta["name"] = name
        task.meta["metadata_seen"] = True
        return True

    # ------------------------------------------------------------------ add / restore
    def add(self, *, uri: Any = None, torrent_path: Any = None, save_path: Any = None) -> dict[str, str]:
        if self._closed:
            raise EngineError("CLOSED", "引擎正在关闭")
        if (uri is None) == (torrent_path is None):
            raise EngineError("INVALID_INPUT", "请提供磁力链接或 .torrent 文件（二选一）")
        if save_path is not None and (not isinstance(save_path, str) or not save_path.strip()):
            if save_path is not None:
                raise EngineError("INVALID_INPUT", "保存目录必须是有效的文件夹路径")
        if isinstance(save_path, str) and save_path.strip():
            dest = self._ensure_dir(Path(save_path.strip()))
        else:
            dest = self._ensure_dir(Path(self._settings["download_dir"]), fallback=True)

        cached_bytes: bytes | None = None
        if uri is not None:
            if not isinstance(uri, str):
                raise EngineError("INVALID_INPUT", "磁力链接必须是文本")
            uri = uri.strip()
            if not uri.lower().startswith("magnet:"):
                raise EngineError("INVALID_INPUT", "目前只支持 magnet: 磁力链接和 .torrent 文件")
            try:
                params = lt.parse_magnet_uri(uri)
                task_id = _hash_id(params.info_hashes)
            except Exception as exc:
                raise EngineError("INVALID_MAGNET", "磁力链接格式不正确，请检查后重试") from exc
            if task_id in self._tasks:
                raise EngineError("DUPLICATE", "这个任务已经在下载列表里了")
            name = _magnet_display_name(uri) or "磁力任务"
            meta: dict[str, Any] = {
                "id": task_id,
                "name": name,
                "source_type": "magnet",
                "source": uri,
                "save_path": dest,
                "added_at": int(time.time()),
                "paused": False,
                "metadata_seen": False,
            }
        else:
            if not isinstance(torrent_path, str) or not torrent_path.strip():
                raise EngineError("TORRENT_NOT_FOUND", "请选择一个 .torrent 种子文件")
            source = Path(torrent_path.strip()).expanduser()
            if not source.is_file():
                raise EngineError("TORRENT_NOT_FOUND", "找不到这个种子文件，请确认路径是否正确")
            try:
                cached_bytes = source.read_bytes()
                info = lt.torrent_info(str(source))
                task_id = _hash_id(info.info_hashes())
                name = str(info.name()).strip() or "未命名任务"
            except Exception as exc:
                raise EngineError("INVALID_TORRENT", "无法解析这个种子文件，它可能已损坏或格式不受支持") from exc
            if task_id in self._tasks:
                raise EngineError("DUPLICATE", "这个任务已经在下载列表里了")
            meta = {
                "id": task_id,
                "name": name,
                "source_type": "torrent",
                "source": f"torrents/{task_id}.torrent",
                "save_path": dest,
                "added_at": int(time.time()),
                "paused": False,
                "metadata_seen": True,
            }
            params = lt.add_torrent_params()
            params.ti = info

        params.save_path = dest
        params.flags = _start_flags(paused=False)
        try:
            handle = self._session.add_torrent(params)
        except Exception as exc:
            raise EngineError("ADD_FAILED", f"添加任务失败：{exc}") from exc
        if cached_bytes is not None:
            atomic_write_bytes(self.torrent_cache_dir / f"{task_id}.torrent", cached_bytes)
        self._tasks[task_id] = _Task(meta=meta, handle=handle)
        self._persist_tasks()
        log.info("added %s (%s) -> %s", task_id, name, dest)
        return {"id": task_id, "name": name}

    def _params_from_meta(self, meta: dict[str, Any]) -> Any:
        source_type = meta.get("source_type")
        if source_type == "magnet":
            source = meta.get("source")
            if not isinstance(source, str):
                return None
            return lt.parse_magnet_uri(source)
        if source_type == "torrent":
            task_id = meta["id"]
            candidates = [self.torrent_cache_dir / f"{task_id}.torrent"]
            source = meta.get("source")
            if isinstance(source, str):
                candidates.insert(0, self.data_dir / source)
            for candidate in candidates:
                try:
                    if candidate.is_file():
                        params = lt.add_torrent_params()
                        params.ti = lt.torrent_info(str(candidate))
                        return params
                except Exception:
                    continue
        return None

    def _restore_tasks(self) -> None:
        raw = read_json(self.tasks_path, [])
        if not isinstance(raw, list):
            return
        changed = False
        for entry in raw:
            if not isinstance(entry, dict):
                continue
            task_id = entry.get("id")
            if not isinstance(task_id, str) or not HASH_RE.fullmatch(task_id) or task_id in self._tasks:
                continue
            meta = dict(entry)
            meta.setdefault("name", "未命名任务")
            meta.setdefault("added_at", int(time.time()))
            meta["paused"] = bool(meta.get("paused", False))
            save_dir = meta.get("save_path") or self._settings["download_dir"]
            try:
                meta["save_path"] = self._ensure_dir(Path(str(save_dir)))
            except EngineError:
                meta["save_path"] = self._ensure_dir(Path(self._settings["download_dir"]), fallback=True)

            params = None
            resume_file = self.resume_dir / f"{task_id}.resume"
            if resume_file.exists():
                try:
                    params = lt.read_resume_data(resume_file.read_bytes())
                except Exception as exc:
                    log.warning("resume data for %s is unreadable (%s); rebuilding", task_id, exc)
                    params = None
            if params is None:
                try:
                    params = self._params_from_meta(meta)
                except Exception as exc:
                    log.warning("cannot rebuild %s from source: %s", task_id, exc)
                    params = None
                if params is None:
                    log.warning("skipping task %s: neither resume data nor source is usable", task_id)
                    continue
                meta["metadata_seen"] = False
            if not params.save_path:
                params.save_path = meta["save_path"]
            params.save_path = meta["save_path"]
            params.flags = _start_flags(paused=bool(meta.get("paused")))
            try:
                handle = self._session.add_torrent(params)
            except Exception as exc:
                log.warning("failed to restore %s: %s", task_id, exc)
                continue
            task = _Task(meta=meta, handle=handle)
            self._tasks[task_id] = task
            if self._sync_metadata(task_id, task):
                changed = True
            log.info("restored %s (%s) paused=%s", task_id, meta.get("name"), meta["paused"])
        if changed:
            self._persist_tasks()

    # ------------------------------------------------------------------ control
    def pause(self, task_id: Any) -> dict[str, Any]:
        task = self._lookup(task_id)
        task.handle.unset_flags(int(lt.torrent_flags.auto_managed))
        task.handle.pause()
        task.meta["paused"] = True
        self._persist_tasks()
        self._request_resume_save(task_id, force=True)
        return {"id": task_id, "paused": True}

    def pause_all(self) -> dict[str, Any]:
        """Pause every task (downloading, seeding, already paused) and persist it.

        Used when the user closes Tide: every task must come back paused next
        time, rather than relying on libtorrent's auto-manager to start them.
        """
        for task_id in list(self._tasks):
            self.pause(task_id)
        return {"paused": len(self._tasks)}

    def resume(self, task_id: Any) -> dict[str, Any]:
        task = self._lookup(task_id)
        task.handle.set_flags(int(lt.torrent_flags.auto_managed))
        task.handle.resume()
        task.meta["paused"] = False
        self._persist_tasks()
        self._request_resume_save(task_id, force=True)
        return {"id": task_id, "paused": False}

    def recheck(self, task_id: Any) -> dict[str, str]:
        task = self._lookup(task_id)
        task.handle.force_recheck()
        return {"id": task_id}

    def connect_peer(self, task_id: Any, host: str, port: int) -> dict[str, str]:
        """Direct peer injection helper (tests/local debugging; not exposed over IPC)."""
        task = self._lookup(task_id)
        task.handle.connect_peer((host, int(port)))
        return {"id": task_id}

    def remove(self, task_id: Any, *, delete_files: bool = False) -> dict[str, str]:
        task = self._lookup(task_id)
        task_id = str(task_id)
        self._pending_saves.discard(task_id)
        self._last_save_request.pop(task_id, None)
        self._last_save_check.pop(task_id, None)
        try:
            self._session.remove_torrent(task.handle, lt.session.delete_files if delete_files else 0)
        except Exception as exc:
            log.exception("remove failed")
            raise EngineError("REMOVE_FAILED", f"移除任务失败：{exc}") from exc
        del self._tasks[task_id]
        for path in (
            self.resume_dir / f"{task_id}.resume",
            self.torrent_cache_dir / f"{task_id}.torrent",
        ):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                log.warning("could not delete %s", path)
        self._persist_tasks()
        log.info("removed %s (delete_files=%s)", task_id, delete_files)
        return {"removed": task_id}

    # ------------------------------------------------------------------ serialization
    def _serialize(self, task_id: str, task: _Task) -> dict[str, Any]:
        status = task.handle.status()
        has_metadata = bool(task.handle.has_metadata())
        error_code = 0
        try:
            error_code = int(status.errc.value())
        except Exception:
            pass
        error_message = ""
        if error_code:
            try:
                error_message = str(status.errc.message())
            except Exception:
                pass
        if not error_message:
            error_message = str(getattr(status, "error", "") or "")
        if error_code or error_message:
            state = "error"
        elif bool(status.paused):
            state = "paused"
        else:
            state = _STATE_NAMES.get(int(status.state), "queued")

        total_wanted = int(getattr(status, "total_wanted", 0) or 0)
        done_wanted = int(getattr(status, "total_wanted_done", 0) or 0)
        total = total_wanted if total_wanted > 0 else int(getattr(status, "total", 0) or 0)
        done = done_wanted if total_wanted > 0 else int(getattr(status, "total_done", 0) or 0)
        if not has_metadata:
            total = 0
            done = 0
        try:
            progress = float(status.progress)
        except Exception:
            progress = 0.0
        if not (progress == progress) or progress < 0:
            progress = 0.0
        progress = min(1.0, progress)
        if not has_metadata:
            progress = 0.0

        downloaded = int(getattr(status, "all_time_download", 0) or 0)
        uploaded = int(getattr(status, "all_time_upload", 0) or 0)
        download_rate = int(status.download_rate or 0)
        upload_rate = int(status.upload_rate or 0)
        # libtorrent's rate estimates decay over a rolling window. Without this
        # filter a just-paused task keeps showing its old speed for seconds,
        # which reads as if the pause did not actually stop the transfer.
        if state not in ("downloading", "fetching"):
            download_rate = 0
        if state not in ("downloading", "fetching", "seeding"):
            upload_rate = 0
        # libtorrent can report progress == 1.0 while the last pieces are still
        # queued for disk write. Only the seeding/finished states mean the
        # torrent has actually been fully written and is ready to use.
        completed = state in ("seeding", "finished")
        eta: float | None = None
        if state == "downloading" and download_rate > 0 and total > done:
            eta = round((total - done) / download_rate, 1)

        name = task.meta.get("name") or "未命名任务"
        if has_metadata:
            try:
                live_name = str(_torrent_info(task.handle).name()).strip()
                if live_name:
                    name = live_name
            except Exception:
                pass
        return {
            "id": task_id,
            "name": name,
            "state": state,
            "progress": progress,
            "total": total,
            "done": done,
            "download_rate": download_rate,
            "upload_rate": upload_rate,
            "downloaded": downloaded,
            "uploaded": uploaded,
            "eta": eta,
            "ratio": round(uploaded / downloaded, 3) if downloaded > 0 else 0.0,
            "num_peers": int(status.num_peers),
            "num_seeds": int(status.num_seeds),
            "swarm_seeds": int(getattr(status, "num_complete", 0) or 0),
            "swarm_peers": int(getattr(status, "num_incomplete", 0) or 0),
            "paused": state == "paused",
            "completed": completed,
            "has_metadata": has_metadata,
            "save_path": task.meta.get("save_path") or task.handle.save_path(),
            "added_at": int(task.meta.get("added_at") or 0),
            "error": error_message or None,
        }

    def snapshot(self) -> dict[str, Any]:
        torrents = [self._serialize(task_id, task) for task_id, task in self._tasks.items()]
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", DeprecationWarning)
            stats = self._session.status()
        active = sum(1 for t in torrents if t["state"] in ("downloading", "fetching", "checking", "allocating"))
        seeding = sum(1 for t in torrents if t["state"] == "seeding")
        # The session counters use the same decaying estimator and are not
        # reset when libtorrent pauses/stops a torrent. Suppress the leftover
        # tail for transfer directions that no task can currently be using.
        transfer_down = any(t["state"] in ("downloading", "fetching") for t in torrents)
        transfer_up = any(t["state"] in ("downloading", "fetching", "seeding") for t in torrents)
        download_rate = int(stats.download_rate) if transfer_down else 0
        upload_rate = int(stats.upload_rate) if transfer_up else 0
        payload_download_rate = int(getattr(stats, "payload_download_rate", 0) or 0) if transfer_down else 0
        payload_upload_rate = int(getattr(stats, "payload_upload_rate", 0) or 0) if transfer_up else 0
        return {
            "torrents": torrents,
            "stats": {
                "download_rate": download_rate,
                "upload_rate": upload_rate,
                "payload_download_rate": payload_download_rate,
                "payload_upload_rate": payload_upload_rate,
                "dht_nodes": int(getattr(stats, "dht_nodes", 0) or 0),
                "num_peers": int(stats.num_peers),
                "num_torrents": len(torrents),
                "active_torrents": active,
                "seeding_torrents": seeding,
                "downloaded_total": int(getattr(stats, "total_payload_download", 0) or 0),
                "uploaded_total": int(getattr(stats, "total_payload_upload", 0) or 0),
                "listen_port": int(self._session.listen_port()),
                "uptime": int(time.time() - self._started_at),
            },
            "settings": self._public_settings(),
            "meta": {
                "version": __version__,
                "libtorrent": lt.__version__,
                "data_dir": str(self.data_dir),
            },
        }

    def files(self, task_id: Any) -> dict[str, Any]:
        task = self._lookup(task_id)
        if not task.handle.has_metadata():
            return {"id": task_id, "has_metadata": False, "files": []}
        info = _torrent_info(task.handle)
        storage = info.files()
        try:
            done_bytes = list(task.handle.file_progress())
        except Exception:
            done_bytes = []
        entries = []
        for index in range(storage.num_files()):
            # Hybrid/v2 torrents contain synthetic alignment padding files.
            # They are storage details, not user-facing payload.
            if int(storage.file_flags(index)) & int(lt.file_storage.flag_pad_file):
                continue
            size = int(storage.file_size(index))
            done = int(done_bytes[index]) if index < len(done_bytes) else 0
            entries.append(
                {
                    "path": str(storage.file_path(index)),
                    "size": size,
                    "done": max(0, min(size, done)),
                }
            )
        return {"id": task_id, "has_metadata": True, "files": entries}

    # ------------------------------------------------------------------ alerts / resume data
    def _request_resume_save(self, task_id: str, *, force: bool = False) -> None:
        if self._closed:
            return
        task = self._tasks.get(task_id)
        if task is None or task_id in self._pending_saves:
            return
        now = time.monotonic()
        if not force and now - self._last_save_request.get(task_id, 0.0) < 1.0:
            return
        try:
            if not force and not bool(task.handle.status().need_save_resume_data):
                return
            # Ask libtorrent to flush pending piece writes before producing the
            # resume blob. Otherwise the blob can lag behind the in-memory
            # progress by a few pieces and a restart appears to lose data.
            task.handle.save_resume_data(
                lt.save_resume_flags_t.save_info_dict | lt.save_resume_flags_t.flush_disk_cache
            )
            self._pending_saves.add(task_id)
            self._last_save_request[task_id] = now
        except Exception:
            log.exception("could not request resume data for %s", task_id)

    def _handle_alert(self, alert: Any) -> None:
        if isinstance(alert, lt.save_resume_data_alert):
            task_id = self._id_from_handle(alert.handle)
            if not task_id:
                return
            self._pending_saves.discard(task_id)
            if task_id not in self._tasks:
                return
            try:
                payload = lt.write_resume_data_buf(alert.params)
                atomic_write_bytes(self.resume_dir / f"{task_id}.resume", payload)
            except Exception:
                log.exception("failed to write resume data for %s", task_id)
        elif isinstance(alert, lt.save_resume_data_failed_alert):
            task_id = self._id_from_handle(alert.handle)
            if task_id:
                self._pending_saves.discard(task_id)
            log.warning("resume data failed: %s", alert.message())
        elif isinstance(alert, lt.metadata_received_alert):
            task_id = self._id_from_handle(alert.handle)
            task = self._tasks.get(task_id) if task_id else None
            if task is not None and task_id:
                if self._sync_metadata(task_id, task):
                    self._persist_tasks()
                self._request_resume_save(task_id, force=True)
        elif isinstance(alert, (lt.torrent_error_alert, lt.file_error_alert)):
            log.warning("libtorrent error: %s", alert.message())

    def _drain_alerts(self) -> None:
        try:
            alerts = self._session.pop_alerts()
        except Exception:
            return
        for alert in alerts:
            self._handle_alert(alert)

    def tick(self) -> None:
        """Drain alerts and persist resume data when libtorrent asks for it."""
        if self._closed:
            return
        self._drain_alerts()
        changed = False
        for task_id, task in list(self._tasks.items()):
            if self._sync_metadata(task_id, task):
                changed = True
        if changed:
            self._persist_tasks()
        now = time.monotonic()
        for task_id in list(self._tasks):
            if now - self._last_save_check.get(task_id, 0.0) >= 1.0:
                self._last_save_check[task_id] = now
                self._request_resume_save(task_id)

    def _resume_has_all_pieces(self, task_id: str, task: _Task) -> bool:
        """Whether the persisted resume blob covers libtorrent's live piece set."""
        try:
            if not task.handle.has_metadata():
                return True
            status = task.handle.status()
            expected = {i for i, bit in enumerate(status.pieces) if bit}
            if not expected:
                return True
            resume_file = self.resume_dir / f"{task_id}.resume"
            params = lt.read_resume_data(resume_file.read_bytes())
            persisted = {i for i, bit in enumerate(params.have_pieces) if bit}
            return expected.issubset(persisted)
        except Exception:
            return False

    def shutdown(self) -> None:
        """Freeze the session, let its disk cache drain, and save accurate resume data."""
        if self._closed:
            return
        self._closed = True
        deadline = time.monotonic() + 3.0

        # A piece can pass its hash check (and appear in status.pieces) before
        # its bytes reach the storage. save_resume_data() alone may snapshot the
        # older, shorter have_pieces set, which makes a restart repeat progress.
        # Stop network activity, ask every handle to flush, and wait for the
        # cache_flushed_alert barriers before taking the final snapshots.
        try:
            self._session.pause()
        except Exception:
            log.exception("could not pause the session during shutdown")

        pending_flush = set(self._tasks)
        for task_id, task in list(self._tasks.items()):
            try:
                task.handle.flush_cache()
            except Exception:
                pending_flush.discard(task_id)
                log.exception("could not request a cache flush for %s", task_id)

        while pending_flush and time.monotonic() < deadline:
            try:
                self._session.wait_for_alert(50)
                alerts = self._session.pop_alerts()
            except Exception:
                break
            for alert in alerts:
                if isinstance(alert, lt.cache_flushed_alert):
                    flushed_id = self._id_from_handle(alert.handle)
                    if flushed_id:
                        pending_flush.discard(flushed_id)
                self._handle_alert(alert)
        if pending_flush:
            log.warning("cache flush not confirmed before shutdown for: %s", ", ".join(sorted(pending_flush)))

        # Discard any pre-flush save requests. Their alerts may still arrive;
        # the persisted piece check below makes sure a stale alert can never
        # satisfy shutdown on its own.
        self._pending_saves.clear()
        awaiting: set[str] = set()
        for task_id, task in list(self._tasks.items()):
            try:
                task.handle.save_resume_data(
                    lt.save_resume_flags_t.save_info_dict | lt.save_resume_flags_t.flush_disk_cache
                )
                awaiting.add(task_id)
            except Exception:
                log.exception("could not request final resume data for %s", task_id)

        while awaiting and time.monotonic() < deadline:
            try:
                self._session.wait_for_alert(50)
                alerts = self._session.pop_alerts()
            except Exception:
                break
            for alert in alerts:
                is_save = isinstance(alert, (lt.save_resume_data_alert, lt.save_resume_data_failed_alert))
                save_id = self._id_from_handle(alert.handle) if is_save else None
                self._handle_alert(alert)
                if is_save and save_id in awaiting:
                    awaiting.discard(save_id)
            if awaiting or time.monotonic() >= deadline - 0.05:
                continue
            missing = {
                task_id
                for task_id, task in self._tasks.items()
                if not self._resume_has_all_pieces(task_id, task)
            }
            if not missing:
                break
            time.sleep(0.02)
            for task_id in missing:
                try:
                    self._tasks[task_id].handle.save_resume_data(
                        lt.save_resume_flags_t.save_info_dict | lt.save_resume_flags_t.flush_disk_cache
                    )
                    awaiting.add(task_id)
                except Exception:
                    log.exception("could not retry final resume data for %s", task_id)

        if awaiting:
            log.warning("resume data not confirmed before shutdown for: %s", ", ".join(sorted(awaiting)))
        log.info("engine stopped")
