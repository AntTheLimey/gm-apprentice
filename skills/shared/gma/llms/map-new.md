# gma map-new

Use it when the GM hands over a map picture for a place. It needs the vault, a Location (or the Campaign Overview, for a world map) and at least one picture. Preview first and show the GM the rows; `--write` copies the pictures into `_attachments/documents/` and files the notes in the vault's Documents folder.

- `--player` alone files the players' map.
- `--player` with `--gm` files a players' map and its GM twin; add `--overlay` when the GM picture is a see-through layer over the players' one (it must be the same pixel size, or the command refuses).
- `--gm` alone files a GM-only map.
- An `.html` picture makes an interactive map.

Both notes are `canon_status: DRAFT`, as the template has it; the GM raises them to CANON when the map is settled.

<!-- BEGIN GENERATED: gma map-new -->
File a map for a place: player picture, GM twin or overlay.

```text
gma map-new <vault> --of PLACE [options]
```

| Argument | Value | Help |
|---|---|---|
| `<vault>` |  | the vault folder |
| `--of` | `PLACE` | the place the map shows: a Location or the Campaign Overview, by name, link or path |
| `--player` | `FILE` | the players' picture (PNG, JPEG, WebP, GIF, SVG or an interactive .html) |
| `--gm` | `FILE` | the GM's picture: its own twin of the map, or with --overlay a see-through layer over --player |
| `--overlay` |  | the GM picture is a see-through layer the same pixel size as --player |
| `--name` | `NAME` | the map's name (default: the place's name and "Map") |
| `--write` |  | write the notes and copy the pictures (default: preview) |

Example: `gma map-new "<vault>" --of "Harrow Quay" --player quay.png --gm quay-gm.png --overlay --write`
<!-- END GENERATED -->
