"""mobrpg images — pull entity images from a mobRPG world into a vault.

mobRPG stores uploads per-entity in the detail response's `files[]` array
(type "Image", public S3 URLs) — the list endpoints omit it, so this walks
every entity detail. For each image it downloads to
`_attachments/<category>/<vault-basename><ext>` (category by kind: person ->
characters, organization -> factions, political/landfeature -> locations,
item -> items) and fills the vault file's `portrait: ""` frontmatter when the
entity is linked (its element_id appears in a vault `mobrpg:` node). Existing
attachments are never overwritten (a colliding name gets a " (mobRPG)" suffix)
and a non-empty portrait field is left alone — both cases are reported instead.
An upstream image whose bytes match a file the vault already holds for the note
(the colliding name, its " (mobRPG)" copy, the current portrait), or any image
under `_attachments/` whatever its name, is not saved again; it is counted as
unchanged (and wired to that file when the portrait is empty). That check downloads the image, except in a
dry run when a HEAD request gives a size none of those local files has: then the
bytes cannot match and nothing is downloaded.

The mobRPG element_id -> vault-file map comes from the vault's own `mobrpg:`
nodes (the single source of truth); there is no sidecar crosswalk.

World-level AI art lives separately at /world/{w}/generated/images and is
attached to no entity; it is listed at the end for manual placement.

Without --push it is GET-only against mobRPG and writes only the vault
(dry-run default, --execute to apply).

`--push` goes the other way (#185): each linked note's `portrait:` and body
image embeds are uploaded to its element through mobRPG's three-step upload
(POST .../file/url for a signed URL, PUT the bytes to it, PUT .../complete).
It is a direct write, so it needs write access to the element; there is no
suggestion-queue path for files yet. An image whose bytes already match one of
the element's files is skipped, so pushing is idempotent and never re-uploads
an image this command pulled down. When the bytes differ, the two pictures are
compared by appearance (both shrunk to a small grid; needs Pillow, the optional
`images` extra) and a re-saved copy of a picture already on the element is skipped as
"already there (same picture, different file)". mobRPG caps a non-admin at two files per
element; a push over the cap is reported, not attempted.

Body embeds are collected only from the player-visible part of the note — the
same split `sync` applies to prose before a push: vault-only H2 sections
(`## GM Notes` and the rest of `vault_only_sections`) are dropped, then any
`<!-- gm-only -->` fenced block is stripped. `portrait:` is always eligible (it
is never GM-only). This keeps a secret reference image out of the shared world
even when it resolves to a real `_attachments/` file.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import mimetypes
import os
import re
import sys
import urllib.parse
import urllib.request

from mobrpg import client
from mobrpg import md as _md
from mobrpg import section as _section
from mobrpg import vault as _vault
from mobrpg.commands import map_cmd

KINDS = ["person", "organization", "political", "landfeature", "item",
         "creature", "culture", "race"]
FOLDER = {"person": "characters", "organization": "factions",
          "political": "locations", "landfeature": "locations", "item": "items",
          "creature": "creatures", "culture": "heritages", "race": "heritages"}


_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _check_url(url: str) -> str:
    """Reject any image URL we are not willing to fetch.

    The URL comes from the world API, so it is attacker-controllable by whoever
    can edit the world. `urlopen` speaks `file:` (and `ftp:`) as happily as
    `https:`, so an unchecked URL turns `images --execute` into a local-file
    read or a probe of whatever the operator's machine can reach. Allow https
    everywhere, and http only against a loopback host so the dev/local
    environment preset still works. Credentials in the URL are always refused.
    """
    parts = urllib.parse.urlsplit(url)
    scheme, host = parts.scheme.lower(), (parts.hostname or "").lower()
    if parts.username or parts.password:
        raise ValueError(f"refusing image URL with embedded credentials: {url!r}")
    if scheme == "https" and host:
        return url
    if scheme == "http" and host in _LOCAL_HOSTS:
        return url
    raise ValueError(f"refusing non-https image URL: {url!r}")


def _download(url: str) -> bytes:
    """Fetch raw bytes from a URL. Factored out so tests can stub the network
    without ever hitting a live server."""
    with urllib.request.urlopen(_check_url(url), timeout=30) as resp:  # noqa: S310 - scheme checked
        return resp.read()


def _remote_size(url: str) -> int | None:
    """The image's size from a HEAD request, or None when the server does not say."""
    req = urllib.request.Request(_check_url(url), method="HEAD")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 - scheme checked
            return int(resp.headers.get("Content-Length"))
    except (OSError, ValueError, TypeError, http.client.HTTPException):
        return None


# What a failed fetch can raise: a refused URL, a socket or HTTP error, a cut-off body.
_FETCH_ERRORS = (ValueError, OSError, http.client.HTTPException)


_UNSAFE_NAME = re.compile(r'[\\/:*?"<>|\x00-\x1f]')


def _safe_component(name: str) -> str:
    """Reduce an untrusted string to one filename component.

    Separators, `..`, and characters that would break the quoted YAML the path
    is later written into are all removed, so the result can neither climb out
    of `_attachments/` nor terminate the `portrait: "..."` value early.
    """
    cleaned = _UNSAFE_NAME.sub("_", name).replace("..", "_").strip(" .")
    return cleaned or "unnamed"


def _safe_ext(ext: str) -> str:
    """Keep only a plain `.abc` extension carved off an untrusted URL."""
    return ext if re.fullmatch(r"\.[A-Za-z0-9]{1,8}", ext or "") else ".png"


def _within(root: str, path: str) -> bool:
    """True when `path` resolves inside `root`."""
    target = os.path.realpath(path)
    return target == root or target.startswith(root + os.sep)


def _node_paths(vault_dir: str) -> dict:
    """mobRPG element_id -> vault-relative path, read from the vault's own
    `mobrpg:` nodes (the single source of truth)."""
    return {nd["element_id"]: os.path.relpath(path, vault_dir)
            for path, _txt, nd in _vault.iter_linked_notes(vault_dir, map_cmd.MIRROR_FOLDERS)
            if nd.get("element_id")}


def _scan(world: str, token: str) -> tuple[list[dict], list[str], int]:
    """(every entity, across all kinds, that carries at least one Image file;
    the kinds skipped because their list endpoint was not JSON; how many
    entities could not be read)."""
    found, skipped, failed = [], [], 0
    for kind in KINDS:
        page = 0
        while True:
            try:
                r = client._request("GET", f"/world/{world}/{kind}", token=token,
                                     query={"page": page, "size": 50})
            except client.NotJsonError as e:
                print(f"  SKIPPED kind {kind} ({e.body}): {e.url}", file=sys.stderr)
                skipped.append(kind)
                break
            if not isinstance(r, dict):
                break
            for e in r.get("content", []):
                try:
                    d = client._request("GET", f"/world/{world}/{kind}/{e['id']}", token=token) or {}
                except client.ApiError as err:
                    print(f"  FAILED reading {kind} {e['id']}: HTTP {err.status}", file=sys.stderr)
                    failed += 1
                    continue
                imgs = [f for f in (d.get("files") or []) if f.get("type") == "Image"]
                if imgs:
                    found.append({"kind": kind, "id": e["id"], "name": d.get("name"),
                                  "images": [{"name": f.get("name"), "url": f.get("url")}
                                             for f in imgs]})
            total = (r.get("page") or {}).get("totalPages", 1)
            if page >= total - 1:
                break
            page += 1
    return found, skipped, failed


IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp"}
# mobRPG refuses a third file on an element for anyone but an admin.
FILE_CAP = 2
_EMBED = re.compile(r"!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]")
_PORTRAIT = re.compile(r'^portrait:\s*"?([^"\n]*?)"?\s*$', re.M)
# node element_kind -> API endpoint segment.
_KIND_EP = {"person": "person", "organization": "organization", "political": "political",
            "landfeature": "landfeature", "item": "item", "creature": "creature",
            "culture": "culture", "race": "race"}


def _attachment_index(vault_dir: str) -> dict:
    """lower-cased basename -> [vault paths] under _attachments/, for resolving a
    bare `portrait: Vela.png` or `![[Vela.png]]` the way Obsidian does."""
    idx: dict = {}
    root = os.path.join(vault_dir, "_attachments")
    for dirpath, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for f in files:
            idx.setdefault(f.lower(), []).append(os.path.join(dirpath, f))
    return idx


def _local_images(vault_dir: str, txt: str, index: dict,
                  vault_only: tuple = _section.DEFAULT_VAULT_ONLY) -> tuple[list[str], list[str]]:
    """(image files this note shows, references that didn't resolve to one file).
    The portrait first, then body embeds, each once. Only files inside the vault.

    `portrait:` is always eligible — it is never GM-only. Body embeds are
    collected only from the player-visible part of the body: the same split
    `sync`'s `_push_candidate` applies (`section.split_vault_only` to drop the
    vault-only H2 sections, then `md.strip_boilerplate` to drop `<!-- gm-only
    -->` fenced blocks). An embed the GM keeps secret under `## GM Notes` or a
    gm-only fence must never be uploaded to the shared world, even when it
    resolves to a real attachment."""
    refs = []
    m = _PORTRAIT.search(txt.split("\n---", 1)[0] if txt.startswith("---") else "")
    if m and m.group(1).strip():
        refs.append(m.group(1).strip())
    public_body = _section.split_vault_only(_vault.body_of(txt), vault_only)[0]
    public_body = _md.strip_boilerplate(public_body)
    refs += [r.strip() for r in _EMBED.findall(public_body)]
    root = os.path.realpath(vault_dir)
    found, unresolved = [], []
    for ref in refs:
        if os.path.splitext(ref)[1].lower() not in IMAGE_EXTS:
            continue
        direct = os.path.join(vault_dir, ref)
        hits = [direct] if os.path.isfile(direct) else index.get(os.path.basename(ref).lower(), [])
        if len(hits) != 1 or not _within(root, hits[0]):
            unresolved.append(ref)
            continue
        if hits[0] not in found:
            found.append(hits[0])
    return found, unresolved


def _read(path: str) -> bytes:
    with open(path, "rb") as fh:
        return fh.read()


def _portrait_files(vault_dir: str, txt: str, index: dict) -> list[str]:
    """The file a note's `portrait:` names, resolved the way `_local_images`
    does (vault-relative path, else a unique attachment basename); [] if none."""
    m = _PORTRAIT.search(txt.split("\n---", 1)[0] if txt.startswith("---") else "")
    ref = m.group(1).strip() if m else ""
    if not ref:
        return []
    direct = os.path.join(vault_dir, ref)
    hits = [direct] if os.path.isfile(direct) else index.get(os.path.basename(ref).lower(), [])
    return hits if len(hits) == 1 else []


def _sizes(index: dict, vault_root: str) -> dict:
    """size -> [paths] of every image the vault already holds under
    `_attachments/`, so an upstream picture can be checked against all of them
    (a copy kept under another name) by size first, bytes only on a size hit."""
    out: dict = {}
    for paths in index.values():
        for h in paths:
            if (os.path.splitext(h)[1].lower() in IMAGE_EXTS
                    and os.path.isfile(h) and _within(vault_root, h)):
                out.setdefault(os.path.getsize(h), []).append(h)
    return out


def _held_elsewhere(sizes: dict, data: bytes | None) -> str | None:
    """A file the vault already holds whose bytes are exactly `data`."""
    if data is None:
        return None
    return next((h for h in sorted(sizes.get(len(data), ())) if _read(h) == data), None)


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# A picture saved again (another format, a re-encode) keeps its look, not its bytes.
# Both are shrunk to this many pixels a side and compared. Only a re-encode may pass:
# a small edit (an eye patch, a scar line, a moon in another corner) must not.
_LOOK_SIDE = 64
_LOOK_MEAN = 0.01      # mean difference, as a share of full scale
_LOOK_MAX = 0.06       # the largest brightness difference in any one cell
_LOOK_RATIO = 0.005    # width/height ratio margin
_COLOUR_SIDE = 32      # the coarser grid colour is judged on: JPEG's edge smear averages out
_LOOK_COLOUR = 0.2     # the largest colour difference in any one coarse cell
_FINE_SIDE = 512       # the fine grid a small local edit (a marker on a big map) shows on: a 12 px
                       # mark on a 4096 px map fills over half of some 8 px cell wherever it lies
_LOOK_FINE = 0.15      # the largest brightness difference in any one fine cell


def _look(data: bytes):
    """`data` shrunk to a small RGB grid (transparency laid on white) as flat values, then
    that grid's brightness alone, a coarser RGB grid, and the width/height ratio."""
    from io import BytesIO
    from PIL import Image, ImageOps
    with Image.open(BytesIO(data)) as im:
        im.seek(0)
        # A phone photo is stored sideways with a tag saying so; compare it as it displays.
        rgba = ImageOps.exif_transpose(im).convert("RGBA")
        w, h = rgba.size
        flat = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        flat.alpha_composite(rgba)
        small = flat.convert("RGB").resize((_LOOK_SIDE, _LOOK_SIDE), Image.BOX)
        coarse = small.resize((_COLOUR_SIDE, _COLOUR_SIDE), Image.BOX)
        fine = flat.convert("L").resize((_FINE_SIDE, _FINE_SIDE), Image.BOX)
        return (list(small.tobytes()), list(small.convert("L").tobytes()),
                list(coarse.tobytes()), w / h, list(fine.tobytes()))


def look_distance(a: bytes, b: bytes) -> tuple[float, float, float, float, float]:
    """(ratio, mean, largest brightness, largest colour, largest fine-grid brightness
    difference) between two pictures' grids, the last four as shares of full scale. Raises when either file is not
    a picture Pillow can read."""
    (pa, la, ca, ra, fa), (pb, lb, cb, rb, fb) = _look(a), _look(b)
    diffs = [abs(x - y) / 255 for x, y in zip(pa, pb)]
    # The largest difference is taken on brightness alone: JPEG smears colour across
    # a sharp edge (chroma subsampling), which is not an edit to the picture.
    worst = max(abs(x - y) / 255 for x, y in zip(la, lb))
    # Colour is judged on the coarser grid, where a re-encode's smear averages out but a
    # recoloured mark does not.
    colour = max(abs(x - y) / 255 for x, y in zip(ca, cb))
    # A small mark on a big picture vanishes in the 64-cell grid; on the fine grid it fills
    # most of a cell, while a re-encode's noise still averages out.
    fine = max(abs(x - y) / 255 for x, y in zip(fa, fb))
    return abs(ra - rb) / max(ra, rb), sum(diffs) / len(diffs), worst, colour, fine


def _animated(data: bytes) -> bool:
    """Whether `data` is an animation (more than one frame). Raises when Pillow cannot read it."""
    from io import BytesIO
    from PIL import Image
    with Image.open(BytesIO(data)) as im:
        return bool(getattr(im, "is_animated", False)) or getattr(im, "n_frames", 1) > 1


def same_picture(a: bytes, b: bytes) -> bool | None:
    """True when two different files show the same picture (#1020): only a re-save
    passes. An animation is never the same picture as a different file: the look is
    the first frame's alone, and the other frames may differ. None when that could not be judged: Pillow is not installed
    (`pip install "mobrpg-cli[images]"`) or a file is not a readable picture."""
    try:
        if _animated(a) or _animated(b):
            return False
        ratio, mean, worst, colour, fine = look_distance(a, b)
    except Exception:  # noqa: BLE001 - ImportError, or a different error per broken format
        return None
    return (ratio <= _LOOK_RATIO and mean <= _LOOK_MEAN and worst <= _LOOK_MAX
            and colour <= _LOOK_COLOUR and fine <= _LOOK_FINE)


def _put(url: str, data: bytes, content_type: str, meta: dict) -> None:
    """PUT the bytes to the signed URL, with the headers the signature covers."""
    req = urllib.request.Request(_check_url(url), data=data, method="PUT")
    req.add_header("Content-Type", content_type)
    for k, v in (meta or {}).items():
        req.add_header(f"x-amz-meta-{k}", str(v))
    with urllib.request.urlopen(req, timeout=120) as resp:  # noqa: S310 - scheme checked
        if resp.status >= 300:
            raise client.ApiError(resp.status, "", "signed upload URL")


def _upload(world: str, kind_ep: str, eid: str, path: str, token: str) -> dict:
    """mobRPG's three-step element file upload. Returns the attached file."""
    with open(path, "rb") as fh:
        data = fh.read()
    ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
    base = f"/world/{world}/{kind_ep}/{eid}/file/url"
    signed = client._request("POST", base, token=token, body={
        "fileName": os.path.basename(path), "contentType": ctype,
        "contentLength": len(data)}) or {}
    if not isinstance(signed, dict) or not signed.get("signedUrl") or not signed.get("key"):
        raise ValueError("mobRPG returned no upload URL for this file")
    _put(signed["signedUrl"], data, signed.get("contentType") or ctype,
         signed.get("metaData") or {})
    return client._request("PUT", f"{base}/complete", token=token,
                           body={"key": signed["key"]}) or {}


def run_push(args, token: str) -> int:
    vault_dir = os.path.expanduser(args.vault)
    index = _attachment_index(vault_dir)
    vault_only = _vault.vault_only_sections(vault_dir)
    uploaded = present = capped = denied = failed = unjudged = 0
    for path, txt, nd in _vault.iter_linked_notes(vault_dir, map_cmd.MIRROR_FOLDERS):
        name = os.path.splitext(os.path.basename(path))[0].replace("_", " ")
        if args.only and args.only.lower() not in name.lower():
            continue
        images, unresolved = _local_images(vault_dir, txt, index, vault_only)
        for ref in unresolved:
            print(f"  not found (or more than one match) under _attachments/: {name} -> {ref}")
        if not images:
            continue
        kind_ep = _KIND_EP.get(str(nd.get("element_kind") or "").lower())
        if not kind_ep:
            print(f"  SKIPPED (unknown element kind {nd.get('element_kind')!r}): {name}")
            continue
        eid = nd["element_id"]
        try:
            detail = client._request("GET", f"/world/{args.world}/{kind_ep}/{eid}", token=token) or {}
        except client.ApiError as e:
            print(f"  FAILED reading the element: {name}: HTTP {e.status}", file=sys.stderr)
            failed += 1
            continue
        files = detail.get("files") or []
        remote = set()
        remote_pictures: list[bytes] = []
        for f in files:
            if f.get("type") == "Image" and f.get("url"):
                try:
                    data = _download(f["url"])
                    remote.add(_sha(data))
                    remote_pictures.append(data)
                except _FETCH_ERRORS as e:
                    print(f"  could not read an existing image on {name} ({e}); "
                          "it can't be compared", file=sys.stderr)
        count = len(files)
        for img in images:
            rel = os.path.relpath(img, vault_dir)
            with open(img, "rb") as fh:
                local_bytes = fh.read()
            local_sha = _sha(local_bytes)
            if local_sha in remote:
                present += 1
                continue
            looks = [same_picture(local_bytes, held) for held in remote_pictures]
            if any(looks):
                present += 1
                print(f"  already there (same picture, different file): {name} <- {rel}")
                continue
            if None in looks:
                unjudged += 1
            if count >= FILE_CAP:
                capped += 1
                print(f"  NOT PUSHED (element already has {count} files, mobRPG's limit "
                      f"for non-admins): {name} <- {rel}")
                continue
            if not args.execute:
                print(f"  would upload: {name} <- {rel}")
                uploaded += 1
                count += 1
                remote.add(local_sha)
                remote_pictures.append(local_bytes)
                continue
            try:
                _upload(args.world, kind_ep, eid, img, token)
            except client.ApiError as e:
                if e.status in (401, 403, 404):
                    denied += 1
                    print(f"  NOT PUSHED (HTTP {e.status}: you need write access to this "
                          f"element; ask the world owner to upload it): {name} <- {rel}")
                else:
                    failed += 1
                    print(f"  FAILED (HTTP {e.status}): {name} <- {rel}", file=sys.stderr)
                continue
            except _FETCH_ERRORS as e:
                failed += 1
                print(f"  FAILED ({e}): {name} <- {rel}", file=sys.stderr)
                continue
            uploaded += 1
            count += 1
            remote.add(local_sha)
            remote_pictures.append(local_bytes)
            print(f"  uploaded: {name} <- {rel}")
    print(f"{'uploaded' if args.execute else 'would upload'}: {uploaded}, "
          f"already there: {present}, over the file cap: {capped}, "
          f"no write access: {denied}, failed: {failed}")
    if unjudged:
        print(f"  NOTE: {unjudged} picture(s) differ in bytes from one the element holds and "
              f"could not be compared by appearance (Pillow is missing, or a file is not a "
              f"readable picture); install it with `pip install \"mobrpg-cli[images]\"` "
              f"to skip copies of a picture already there")
    if not args.execute:
        print("dry-run — pass --execute to upload")
    return 1 if failed or denied else 0


def run(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(
        prog="mobrpg images",
        description="Pull entity images from a mobRPG world into the vault's "
                    "_attachments/ folders and fill empty portrait: fields, or "
                    "with --push, upload the vault's images to their elements.")
    ap.add_argument("world", help="mobRPG worldId")
    ap.add_argument("--vault", required=True, help="vault root path")
    ap.add_argument("--execute", action="store_true",
                     help="download and write files, or upload with --push (default: dry-run)")
    ap.add_argument("--push", action="store_true",
                    help="upload each linked note's portrait and image embeds to its "
                         "element (needs write access to the element)")
    ap.add_argument("--only", default="",
                    help="with --push: only notes whose name contains this text")
    args = ap.parse_args(argv)
    if args.only and not args.push:
        ap.error("--only needs --push")

    vault_dir = os.path.expanduser(args.vault)
    try:
        token = client.get_access_token()
    except client.ApiError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1

    if args.push:
        return run_push(args, token)

    id_to_path = _node_paths(vault_dir)

    try:
        found, skipped, failed = _scan(args.world, token)
    except client.ApiError as e:
        print(f"ERROR: could not list the world ({e.url}): HTTP {e.status}", file=sys.stderr)
        return 1
    if len(skipped) == len(KINDS):
        print("ERROR: every kind's list endpoint answered with something other than "
              "JSON (a login page or the wrong host?); nothing was scanned",
              file=sys.stderr)
        return 1
    note = f", {len(skipped)} kind skipped" if len(skipped) == 1 else (
        f", {len(skipped)} kinds skipped" if skipped else "")
    if skipped:
        note += f" ({', '.join(skipped)})"
    print(f"{len(found)} entities with images{note}")
    wired = occupied = saved = unchanged = 0
    index = _attachment_index(vault_dir)
    vault_root = os.path.realpath(vault_dir)
    sizes = _sizes(index, vault_root)
    for ent in found:
        vp = id_to_path.get(ent["id"])
        # For an unlinked entity the stem is the API-supplied name, and the
        # extension is carved off the API-supplied URL — both untrusted. Reduce
        # each to a single safe filename component before it reaches a path or
        # a quoted YAML value.
        base = _safe_component(
            os.path.splitext(os.path.basename(vp))[0] if vp else ent["name"])
        folder = FOLDER[ent["kind"]]
        attach_root = os.path.realpath(os.path.join(vault_dir, "_attachments"))
        full = os.path.join(vault_dir, vp) if vp else None
        try:
            text = open(full, encoding="utf-8").read() if full else ""
        except (OSError, UnicodeDecodeError) as e:
            print(f"  could not read the note for {ent['name']} ({e}); skipped",
                  file=sys.stderr)
            failed += 1
            continue
        for i, img in enumerate(ent["images"]):
            ext = _safe_ext(os.path.splitext(img["url"].split("?")[0])[1])
            stem = f"{base}{'' if i == 0 else f' {i + 1}'}"
            dest = os.path.join(vault_dir, "_attachments", folder, f"{stem}{ext}")
            beside = os.path.join(vault_dir, "_attachments", folder, f"{stem} (mobRPG){ext}")
            first = bool(vp) and i == 0
            has_portrait = first and bool(
                re.search(r'^portrait:\s*"[^"]+"\s*$', text, flags=re.M))
            data = match = None
            differs = False
            comparing = False
            # Something of this note's may already hold the image: compare the
            # upstream bytes with the file in the way, its earlier " (mobRPG)"
            # copy and the current portrait (anywhere in the vault; this only
            # reads) before writing a second copy.
            try:
                if os.path.exists(dest) or has_portrait:
                    comparing = True
                    portrait = _portrait_files(vault_dir, text, index) if has_portrait else []
                    readable = lambda h: os.path.isfile(h) and _within(vault_root, h)  # noqa: E731
                    held = [h for h in (*portrait, dest, beside) if readable(h)]
                    size = None if args.execute else _remote_size(img["url"])
                    # A dry run writes nothing, so a picture whose size no local
                    # file has needs no download: its bytes cannot match.
                    if (size is None or sizes.get(size)
                            or any(os.path.getsize(h) == size for h in held)):
                        data = _download(img["url"])
                    on_portrait = next((h for h in portrait if readable(h) and _read(h) == data), None)
                    match = on_portrait or next(
                        (h for h in (dest, beside) if readable(h) and _read(h) == data), None)
                    match = match or _held_elsewhere(sizes, data)
                    differs = has_portrait and not on_portrait
                    if match:
                        dest = match
                    elif os.path.exists(dest):
                        dest = beside
                elif args.execute:
                    data = _download(img["url"])
                    match = _held_elsewhere(sizes, data)
                    dest = match or dest
                elif sizes:
                    # nothing of this note's is in the way, but the vault may
                    # hold the picture under another name: a size that no
                    # attachment has cannot match, so only then (or when the
                    # server gives no size) is it fetched
                    comparing = True
                    size = _remote_size(img["url"])
                    if size is None or sizes.get(size):
                        data = _download(img["url"])
                        match = _held_elsewhere(sizes, data)
                        dest = match or dest
            except _FETCH_ERRORS as e:
                what = ("could not compare {} with the upstream image" if comparing
                        else "could not download the image for {}")
                print(f"  {what.format(ent['name'])} ({e}); skipped", file=sys.stderr)
                failed += 1
                continue
            if not _within(attach_root, dest) and not (match and _within(vault_root, dest)):
                print(f"  SKIPPED (path escapes _attachments): {ent['name']}",
                      file=sys.stderr)
                continue
            rel = os.path.relpath(dest, vault_dir).replace(os.sep, "/")
            if args.execute and not os.path.exists(dest):
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with open(dest, "wb") as fh:
                    fh.write(data)
                sizes.setdefault(len(data), []).append(dest)
            if not first:
                if match:
                    unchanged += 1
                    continue
                saved += 1
                print(f"  saved only ({'no vault file' if not vp else 'extra image'}): "
                      f"{ent['name']} -> {rel}")
                continue
            if re.search(r'^portrait:\s*""\s*$', text, flags=re.M):
                if args.execute:
                    value = json.dumps(rel, ensure_ascii=False)   # a YAML string
                    text = re.sub(r'^portrait:\s*""\s*$', lambda _m: f"portrait: {value}",
                                  text, count=1, flags=re.M)
                    open(full, "w", encoding="utf-8").write(text)
                wired += 1
            elif has_portrait:
                if differs and not match:
                    # only a copy this run is about to write is news; one already
                    # in the vault that equals upstream is settled
                    occupied += 1
                    print(f"  portrait already set, upstream image differs from the "
                          f"current portrait, saved beside it: {ent['name']} -> {rel}")
                else:
                    unchanged += 1
    print(f"{'wired' if args.execute else 'would wire'}: {wired}, "
          f"occupied: {occupied}, unchanged: {unchanged}, saved-only: {saved}, "
          f"failed: {failed}")

    try:
        gen = client._request("GET", f"/world/{args.world}/generated/images", token=token) or {}
    except client.NotJsonError:
        # a world with none can answer with the HTML shell, as `race` does
        print("  no generated images listed (the endpoint did not answer with JSON)",
              file=sys.stderr)
        gen = {}
    except client.ApiError as e:
        print(f"ERROR: could not list the world's generated images "
              f"({e.url}): {e.body or 'HTTP ' + str(e.status)}", file=sys.stderr)
        return 1
    for g in gen.get("content", []) if isinstance(gen, dict) else []:
        print(f"world-level generated image (attach by hand): {g.get('url')}")
    if not args.execute:
        print("dry-run — pass --execute to download and wire")
    return 1 if failed else 0
