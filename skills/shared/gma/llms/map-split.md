# gma map-split

Use it when a vault keeps its map pictures inside place or reference notes. It finds the embedded pictures that look like maps and files each as a map Document of its place, the way `gma map-new` does. Preview first and show the GM the rows; `--write` writes the notes.

- A picture counts as a map when two or more hold, one of them a word: its file name, alt text, the heading above it or the text on its line says map, plan, chart, deck, layout or plate (a bare "floor" does not count: "floor plan" does, through "plan"); the note is a Location; it is at least 2000 px on its long side; a twin of it with a GM, Keeper or players marker exists. A picture whose file name says scene or portrait is never a map.
- A picture in a gm-only block, a hidden section such as `## GM Notes`, in a note the players' site leaves out (`publish: false`, a stub section it drops, off the publish list), or with GM or Keeper in its name becomes a GM map. When that cannot be told, it is taken as the GM's; with no site to ask what players see, every map is filed as a GM map, with one WARNING (re-file one for players with `gma map-new`).
- A GM picture and a players' one with the same name apart from the marker become a pair.
- A players' map publishes only when the built player site already shows that very picture: it goes on the publish list. Any other players' map is filed with `publish: false`; tell the GM, who opens it up when the players should see it.
- A picture found in a Location is a map of that Location, and its embed line comes out of the Location (the place page lists its maps), unless a player page would lose the picture: then it stays, with a WARNING.
- A picture in two notes, or in a note that is not a Location, is filed once with a blank `map_of` and a WARNING row; set it by hand.

A picture a map note already shows is skipped, so a second run files nothing new. An emptied gm-only block is taken out with the embed. The pictures stay where they are. The notes are `canon_status: DRAFT`.

<!-- BEGIN GENERATED: gma map-split -->
File map pictures found inside notes as maps of their place.

```text
gma map-split <vault> [<NOTE> ...] [options]
```

| Argument | Value | Help |
|---|---|---|
| `<vault>` |  | the vault folder |
| `<NOTE>` |  | only these notes, by vault path (default: all) |
| `--write` |  | write the map notes and take the embeds out (default: preview) |

Example: `gma map-split "<vault>" --write`
<!-- END GENERATED -->
