import io
import os

import pytest

from mobrpg import client
from mobrpg.commands import images


def _note(tmp_path, portrait='portrait: ""'):
    note = tmp_path / "Characters" / "NPCs" / "vela.md"
    note.parent.mkdir(parents=True)
    note.write_text(
        "---\nname: Vela\n" + portrait + "\nmobrpg:\n  element_id: \"e-1\"\n"
        "  element_kind: \"Person\"\n---\nBody.\n",
        encoding="utf-8",
    )
    return note


def _pages():
    return {
        ("GET", "/world/w1/person"): {"content": [{"id": "e-1", "name": "Vela"}],
                                       "page": {"totalPages": 1}},
        ("GET", "/world/w1/person/e-1"): {"files": [
            {"type": "Image", "url": "https://cdn/x.png", "name": "x.png"}]},
        ("GET", "/world/w1/generated/images"): [],
    }


def test_execute_downloads_and_fills_portrait(tmp_path, monkeypatch):
    note = _note(tmp_path)
    pages = _pages()
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request",
                         lambda m, p, **k: pages.get((m, p), {}))
    monkeypatch.setattr(images, "_download", lambda url: b"\x89PNG fake")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    saved = list((tmp_path / "_attachments").rglob("*.png"))
    assert saved
    assert saved[0].read_bytes() == b"\x89PNG fake"
    assert 'portrait: ""' not in note.read_text(encoding="utf-8")
    assert 'portrait: "_attachments/characters/vela.png"' in note.read_text(encoding="utf-8")


class _Resp:
    def __init__(self, body, ctype):
        self._b, self.headers = body, {"Content-Type": ctype}

    def read(self):
        return self._b

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _fake_site(monkeypatch, html_for=(), fail_for=()):
    """Fake the transport (not client._request): JSON from `_pages()`, an HTML
    shell for the paths in html_for, a 500 for the paths in fail_for."""
    import json
    import urllib.error
    pages = _pages()

    def urlopen(req, timeout=None):
        path = req.full_url.split("/api", 1)[1].split("?")[0]
        if path in fail_for:
            raise urllib.error.HTTPError(req.full_url, 500, "boom", {}, io.BytesIO(b"boom"))
        if any(path == h or (h == "*" and True) for h in html_for):
            return _Resp(b"<!doctype html><html></html>", "text/html")
        return _Resp(json.dumps(pages.get((req.get_method(), path), {})).encode(),
                     "application/json")
    monkeypatch.setattr(client.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")


def test_scan_skips_a_kind_whose_list_endpoint_is_not_json(
        tmp_path, monkeypatch, capsys, unblock_client_network):
    # #307: `race` answered 200 text/html for a world with no races.
    _note(tmp_path)
    _fake_site(monkeypatch, html_for=("/world/w1/race",))
    monkeypatch.setattr(images, "_download", lambda url: b"bytes")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert list((tmp_path / "_attachments").rglob("*.png"))   # person still scanned
    cap = capsys.readouterr()
    assert "race" in cap.err
    assert "1 kind skipped" in cap.out


def test_every_kind_html_is_an_error_not_zero_entities(
        tmp_path, monkeypatch, capsys, unblock_client_network):
    _note(tmp_path)
    _fake_site(monkeypatch, html_for=("*",))
    assert images.run(["w1", "--vault", str(tmp_path)]) == 1
    assert "every kind" in capsys.readouterr().err


def test_generated_images_html_means_none_and_leaves_the_exit_code_alone(
        tmp_path, monkeypatch, capsys, unblock_client_network):
    _note(tmp_path)
    _fake_site(monkeypatch, html_for=("/world/w1/generated/images",))
    monkeypatch.setattr(images, "_download", lambda url: b"bytes")
    assert images.run(["w1", "--vault", str(tmp_path)]) == 0
    cap = capsys.readouterr()
    assert "generated images" in cap.err
    assert "dry-run" in cap.out


def test_generated_images_http_error_is_a_clean_error(
        tmp_path, monkeypatch, capsys, unblock_client_network):
    _note(tmp_path)
    _fake_site(monkeypatch, fail_for=("/world/w1/generated/images",))
    monkeypatch.setattr(images, "_download", lambda url: b"bytes")
    assert images.run(["w1", "--vault", str(tmp_path)]) == 1
    assert "generated/images" in capsys.readouterr().err


def test_a_list_endpoint_http_error_is_one_clean_line_and_stops_the_scan(
        tmp_path, monkeypatch, capsys, unblock_client_network):
    _note(tmp_path)
    _fake_site(monkeypatch, fail_for=("/world/w1/race",))
    assert images.run(["w1", "--vault", str(tmp_path)]) == 1
    err = capsys.readouterr().err
    assert "ERROR" in err and "race" in err and "Traceback" not in err


def test_a_detail_failure_is_reported_counted_and_the_scan_goes_on(
        tmp_path, monkeypatch, capsys, unblock_client_network):
    _note(tmp_path)
    _fake_site(monkeypatch, fail_for=("/world/w1/person/e-1",))
    assert images.run(["w1", "--vault", str(tmp_path)]) == 1
    cap = capsys.readouterr()
    assert "e-1" in cap.err
    assert "failed: 1" in cap.out
    assert "race" not in cap.err          # later kinds were still scanned


def test_dry_run_downloads_and_writes_nothing(tmp_path, monkeypatch, capsys):
    note = _note(tmp_path)
    before = note.read_text(encoding="utf-8")
    pages = _pages()
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request",
                         lambda m, p, **k: pages.get((m, p), {}))

    def boom(url):
        raise AssertionError("dry-run must never download")
    monkeypatch.setattr(images, "_download", boom)

    assert images.run(["w1", "--vault", str(tmp_path)]) == 0
    assert not (tmp_path / "_attachments").exists()
    assert note.read_text(encoding="utf-8") == before
    out = capsys.readouterr().out
    assert "would wire" in out
    assert "dry-run" in out


def test_never_overwrites_existing_attachment(tmp_path, monkeypatch):
    _note(tmp_path)
    dest_dir = tmp_path / "_attachments" / "characters"
    dest_dir.mkdir(parents=True)
    (dest_dir / "vela.png").write_bytes(b"existing")
    pages = _pages()
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request",
                         lambda m, p, **k: pages.get((m, p), {}))
    monkeypatch.setattr(images, "_download", lambda url: b"new bytes")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert (dest_dir / "vela.png").read_bytes() == b"existing"          # untouched
    assert (dest_dir / "vela (mobRPG).png").read_bytes() == b"new bytes"


def test_occupied_portrait_left_alone_and_reported(tmp_path, monkeypatch, capsys):
    note = _note(tmp_path, portrait='portrait: "already/set.png"')
    pages = _pages()
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request",
                         lambda m, p, **k: pages.get((m, p), {}))
    monkeypatch.setattr(images, "_download", lambda url: b"bytes")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert 'portrait: "already/set.png"' in note.read_text(encoding="utf-8")
    assert "portrait already set" in capsys.readouterr().out


def _wire_pull(monkeypatch, payload):
    pages = _pages()
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: pages.get((m, p), {}))
    monkeypatch.setattr(images, "_download", lambda url: payload)


def test_identical_upstream_image_is_not_saved_beside_an_occupied_portrait(
        tmp_path, monkeypatch, capsys):
    # #308: the bytes already in the vault must not be written a second time.
    note = _note(tmp_path, portrait='portrait: "_attachments/characters/vela.png"')
    att = tmp_path / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "vela.png").write_bytes(b"same")
    _wire_pull(monkeypatch, b"same")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert sorted(f.name for f in att.iterdir()) == ["vela.png"]
    out = capsys.readouterr().out
    assert "unchanged: 1" in out
    assert "saved beside it" not in out


def test_identical_image_under_another_portrait_name_is_not_duplicated(tmp_path, monkeypatch):
    _note(tmp_path, portrait='portrait: "_attachments/characters/Vela Portrait.png"')
    att = tmp_path / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "Vela Portrait.png").write_bytes(b"same")
    _wire_pull(monkeypatch, b"same")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert sorted(f.name for f in att.iterdir()) == ["Vela Portrait.png"]


def test_different_upstream_image_is_saved_beside_and_said_to_differ(
        tmp_path, monkeypatch, capsys):
    _note(tmp_path, portrait='portrait: "_attachments/characters/vela.png"')
    att = tmp_path / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "vela.png").write_bytes(b"old")
    _wire_pull(monkeypatch, b"new")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert (att / "vela (mobRPG).png").read_bytes() == b"new"
    assert (att / "vela.png").read_bytes() == b"old"
    assert "differs from the current portrait" in capsys.readouterr().out


def test_identical_existing_attachment_is_wired_not_copied(tmp_path, monkeypatch):
    note = _note(tmp_path)          # portrait empty, but vela.png is already there
    att = tmp_path / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "vela.png").write_bytes(b"same")
    _wire_pull(monkeypatch, b"same")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert sorted(f.name for f in att.iterdir()) == ["vela.png"]
    assert 'portrait: "_attachments/characters/vela.png"' in note.read_text(encoding="utf-8")


def test_identical_portrait_outside_attachments_is_not_duplicated(tmp_path, monkeypatch):
    _note(tmp_path, portrait='portrait: "Art/vela.png"')
    (tmp_path / "Art").mkdir()
    (tmp_path / "Art" / "vela.png").write_bytes(b"same")
    _wire_pull(monkeypatch, b"same")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert not (tmp_path / "_attachments").exists()


def test_differing_portrait_is_called_out_once_then_the_saved_copy_is_unchanged(
        tmp_path, monkeypatch, capsys):
    _note(tmp_path, portrait='portrait: "_attachments/characters/Other.png"')
    att = tmp_path / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "Other.png").write_bytes(b"old")
    _wire_pull(monkeypatch, b"new")
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    first = capsys.readouterr().out
    before = {f.name: f.read_bytes() for f in att.iterdir()}
    assert "differs from the current portrait" in first
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    second = capsys.readouterr().out
    # the upstream image is already saved in the vault: nothing alarming, nothing written
    assert "saved beside it" not in second
    assert "unchanged: 1" in second and "occupied: 0" in second
    assert {f.name: f.read_bytes() for f in att.iterdir()} == before


def test_dry_run_with_identical_image_writes_nothing_and_a_second_execute_is_idempotent(
        tmp_path, monkeypatch):
    note = _note(tmp_path, portrait='portrait: "_attachments/characters/vela.png"')
    att = tmp_path / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "vela.png").write_bytes(b"old")
    _wire_pull(monkeypatch, b"new")
    text = note.read_text(encoding="utf-8")
    assert images.run(["w1", "--vault", str(tmp_path)]) == 0
    assert sorted(f.name for f in att.iterdir()) == ["vela.png"]
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    snap = {f.name: f.read_bytes() for f in att.iterdir()}
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 0
    assert {f.name: f.read_bytes() for f in att.iterdir()} == snap
    assert note.read_text(encoding="utf-8") == text


def test_download_failure_during_comparison_is_reported_and_the_run_goes_on(
        tmp_path, monkeypatch, capsys):
    _note(tmp_path, portrait='portrait: "_attachments/characters/vela.png"')
    att = tmp_path / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "vela.png").write_bytes(b"old")
    _wire_pull(monkeypatch, b"x")

    def boom(url):
        raise OSError("timed out")
    monkeypatch.setattr(images, "_download", boom)
    assert images.run(["w1", "--vault", str(tmp_path)]) == 1
    cap = capsys.readouterr()
    assert "could not compare" in cap.err
    assert "failed: 1" in cap.out


def test_download_refuses_non_https_schemes():
    # The image URL comes from the world API. urlopen speaks file: too, so an
    # unchecked URL turns `images --execute` into a local-file read.
    for bad in ("file:///etc/passwd", "ftp://host/x.png", "http://example.com/x.png"):
        with pytest.raises(ValueError):
            images._check_url(bad)


def test_download_refuses_embedded_credentials():
    with pytest.raises(ValueError):
        images._check_url("https://user:pw@cdn/x.png")


def test_download_allows_https_and_loopback_http():
    # loopback http is the dev/local environment preset, not a bypass
    assert images._check_url("https://cdn/x.png")
    assert images._check_url("http://localhost:8080/x.png")


def test_safe_component_cannot_escape_or_break_yaml():
    assert "/" not in images._safe_component("../../etc/passwd")
    assert ".." not in images._safe_component("../../etc/passwd")
    assert '"' not in images._safe_component('he said "hi"')
    assert images._safe_component("") == "unnamed"
    # a dots-only name must not survive as a relative path segment
    assert images._safe_component("...") not in (".", "..", "...")
    assert images._safe_component("..") not in (".", "..")


def test_safe_ext_rejects_junk_carved_off_a_url():
    assert images._safe_ext(".png") == ".png"
    assert images._safe_ext('.pn"g') == ".png"   # would have broken portrait: "..."
    assert images._safe_ext("") == ".png"
    assert images._safe_ext("./../x") == ".png"


# --- #185: images --push ---

def _push_vault(tmp_path, portrait='portrait: "Vela.png"', body="Body.\n![[map.png]]\n"):
    note = tmp_path / "Characters" / "NPCs" / "vela.md"
    note.parent.mkdir(parents=True)
    note.write_text(
        "---\nname: Vela\n" + portrait + "\nmobrpg:\n  element_id: \"e-1\"\n"
        "  element_kind: \"Person\"\n---\n" + body, encoding="utf-8")
    att = tmp_path / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "Vela.png").write_bytes(b"portrait-bytes")
    (att / "map.png").write_bytes(b"map-bytes")
    return tmp_path


def _wire_push(monkeypatch, files, calls, fail=None):
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")

    def req(m, p, **k):
        calls.append((m, p, k.get("body")))
        if fail and (m, p) == fail[0]:
            raise client.ApiError(fail[1], "", p)
        if m == "GET" and p == "/world/w1/person/e-1":
            return {"files": files}
        if m == "POST" and p.endswith("/file/url"):
            return {"key": "k-" + k["body"]["fileName"], "signedUrl": "https://s3/put",
                    "contentType": k["body"]["contentType"], "metaData": {"name": "n"}}
        if m == "PUT" and p.endswith("/file/url/complete"):
            return {"key": k["body"]["key"]}
        return {}
    monkeypatch.setattr(client, "_request", req)
    puts = []
    monkeypatch.setattr(images, "_put", lambda url, data, ct, meta: puts.append((url, data, ct, meta)))
    monkeypatch.setattr(images, "_download", lambda url: {"https://cdn/p.png": b"portrait-bytes"}.get(url, b"other"))
    return puts


def test_push_dry_run_uploads_nothing(tmp_path, monkeypatch, capsys):
    calls = []
    puts = _wire_push(monkeypatch, [], calls)
    assert images.run(["w1", "--vault", str(_push_vault(tmp_path)), "--push"]) == 0
    out = capsys.readouterr().out
    assert "would upload: vela <- _attachments/characters/Vela.png" in out
    assert "would upload: vela <- _attachments/characters/map.png" in out
    assert not puts and not [c for c in calls if c[0] != "GET"]


def test_push_execute_runs_the_three_step_upload(tmp_path, monkeypatch):
    calls = []
    puts = _wire_push(monkeypatch, [], calls)
    assert images.run(["w1", "--vault", str(_push_vault(tmp_path)), "--push", "--execute"]) == 0
    assert [p[1] for p in puts] == [b"portrait-bytes", b"map-bytes"]
    assert puts[0][2] == "image/png"
    posts = [c for c in calls if c[0] == "POST"]
    assert posts[0][1] == "/world/w1/person/e-1/file/url"
    assert posts[0][2] == {"fileName": "Vela.png", "contentType": "image/png", "contentLength": 14}
    completes = [c for c in calls if c[0] == "PUT"]
    assert completes[0][2] == {"key": "k-Vela.png"}


def test_push_skips_an_image_already_on_the_element(tmp_path, monkeypatch, capsys):
    calls = []
    puts = _wire_push(monkeypatch, [{"type": "Image", "url": "https://cdn/p.png"}], calls)
    assert images.run(["w1", "--vault", str(_push_vault(tmp_path)), "--push", "--execute"]) == 0
    assert [p[1] for p in puts] == [b"map-bytes"]
    assert "already there: 1" in capsys.readouterr().out


def test_push_respects_the_file_cap(tmp_path, monkeypatch, capsys):
    calls = []
    files = [{"type": "Image", "url": "https://cdn/a.png"}, {"type": "Image", "url": "https://cdn/b.png"}]
    puts = _wire_push(monkeypatch, files, calls)
    assert images.run(["w1", "--vault", str(_push_vault(tmp_path)), "--push", "--execute"]) == 0
    assert not puts
    assert "over the file cap: 2" in capsys.readouterr().out


def test_push_without_write_access_says_so(tmp_path, monkeypatch, capsys):
    calls = []
    _wire_push(monkeypatch, [], calls, fail=(("POST", "/world/w1/person/e-1/file/url"), 403))
    assert images.run(["w1", "--vault", str(_push_vault(tmp_path)), "--push", "--execute"]) == 1
    assert "you need write access" in capsys.readouterr().out


def test_push_only_filters_by_name(tmp_path, monkeypatch, capsys):
    calls = []
    _wire_push(monkeypatch, [], calls)
    assert images.run(["w1", "--vault", str(_push_vault(tmp_path)), "--push", "--only", "nobody"]) == 0
    assert not calls


def test_push_reports_an_unresolved_image(tmp_path, monkeypatch, capsys):
    calls = []
    _wire_push(monkeypatch, [], calls)
    v = _push_vault(tmp_path, body="![[missing.png]]\n")
    images.run(["w1", "--vault", str(v), "--push"])
    assert "not found (or more than one match) under _attachments/: vela -> missing.png" in capsys.readouterr().out


def test_only_needs_push(tmp_path):
    with pytest.raises(SystemExit):
        images.run(["w1", "--vault", str(tmp_path), "--only", "x"])


def test_push_refuses_an_ambiguous_image_name(tmp_path, monkeypatch, capsys):
    calls = []
    puts = _wire_push(monkeypatch, [], calls)
    v = _push_vault(tmp_path, body="Body.\n")
    other = v / "_attachments" / "maps"
    other.mkdir()
    (other / "Vela.png").write_bytes(b"a different image")
    images.run(["w1", "--vault", str(v), "--push", "--execute"])
    assert "more than one match" in capsys.readouterr().out
    assert not puts


def test_push_uploads_identical_bytes_once(tmp_path, monkeypatch, capsys):
    calls = []
    puts = _wire_push(monkeypatch, [], calls)
    vault = _push_vault(tmp_path)
    (vault / "_attachments" / "characters" / "map.png").write_bytes(b"portrait-bytes")
    assert images.run(["w1", "--vault", str(vault), "--push", "--execute"]) == 0
    assert [p[1] for p in puts] == [b"portrait-bytes"]
    assert "already there: 1" in capsys.readouterr().out


def test_push_never_uploads_a_gm_only_embed(tmp_path, monkeypatch, capsys):
    # #<gm-image-leak>: images --push must only look at the player-visible part
    # of the body, the same way `sync` does — an embed under `## GM Notes` or
    # inside a `<!-- gm-only -->` fence must never be uploaded, even though it
    # resolves to a real attachment.
    calls = []
    puts = _wire_push(monkeypatch, [], calls)
    body = (
        "Body.\n![[public.png]]\n\n"
        "<!-- gm-only -->\n![[hidden.png]]\n<!-- /gm-only -->\n\n"
        "## GM Notes\n\n![[secret.png]]\n"
    )
    v = _push_vault(tmp_path, body=body)
    att = v / "_attachments" / "characters"
    (att / "public.png").write_bytes(b"public-bytes")
    (att / "hidden.png").write_bytes(b"hidden-bytes")
    (att / "secret.png").write_bytes(b"secret-bytes")
    assert images.run(["w1", "--vault", str(v), "--push"]) == 0
    out = capsys.readouterr().out
    assert "would upload: vela <- _attachments/characters/public.png" in out
    assert "hidden.png" not in out
    assert "secret.png" not in out
    assert not puts


def test_local_images_excludes_gm_only_body(tmp_path):
    # Unit-level check on the collector itself, mirroring sync's
    # `_push_candidate` split: portrait always counts; body embeds are
    # filtered to the player-visible part before collection.
    vault_dir = tmp_path
    att = vault_dir / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "public.png").write_bytes(b"1")
    (att / "hidden.png").write_bytes(b"1")
    (att / "secret.png").write_bytes(b"1")
    index = images._attachment_index(str(vault_dir))
    txt = (
        '---\nname: Vela\nportrait: ""\n---\n'
        "Body.\n![[public.png]]\n\n"
        "<!-- gm-only -->\n![[hidden.png]]\n<!-- /gm-only -->\n\n"
        "## GM Notes\n\n![[secret.png]]\n"
    )
    found, unresolved = images._local_images(str(vault_dir), txt, index)
    names = {os.path.basename(f) for f in found}
    assert names == {"public.png"}
    assert unresolved == []


def test_push_survives_a_signed_url_response_without_a_url(tmp_path, monkeypatch, capsys):
    calls = []
    puts = _wire_push(monkeypatch, [], calls)
    real = client._request
    monkeypatch.setattr(client, "_request",
                        lambda m, p, **k: {} if m == "POST" else real(m, p, **k))
    assert images.run(["w1", "--vault", str(_push_vault(tmp_path)), "--push", "--execute"]) == 1
    assert not puts
    out = capsys.readouterr()
    assert out.err.count("no upload URL") == 2
    assert "failed: 2" in out.out


def test_push_survives_a_signed_url_response_that_is_not_an_object(tmp_path, monkeypatch, capsys):
    calls = []
    puts = _wire_push(monkeypatch, [], calls)
    real = client._request
    monkeypatch.setattr(client, "_request",
                        lambda m, p, **k: ["x"] if m == "POST" else real(m, p, **k))
    assert images.run(["w1", "--vault", str(_push_vault(tmp_path)), "--push", "--execute"]) == 1
    assert not puts
    assert "failed: 2" in capsys.readouterr().out


def test_pull_covers_creatures_and_heritages():
    # review: write now links creature/culture/race notes, so their images pull too
    from mobrpg.commands import images as _i
    for k in ("creature", "culture", "race"):
        assert k in _i.KINDS and k in _i.FOLDER


def test_a_plain_download_failure_is_not_called_a_comparison(tmp_path, monkeypatch, capsys):
    _note(tmp_path)                     # empty portrait, nothing on disk: no comparison needed
    _wire_pull(monkeypatch, b"x")

    def boom(url):
        raise OSError("timed out")
    monkeypatch.setattr(images, "_download", boom)
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 1
    err = capsys.readouterr().err
    assert "could not download" in err and "could not compare" not in err


def test_a_note_that_cannot_be_read_is_reported_and_the_run_goes_on(tmp_path, monkeypatch, capsys):
    _note(tmp_path)
    _wire_pull(monkeypatch, b"x")
    paths = images._node_paths

    def gone(vault_dir):
        found = paths(vault_dir)
        for rel in found.values():      # the note goes after the vault was listed
            os.remove(os.path.join(vault_dir, rel))
        return found
    monkeypatch.setattr(images, "_node_paths", gone)
    assert images.run(["w1", "--vault", str(tmp_path), "--execute"]) == 1
    assert "could not read the note" in capsys.readouterr().err


# --- #1020: a re-saved copy of the GM's own picture is already there ---

def _picture(layout, fmt, **save):
    from PIL import Image, ImageDraw
    im = Image.new("RGB", (200, 150), "white")
    d = ImageDraw.Draw(im)
    for box, colour in layout:
        d.rectangle(box, fill=colour)
    buf = io.BytesIO()
    im.save(buf, fmt, **save)
    return buf.getvalue()


_SHIP = [((20, 30, 120, 90), "navy"), ((100, 60, 180, 130), "crimson"),
         ((10, 100, 60, 140), "goldenrod")]
_MOON = [((60, 10, 90, 140), "darkgreen"), ((120, 20, 190, 50), "black")]


def _push_one(tmp_path, monkeypatch, local, remote):
    tmp_path = _push_vault(tmp_path, body="Body.\n")
    (tmp_path / "_attachments/characters/Vela.png").write_bytes(local)
    calls = []
    puts = _wire_push(monkeypatch, [{"type": "Image", "url": "https://cdn/p.png"}], calls)
    monkeypatch.setattr(images, "_download", lambda url: remote)
    rc = images.run(["w1", "--vault", str(tmp_path), "--push", "--execute"])
    return rc, puts


def test_push_skips_a_resaved_copy_of_the_same_picture(tmp_path, monkeypatch, capsys):
    pytest.importorskip("PIL")
    on_element = _picture(_SHIP, "JPEG", quality=80)
    in_vault = _picture(_SHIP, "PNG")                  # same picture, other bytes
    assert on_element != in_vault
    rc, puts = _push_one(tmp_path, monkeypatch, in_vault, on_element)
    out = capsys.readouterr().out
    assert rc == 0 and puts == []
    assert "already there (same picture, different file): vela <-" in out
    assert "already there: 1" in out


def test_push_still_uploads_a_different_picture(tmp_path, monkeypatch, capsys):
    pytest.importorskip("PIL")
    rc, puts = _push_one(tmp_path, monkeypatch, _picture(_MOON, "PNG"),
                         _picture(_SHIP, "JPEG", quality=80))
    assert rc == 0 and len(puts) == 1
    assert "same picture" not in capsys.readouterr().out


def _animated(second, fmt="GIF"):
    from PIL import Image, ImageDraw
    first = Image.new("RGB", (200, 150), "white")
    ImageDraw.Draw(first).rectangle((20, 30, 120, 90), fill="navy")
    other = Image.new("RGB", (200, 150), "white")
    ImageDraw.Draw(other).rectangle(second, fill="crimson")
    buf = io.BytesIO()
    first.save(buf, fmt, save_all=True, append_images=[other], duration=100, loop=0)
    return buf.getvalue()


def test_an_animation_sharing_a_first_frame_is_not_the_same_picture():
    pytest.importorskip("PIL")
    one = _animated((100, 60, 180, 130))
    other = _animated((10, 100, 60, 140))
    assert one != other
    assert images.same_picture(one, other) is False


def test_push_uploads_an_animation_whose_first_frame_is_held(tmp_path, monkeypatch, capsys):
    pytest.importorskip("PIL")
    held = _picture([((20, 30, 120, 90), "navy")], "GIF")   # the still: frame 0 of the animation
    rc, puts = _push_one(tmp_path, monkeypatch, _animated((100, 60, 180, 130)), held)
    out = capsys.readouterr().out
    assert rc == 0 and len(puts) == 1
    assert "same picture" not in out


def test_push_says_so_when_it_cannot_compare_by_appearance(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(images, "_look", lambda data: (_ for _ in ()).throw(ImportError("PIL")))
    rc, puts = _push_one(tmp_path, monkeypatch, b"local-bytes", b"remote-bytes")
    out = capsys.readouterr().out
    assert rc == 0 and len(puts) == 1
    assert "could not be compared by appearance" in out and "mobrpg-cli[images]" in out


def _portrait(extra=None, size=512, night=False):
    from PIL import Image, ImageDraw, ImageFilter
    if night:
        im = Image.new("RGB", (size, size), (8, 10, 22))
        d = ImageDraw.Draw(im)
        d.rectangle((0, size * 4 // 5, size, size), fill=(5, 5, 8))
    else:
        im = Image.new("RGB", (size, size), (90, 110, 140))
        d = ImageDraw.Draw(im)
        for i in range(0, size, 8):
            d.rectangle((0, i, size, i + 8), fill=(90 + i // 8, 110, 140 - i // 10))
        d.ellipse((150, 100, 360, 400), fill=(220, 180, 150))
        d.ellipse((200, 200, 240, 225), fill=(40, 60, 40))
        d.ellipse((290, 200, 330, 225), fill=(40, 60, 40))
        im = im.filter(ImageFilter.GaussianBlur(1))
    if extra:
        extra(ImageDraw.Draw(im))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def _moon(x, y):
    return lambda d: d.ellipse((x, y, x + 30, y + 30), fill=(240, 240, 200))


_WRONG_MATCHES = {
    "eye patch": (_portrait(), _portrait(lambda d: d.ellipse((285, 195, 335, 230), fill=(10, 10, 10)))),
    "scar line": (_portrait(), _portrait(lambda d: d.line((220, 150, 260, 330), fill=(120, 40, 40), width=3))),
    "moon in another corner": (_portrait(_moon(60, 60), night=True),
                               _portrait(_moon(400, 80), night=True)),
    "a green mark on an equally bright red area": (
        _portrait(lambda d: d.rectangle((200, 200, 300, 300), fill=(200, 60, 60))),
        _portrait(lambda d: (d.rectangle((200, 200, 300, 300), fill=(200, 60, 60)),
                             d.rectangle((230, 230, 249, 249), fill=(0, 172, 0))))),
    "a new mark on a big map": (_portrait(size=1024),
                                _portrait(lambda d: d.rectangle((300, 300, 428, 428), fill=(200, 30, 30)),
                                          size=1024)),
}


@pytest.mark.parametrize("shape", sorted(_WRONG_MATCHES))
def test_a_small_edit_is_not_the_same_picture(shape):
    pytest.importorskip("PIL")
    old, new = _WRONG_MATCHES[shape]
    assert images.same_picture(new, old) is False


def test_a_jpeg_resave_of_a_large_portrait_is_the_same_picture():
    pytest.importorskip("PIL")
    from PIL import Image
    png = _portrait()
    buf = io.BytesIO()
    Image.open(io.BytesIO(png)).save(buf, "JPEG", quality=70)
    assert images.same_picture(png, buf.getvalue()) is True


def _big_map(marker, size=4096, at=1000):
    from PIL import Image, ImageDraw
    im = Image.new("RGB", (size, size), "white")
    if marker:
        ImageDraw.Draw(im).rectangle((at, at, at + 11, at + 11), fill="black")
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def test_a_small_marker_on_a_big_white_map_is_not_the_same_picture():
    pytest.importorskip("PIL")
    assert images.same_picture(_big_map(True), _big_map(False)) is False
    # the same 12 px marker straddling four cells of the fine grid (#1031 review)
    assert images.same_picture(_big_map(True, at=10), _big_map(False)) is False


def test_a_jpeg_resave_of_a_detailed_picture_still_matches_at_the_fine_check():
    pytest.importorskip("PIL")
    from PIL import Image
    png = _portrait(size=1024)
    for q in (95, 70, 50):
        buf = io.BytesIO()
        Image.open(io.BytesIO(png)).save(buf, "JPEG", quality=q)
        assert images.same_picture(png, buf.getvalue()) is True, q


def test_exif_rotated_resave_is_the_same_picture():
    pytest.importorskip("PIL")
    from PIL import Image
    upright = _picture(_SHIP, "PNG")                       # 200 x 150
    sideways = Image.open(io.BytesIO(upright)).rotate(90, expand=True)   # 150 x 200
    exif = Image.Exif()
    exif[0x0112] = 6       # a viewer turns it 90 degrees clockwise: upright again
    buf = io.BytesIO()
    sideways.save(buf, "JPEG", quality=95, exif=exif)
    assert images.same_picture(upright, buf.getvalue()) is True


def test_push_counts_a_just_uploaded_copy_against_later_files(tmp_path, monkeypatch, capsys):
    pytest.importorskip("PIL")
    vault = _push_vault(tmp_path, body="Body.\n![[Vela2.jpg]]\n")
    (vault / "_attachments/characters/Vela.png").write_bytes(_picture(_SHIP, "PNG"))
    (vault / "_attachments/characters/Vela2.jpg").write_bytes(_picture(_SHIP, "JPEG", quality=90))
    puts = _wire_push(monkeypatch, [], [])
    rc = images.run(["w1", "--vault", str(vault), "--push", "--execute"])
    out = capsys.readouterr().out
    assert rc == 0 and len(puts) == 1
    assert "already there (same picture, different file)" in out


def test_push_dry_run_also_counts_a_simulated_upload(tmp_path, monkeypatch, capsys):
    pytest.importorskip("PIL")
    vault = _push_vault(tmp_path, body="Body.\n![[Vela2.jpg]]\n")
    (vault / "_attachments/characters/Vela.png").write_bytes(_picture(_SHIP, "PNG"))
    (vault / "_attachments/characters/Vela2.jpg").write_bytes(_picture(_SHIP, "JPEG", quality=90))
    _wire_push(monkeypatch, [], [])
    images.run(["w1", "--vault", str(vault), "--push"])
    out = capsys.readouterr().out
    assert out.count("  would upload: vela") == 1 and "same picture" in out


def test_push_a_failed_upload_is_not_counted_as_held(tmp_path, monkeypatch, capsys):
    pytest.importorskip("PIL")
    vault = _push_vault(tmp_path, body="Body.\n![[Vela2.jpg]]\n")
    (vault / "_attachments/characters/Vela.png").write_bytes(_picture(_SHIP, "PNG"))
    (vault / "_attachments/characters/Vela2.jpg").write_bytes(_picture(_SHIP, "JPEG", quality=90))
    puts = _wire_push(monkeypatch, [], [], fail=(("POST", "/world/w1/person/e-1/file/url"), 500))
    images.run(["w1", "--vault", str(vault), "--push", "--execute"])
    out = capsys.readouterr().out
    assert "same picture" not in out
