# Starting and stopping the run sheet

Read this when the GM says yes to opening the run sheet. `gma table`
serves until it is stopped, so start it detached and keep the chat
free.

1. **Start.** `nohup` needs the full command, not the `gma`
   shorthand: `nohup python3 "<shared>/scripts/gma.py" table "<vault>"
   > "${TMPDIR:-/tmp}/run-sheet.log" 2>&1 & echo $!` (the vault path
   quoted: it may hold spaces). Note the pid
   it echoes. From prep, add `--session "<the Plan's path>"`, so the
   sheet opens the Plan just written and not an earlier session
   still in progress.
2. **Wait for it.** Read the log, for up to 30 s (it may save the PC
   sheets first), until it shows `Run sheet for <title>: http://...`
   or a refusal.
3. **Started.** Give the GM the link (the page opens by itself) and
   every other line the log printed, one line each: the `⚠`
   warnings, "Also in progress: ...", and "the sheet starts from the
   PC notes as they are", which means their latest sheet changes may
   be missing. Leave out its "Ctrl+C to stop." line: that is for a
   terminal, and the GM has none (step 5).
4. **Refused.** The log holds one line; pass it on and act on it:
   - "Port N is busy: the run sheet for ... (pid P) holds it": a
     sheet is already serving. If it is the session the GM wants,
     give them `http://127.0.0.1:N/` and note P as the pid (the one
     you started has exited); else start again with `--port
     <another>`.
   - "Port N is busy: something else holds it": start again with
     `--port <another>`.
   - "... is already running (pid P, port N: <link>)": give that
     link, and note P as the pid.
   - "... is in iCloud": the GM downloads that file (in Finder:
     Download Now), then you start again.
5. **Stop**, when the GM asks: `kill <pid>`, then run `kill -0
   <pid>` once a second until it fails (up to 10 s), so the sheet is
   gone. Then read the end of the log: "Could not save the sheet's
   state on the way out" means the last save failed, so tell the GM
   their latest changes may be lost. Only then say it has stopped.
   The sheet saves as it goes. If the pid is
   lost, start it again: the "already running" refusal names it.
   Never tell the GM to press Ctrl+C: the sheet runs in no terminal
   of theirs.
