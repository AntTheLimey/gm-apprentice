---
type: scene
chapter: "[[Chapter N - Title]]"
name: ""                 # optional: the name shown, when not the file name (empty: its first heading, else its file name)
status: planned          # planned | paused | played | dropped
played_in: []            # sessions, written by wrap-up
entities: []
hidden: []               # people here the players are not shown; the run sheet puts them up hidden (scene-package writes it)
locations: []
maps: []
handouts: []             # handout files for this scene, as [[file]] links
backdrop: ""             # the picture behind the scene, as a [[file]] link
no_picture: false        # true: the Stage's "No picture" was chosen, so no picture shows, however inherited; a place under places: may carry its own
made_at: prep            # prep | table (table: made during play)
places: {}               # a hub scene's per-place package: "[[Place]]": {entities, hidden, shown, maps, handouts, backdrop, no_picture}
tags: []
---

<!-- A scene is prep that lives with its chapter and is never published.
     The two lines below are prompts, not rules: keep what helps, delete
     the rest. -->

**Situation:** {what is going on when the PCs arrive, and what the people
here want}

**Starts it:** {the first thing that happens, so you can open the scene
cold}

<!-- gm-only -->

## GM Notes

{Hidden information, how this scene connects to the larger plot, things to
foreshadow.}

<!-- /gm-only -->
