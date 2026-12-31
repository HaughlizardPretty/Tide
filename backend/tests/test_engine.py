from __future__ import annotations

import json
import time
from pathlib import Path

import libtorrent as lt
import pytest

from tide_backend.engine import EngineError, TorrentEngine

from conftest import assert_download_matches, current_torrent, wait_for_torrent, wait_until


def test_torrent_file_downloads_from_local_peer(seeder_factory, engine_factory):
    seeder = seeder_factory()
    engine = engine_factory()

    added = engine.add(torrent_path=str(seeder.torrent_path))
    assert added["id"] == seeder.id

    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    task = wait_for_torrent(engine, seeder.id, lambda t: t["has_metadata"])
    assert task["name"] == "sample.bin"
    assert task["total"] == seeder.total_size

    assert_download_matches(seeder, engine, seeder.id)
    snapshot = engine.snapshot()
    assert snapshot["stats"]["num_torrents"] == 1
    assert snapshot["stats"]["uploaded_total"] >= 0
    # A copy of the .torrent is kept in app data so the task can be rebuilt without the source file.
    assert (engine.data_dir / "torrents" / f"{seeder.id}.torrent").read_bytes() == seeder.torrent_bytes


def test_magnet_link_fetches_metadata_and_downloads(seeder_factory, engine_factory):
    seeder = seeder_factory({"sample.bin": 200_000, "extras/notes.txt": 12_345}, piece_length=16_384)
    engine = engine_factory()

    added = engine.add(uri=seeder.magnet())
    assert added["id"] == seeder.id

    task = wait_for_torrent(engine, seeder.id, lambda t: True, what="new magnet task")
    assert task["state"] == "fetching"
    assert task["name"] == seeder.name  # magnet dn until metadata arrives
    assert task["total"] == 0

    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    task = wait_for_torrent(engine, seeder.id, lambda t: t["has_metadata"], what="magnet metadata")
    assert task["name"] == seeder.name
    assert task["state"] in {"downloading", "checking", "queued", "seeding", "finished"}
    assert task["total"] == seeder.total_size

    assert_download_matches(seeder, engine, seeder.id)
    files = engine.files(seeder.id)
    assert files["has_metadata"] is True
    visible = sorted((Path(f["path"]).as_posix(), f["size"]) for f in files["files"])
    assert visible == [
        ("seed-content/extras/notes.txt", 12_345),
        ("seed-content/sample.bin", 200_000),
    ]


def test_partial_download_survives_engine_restart_without_refetching(seeder_factory, engine_factory):
    seeder = seeder_factory({"big.bin": 640 * 1024}, piece_length=16_384)
    engine = engine_factory()
    engine.update_settings({"download_limit_kb": 40})

    engine.add(torrent_path=str(seeder.torrent_path))
    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    partial = wait_for_torrent(
        engine,
        seeder.id,
        lambda t: 0.15 < t["progress"] < 0.8,
        timeout=25,
        what="partial progress",
    )
    before = partial["progress"]
    assert partial["state"] == "downloading"
    live_status = engine._tasks[seeder.id].handle.status()
    live_pieces = {i for i, bit in enumerate(live_status.pieces) if bit}
    assert len(live_pieces) >= 3

    engine.shutdown()
    resume_file = engine.resume_dir / f"{seeder.id}.resume"
    assert resume_file.exists() and resume_file.stat().st_size > 100
    saved = lt.read_resume_data(resume_file.read_bytes())
    saved_pieces = {i for i, bit in enumerate(saved.have_pieces) if bit}
    assert live_pieces.issubset(saved_pieces), (
        "the final resume snapshot must include every piece libtorrent "
        f"reported as complete: live={sorted(live_pieces)} saved={sorted(saved_pieces)}"
    )

    uploaded_before_restart = seeder.payload_uploaded()
    restarted = engine_factory()

    restored = wait_for_torrent(
        restarted,
        seeder.id,
        lambda t: t["progress"] >= before - 0.001,
        what="restored progress",
        timeout=10,
    )
    assert restored["id"] == seeder.id
    assert restored["name"] == "big.bin"
    assert restored["paused"] is False
    assert restored["progress"] > 0.05, "progress should survive restart"
    assert restored["progress"] >= before - 0.001, "restart must not lose already completed pieces"

    restarted.update_settings({"download_limit_kb": 0})
    restarted.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    assert_download_matches(seeder, restarted, seeder.id)

    # Only the missing tail should be transferred again, not the whole file.
    restarted_upload = seeder.payload_uploaded() - uploaded_before_restart
    assert restarted_upload < seeder.total_size * (1 - before * 0.5), "resumed download refetched too much"


def test_pause_and_resume(seeder_factory, engine_factory):
    seeder = seeder_factory({"film.bin": 512 * 1024})
    engine = engine_factory()
    engine.update_settings({"download_limit_kb": 48})
    engine.add(torrent_path=str(seeder.torrent_path))
    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    wait_for_torrent(engine, seeder.id, lambda t: t["progress"] > 0.05 and t["state"] == "downloading")

    engine.pause(seeder.id)
    paused = wait_for_torrent(engine, seeder.id, lambda t: t["state"] == "paused", what="paused state")
    assert paused["download_rate"] == 0 and paused["upload_rate"] == 0
    snapshot = engine.snapshot()
    assert snapshot["stats"]["download_rate"] == 0
    assert snapshot["stats"]["upload_rate"] == 0
    frozen = paused["progress"]
    time.sleep(0.5)
    later = current_torrent(engine, seeder.id)
    assert later["state"] == "paused"
    assert later["progress"] <= frozen + 0.03
    assert json.loads((engine.data_dir / "tasks.json").read_text("utf-8"))[0]["paused"] is True

    engine.resume(seeder.id)
    resumed = wait_for_torrent(engine, seeder.id, lambda t: t["state"] != "paused", what="resumed state")
    assert resumed["paused"] is False
    engine.update_settings({"download_limit_kb": 0})
    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    assert_download_matches(seeder, engine, seeder.id)


def test_pause_all_pauses_downloading_and_seeding_tasks(seeder_factory, engine_factory):
    complete = seeder_factory({"complete.bin": 64 * 1024})
    active = seeder_factory({"active.bin": 512 * 1024})
    engine = engine_factory()

    engine.add(torrent_path=str(complete.torrent_path))
    engine.connect_peer(complete.id, "127.0.0.1", complete.port)
    assert_download_matches(complete, engine, complete.id)
    assert current_torrent(engine, complete.id)["state"] == "seeding"

    engine.update_settings({"download_limit_kb": 64})
    engine.add(torrent_path=str(active.torrent_path))
    engine.connect_peer(active.id, "127.0.0.1", active.port)
    wait_for_torrent(
        engine,
        active.id,
        lambda t: t["state"] == "downloading" and t["progress"] > 0.02,
        timeout=20,
        what="partial active download",
    )

    assert engine.pause_all() == {"paused": 2}
    paused = {task["id"]: task for task in engine.snapshot()["torrents"]}
    for task_id in (complete.id, active.id):
        task = wait_for_torrent(
            engine, task_id, lambda t: t["state"] == "paused", what="paused state after pause_all"
        )
        assert task["paused"] is True
        assert task["download_rate"] == 0 and task["upload_rate"] == 0
    tracked = {task["id"] for task in engine.snapshot()["torrents"]}
    assert set(paused) == tracked == {complete.id, active.id}

    saved = json.loads((engine.data_dir / "tasks.json").read_text("utf-8"))
    assert {entry["id"] for entry in saved if entry["paused"]} == {complete.id, active.id}

    # Asking to pause everything again is harmless and still reports every task.
    assert engine.pause_all() == {"paused": 2}
    assert all(task["paused"] for task in engine.snapshot()["torrents"])


def test_paused_state_survives_restart(seeder_factory, engine_factory):
    seeder = seeder_factory({"film.bin": 512 * 1024})
    engine = engine_factory()
    engine.update_settings({"download_limit_kb": 48})
    engine.add(torrent_path=str(seeder.torrent_path))
    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    wait_for_torrent(engine, seeder.id, lambda t: t["progress"] > 0.03 and t["state"] == "downloading")

    engine.pause(seeder.id)
    paused = wait_for_torrent(engine, seeder.id, lambda t: t["state"] == "paused", what="paused state")
    frozen = paused["progress"]
    engine.shutdown()

    restarted = engine_factory()
    restarted.connect_peer(seeder.id, "127.0.0.1", seeder.port)

    # Restoring must not briefly show "paused" and then let libtorrent's
    # auto-manager start the transfer again. Keep ticking the session for a
    # few seconds: the bug only appeared after the first status update.
    deadline = time.monotonic() + 2.5
    while time.monotonic() < deadline:
        task = wait_for_torrent(restarted, seeder.id, lambda t: True)
        assert task["state"] == "paused", f"paused task started after restart: {task}"
        assert task["paused"] is True
        assert task["progress"] <= frozen + 0.03
        time.sleep(0.1)

    tasks = json.loads((restarted.data_dir / "tasks.json").read_text("utf-8"))
    assert tasks[0]["paused"] is True

    # It must still be possible for the user to explicitly start it again.
    restarted.resume(seeder.id)
    assert wait_for_torrent(restarted, seeder.id, lambda t: t["paused"] is False)
    wait_for_torrent(
        restarted,
        seeder.id,
        lambda t: t["progress"] > frozen + 0.03,
        timeout=20,
        what="download progress after explicit resume",
    )


def test_duplicate_and_invalid_inputs_are_rejected(seeder_factory, engine_factory):
    seeder = seeder_factory()
    engine = engine_factory()
    engine.add(torrent_path=str(seeder.torrent_path))

    with pytest.raises(EngineError) as dup:
        engine.add(torrent_path=str(seeder.torrent_path))
    assert dup.value.code == "DUPLICATE"
    with pytest.raises(EngineError) as dup2:
        engine.add(uri=seeder.magnet())
    assert dup2.value.code == "DUPLICATE"

    with pytest.raises(EngineError) as bad:
        engine.add(uri="https://example.com/file.zip")
    assert bad.value.code == "INVALID_INPUT"
    with pytest.raises(EngineError) as bad_magnet:
        engine.add(uri="magnet:?xt=urn:btih:not-a-real-hash")
    assert bad_magnet.value.code == "INVALID_MAGNET"
    with pytest.raises(EngineError) as missing:
        engine.add(torrent_path=str(Path(engine.data_dir) / "nope.torrent"))
    assert missing.value.code == "TORRENT_NOT_FOUND"

    empty = engine_factory("other")
    broken = empty.data_dir / "broken.torrent"
    broken.parent.mkdir(parents=True, exist_ok=True)
    broken.write_bytes(b"this is not bencoded data")
    with pytest.raises(EngineError) as invalid:
        empty.add(torrent_path=str(broken))
    assert invalid.value.code == "INVALID_TORRENT"

    for op in (engine.pause, engine.resume, engine.files, lambda task_id: engine.remove(task_id)):
        with pytest.raises(EngineError) as not_found:
            op("0" * 40)
        assert not_found.value.code == "NOT_FOUND"
    with pytest.raises(EngineError) as neither:
        engine.add()
    assert neither.value.code == "INVALID_INPUT"


def test_remove_task_keeps_or_deletes_files(seeder_factory, engine_factory):
    seeder = seeder_factory({"keep.bin": 64 * 1024})
    engine = engine_factory()
    engine.add(torrent_path=str(seeder.torrent_path))
    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    assert_download_matches(seeder, engine, seeder.id)
    downloaded = Path(engine.snapshot()["torrents"][0]["save_path"]) / "keep.bin"
    assert downloaded.exists()

    engine.remove(seeder.id)
    assert engine.snapshot()["torrents"] == []
    assert not (engine.resume_dir / f"{seeder.id}.resume").exists()
    assert json.loads((engine.data_dir / "tasks.json").read_text("utf-8")) == []
    assert not (engine.data_dir / "torrents" / f"{seeder.id}.torrent").exists()
    assert downloaded.exists(), "files must be kept unless explicitly requested to be deleted"

    engine.add(torrent_path=str(seeder.torrent_path))
    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    wait_for_torrent(engine, seeder.id, lambda t: t["has_metadata"])
    engine.remove(seeder.id, delete_files=True)
    wait_until(lambda: not downloaded.exists(), timeout=10, what="deleted payload file")
    assert engine.snapshot()["torrents"] == []


def test_settings_validate_persist_and_apply(seeder_factory, engine_factory, tmp_path):
    seeder = seeder_factory({"tiny.bin": 32_000})
    engine = engine_factory()
    target = tmp_path / "new-downloads"
    snap = engine.update_settings(
        {"download_dir": str(target), "download_limit_kb": 512, "upload_limit_kb": 128}
    )
    assert Path(snap["settings"]["download_dir"]) == target
    assert target.is_dir()
    assert snap["settings"]["download_limit_kb"] == 512
    session_settings = engine.session_settings()
    assert session_settings["download_rate_limit"] == 512 * 1024
    assert session_settings["upload_rate_limit"] == 128 * 1024
    assert session_settings["local_download_rate_limit"] == 512 * 1024
    assert session_settings["local_upload_rate_limit"] == 128 * 1024

    not_a_dir = tmp_path / "a-file"
    not_a_dir.write_text("x", encoding="utf-8")
    for patch in (
        {"download_limit_kb": -1},
        {"upload_limit_kb": "fast"},
        {"download_dir": ""},
        {"nope": 1},
        {"download_dir": str(not_a_dir)},
        {"download_limit_kb": True},
    ):
        with pytest.raises(EngineError) as exc:
            engine.update_settings(patch)
        assert exc.value.code == "INVALID_SETTING"

    engine.add(torrent_path=str(seeder.torrent_path))
    task = wait_for_torrent(engine, seeder.id, lambda t: t["has_metadata"])
    assert Path(task["save_path"]) == target
    engine.pause(seeder.id)
    engine.shutdown()

    restarted = engine_factory()
    task = wait_for_torrent(restarted, seeder.id, lambda t: True)
    assert Path(task["save_path"]) == target
    restored = restarted.snapshot()["settings"]
    assert Path(restored["download_dir"]) == target
    assert restored["download_limit_kb"] == 512
    assert restored["upload_limit_kb"] == 128
    session_settings = restarted.session_settings()
    assert session_settings["download_rate_limit"] == 512 * 1024
    assert session_settings["upload_rate_limit"] == 128 * 1024


def test_periodic_resume_save_happens_while_running(seeder_factory, engine_factory):
    seeder = seeder_factory()
    engine = engine_factory()
    engine.add(torrent_path=str(seeder.torrent_path))
    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    assert_download_matches(seeder, engine, seeder.id)
    resume_path = engine.resume_dir / f"{seeder.id}.resume"
    wait_until(lambda: (engine.tick(), resume_path.exists())[1], timeout=15, what="periodic resume data")
    params = lt.read_resume_data(resume_path.read_bytes())
    assert params.ti is not None, "metadata is persisted so magnet tasks can restore offline"


def test_restart_falls_back_to_torrent_when_resume_is_missing_or_corrupt(seeder_factory, engine_factory):
    seeder = seeder_factory({"recover.bin": 96 * 1024})
    engine = engine_factory()
    engine.add(torrent_path=str(seeder.torrent_path))
    engine.connect_peer(seeder.id, "127.0.0.1", seeder.port)
    assert_download_matches(seeder, engine, seeder.id)
    engine.shutdown()
    resume_path = engine.resume_dir / f"{seeder.id}.resume"

    for bad in (b"garbage that is not bencode", None):
        if bad is None:
            resume_path.unlink(missing_ok=True)
        else:
            resume_path.write_bytes(bad)
        rebuilt = engine_factory()
        task = wait_for_torrent(rebuilt, seeder.id, lambda t: True)
        assert task["name"] == "recover.bin"
        rebuilt.connect_peer(seeder.id, "127.0.0.1", seeder.port)
        wait_for_torrent(rebuilt, seeder.id, lambda t: t["has_metadata"], what="rebuilt metadata")
        assert_download_matches(seeder, rebuilt, seeder.id)
        rebuilt.recheck(seeder.id)
        assert_download_matches(seeder, rebuilt, seeder.id)
        rebuilt.shutdown()


def test_state_machine_labels(seeder_factory, engine_factory):
    seeder = seeder_factory({"states.bin": 32 * 1024})
    engine = engine_factory()
    added = engine.add(torrent_path=str(seeder.torrent_path))
    # A freshly added torrent with metadata is either queued/checking/downloading, never paused.
    task = wait_for_torrent(engine, seeder.id, lambda t: t["state"] != "checking")
    assert task["state"] in {"queued", "downloading", "fetching"} or task["completed"]
    assert task["paused"] is False

    engine.pause(seeder.id)
    assert wait_for_torrent(engine, seeder.id, lambda t: t["state"] == "paused")["completed"] is False
    engine.remove(seeder.id)
    assert engine.snapshot()["torrents"] == []
    assert added["name"] == "states.bin"
