# gma table

Use it at the table, before play, to run tonight's session from the run sheet: a page on this computer (127.0.0.1, port 4322; with `--lan` also the home network, so a second GM opens it at the address it prints) that holds the Plan, the cast and the notes, and keeps the Table Log as the GM clicks. It needs node. It picks the session in progress, else the earliest open one (a Plan and no Wrap-Up), and names any other in progress. It passes the active PCs as the party, then serves until Ctrl+C. A missing Table Log is filed on the first thing that happens at the table (a value set, a point landed, a log line), not on open, so a look before game night leaves nothing; the session is then in play, and only wrap-up marks it played. A busy port or a wrapped-up session stops it with a plain line and files nothing. `gma publish table` is the same command. Session-play still writes the Play Notes beside it.

<!-- BEGIN GENERATED: gma table -->
Run tonight's session from the run sheet: a live page on this computer.

```text
gma table <vault> [options]
```

| Argument | Value | Help |
|---|---|---|
| `<vault>` |  | the campaign vault |
| `--session` | `SESSION` | the session to run: an index stem or path, a Plan path, or a name; none picks the one in progress, else the next open one |
| `--port` | `PORT` | the port on this computer (default 4322) |
| `--lan` |  | also serve it to the home network, so another computer there opens it at the address printed at start |
| `--no-open` |  | do not open the page in the browser |
| `--no-flush` |  | do not flush the PCs' live sheets first |

Example: `gma table <vault>`
<!-- END GENERATED -->
