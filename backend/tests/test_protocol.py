from __future__ import annotations

import json

from tide_backend.engine import TorrentEngine
from tide_backend.protocol import handle_request


def test_protocol_dispatches_and_reports_errors(seeder_factory, engine_factory):
    seeder = seeder_factory()
    engine = engine_factory()

    pong = handle_request(engine, {"id": 1, "method": "ping", "params": {}})
    assert pong["id"] == 1 and pong["ok"] is True and pong["result"]["pong"] is True

    added = handle_request(
        engine, {"id": "a", "method": "torrent.add", "params": {"torrent_path": str(seeder.torrent_path)}}
    )
    assert added["ok"] is True and added["result"]["id"] == seeder.id

    state = handle_request(engine, {"id": 2, "method": "state.get", "params": {}})
    assert state["ok"] is True
    assert state["result"]["torrents"][0]["id"] == seeder.id
    assert set(state["result"]["settings"]) == {"download_dir", "download_limit_kb", "upload_limit_kb"}
    assert {"download_rate", "upload_rate", "dht_nodes", "listen_port"} <= set(state["result"]["stats"])

    paused_all = handle_request(engine, {"id": "pause-all", "method": "torrent.pause_all", "params": {}})
    assert paused_all["ok"] is True and paused_all["result"]["paused"] == 1

    paused = handle_request(engine, {"id": 3, "method": "torrent.pause", "params": {"id": seeder.id}})
    assert paused["ok"] is True
    resumed = handle_request(engine, {"id": 4, "method": "torrent.resume", "params": {"id": seeder.id}})
    assert resumed["ok"] is True
    files = handle_request(engine, {"id": 5, "method": "torrent.files", "params": {"id": seeder.id}})
    assert files["ok"] is True and files["result"]["files"][0]["path"] == "sample.bin"

    updated = handle_request(
        engine,
        {"id": 6, "method": "settings.update", "params": {"patch": {"download_limit_kb": 10}}},
    )
    assert updated["ok"] is True
    assert updated["result"]["settings"]["download_limit_kb"] == 10

    duplicate = handle_request(
        engine, {"id": 7, "method": "torrent.add", "params": {"torrent_path": str(seeder.torrent_path)}}
    )
    assert duplicate["ok"] is False and duplicate["error"]["code"] == "DUPLICATE"

    unknown = handle_request(engine, {"id": 8, "method": "no.such.method", "params": {}})
    assert unknown["ok"] is False and unknown["error"]["code"] == "UNKNOWN_METHOD"
    bad_params = handle_request(engine, {"id": 9, "method": "torrent.pause", "params": []})
    assert bad_params["ok"] is False and bad_params["error"]["code"] == "BAD_REQUEST"
    missing_id = handle_request(engine, {"id": 10, "method": "torrent.pause", "params": {}})
    assert missing_id["ok"] is False and missing_id["error"]["code"] == "NOT_FOUND"

    removed = handle_request(engine, {"id": 11, "method": "torrent.remove", "params": {"id": seeder.id}})
    assert removed["ok"] is True
    shutdown = handle_request(engine, {"id": 12, "method": "app.shutdown", "params": {}})
    assert shutdown["ok"] is True and shutdown["result"]["bye"] is True
    # JSON-serializable across the stdio boundary.
    json.dumps(state, ensure_ascii=False)


def test_protocol_rejects_malformed_request_shapes(engine_factory):
    engine = engine_factory()
    for request in (None, [], {}, {"id": 1}, {"id": 1, "method": 42}, {"id": 1, "method": "ping", "params": 5}):
        result = handle_request(engine, request)
        assert result["ok"] is False
        assert result["error"]["code"] in {"BAD_REQUEST", "UNKNOWN_METHOD"}
        assert isinstance(result["error"]["message"], str) and result["error"]["message"]
