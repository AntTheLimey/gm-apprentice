# Troubleshooting — Common Build Failures

This file covers the most common failure modes GMs encounter
when building or maintaining a campaign site. For each, it
describes the symptom, the likely cause, how to diagnose it,
and how to fix it.

Always run the build with a fresh terminal before diagnosing.
Many "failures" are stale state from a previous aborted run.

**Run `gma publish doctor --site --config <dir>/vault.config.json` first.**
It audits the vault the way the build sees it and prints a fix for every
finding. Every `settings` command below is short for `gma publish
settings … --config <dir>/vault.config.json`. For one file that should be on the site and is not, `gma publish
explain "<vault-relative path>"` prints the exact chain the build walked
and its verdict. The failure modes below name which finding code each
one is and give the deeper why.

Some of its codes are faults in the notes, not in the build (the
Site Faults check, `campaign-qa/references/checks/site-faults.md`,
lists every one). The build prints one closing warning for each, ending "campaign-qa's
Site Faults check fixes these". Hand those to campaign-qa
(`campaign-qa/references/checks/site-faults.md`); do not fix them here.

---

## Failure 1: "Portraits not showing"

### Symptom

Character or NPC pages load, but the portrait image area is empty
or shows a broken image icon.

### Cause

One of two things:

- `vault.attachments` does not name the folder that holds the
  vault's images.
- The portrait file referenced in the entity's frontmatter does
  not exist at the expected path.

### Diagnosis steps

Run `gma publish doctor --site --config <dir>/vault.config.json`. A
`PORTRAIT_MISSING` row names the entity and the portrait filename it
expected inside the attachments folder (`settings get
vault.attachments`) — the fix line says whether to add the file
or correct the `portrait:` value.

### Fix

- If the folder is wrong: `settings set
  vault.attachments=<folder>`.
- If the image file is missing: add the image to the vault, or
  remove the `portrait` field from the entity's frontmatter
  (the page will render cleanly without it).
- If the filename casing is wrong: rename the file or update the
  frontmatter to match exactly.

After fixing, run `npm run build` and check the page again.

---

## Failure 2: "Build crashed"

### Symptom

Running `npm run build` exits with an error. The terminal shows
a stack trace or an error message before the build completes.

### Cause

Usually one of:

- `vault.config.json` has a syntax error (missing comma, unclosed
  bracket, stray quote)
- The `vaultPath` in the config points to a folder that does not
  exist or that the current user cannot read
- A vault file has malformed YAML in its frontmatter block
- The build says `build stopped: the settings have a fault…`
- Node.js version is below 22

### Diagnosis steps

1. Read the error message. If it says "Unexpected token" or
   "SyntaxError" near a JSON file, the config is malformed.
2. If it says "ENOENT" (no such file or directory), the
   `vaultPath` is wrong.
3. If it names a specific vault file, that file's frontmatter
   has bad YAML.
4. Run `node --version` — if it prints a version below 22,
   that is the cause.

### Fix

**Config syntax error:**
Open `vault.config.json` and look for the problem near the line
number the error mentions. Common mistakes:
- Missing comma between two fields
- A Windows path using single backslashes: use `/` instead
- A trailing comma after the last field in an object

Use a JSON validator (search "JSON validator" online) if unsure.

**Wrong vaultPath:**
Update `vaultPath` in `vault.config.json` to the correct absolute
path to your vault. On Windows, use forward slashes:
```json
"vaultPath": "C:/CampaignVaults/MyVault"
```

**Malformed vault YAML:**
Open the file named in the error. Look for the frontmatter block
between the `---` markers at the top. Common YAML mistakes:
- A colon in a value without quotes: `title: Chapter: One`
  should be `title: "Chapter: One"`
- Inconsistent indentation under a list item
- A tab character instead of spaces

**A setting stopped the build:**
`configuration.md` § Settings, "When a setting stops the build".

**Node version too low:**
Install the current Node LTS from https://nodejs.org and restart your
terminal.

---

## Failure 3: "Page is missing"

### Symptom

An entity (a character, location, faction, etc.) exists in the
vault but does not appear anywhere on the built site.

### Cause

One of:

- The entity's vault folder is not in `player_site.folder_map`
- The entity's vault folder is in `player_site.hide.folders`
- The entity's markdown file does not have a `type` frontmatter
  field
- The file's frontmatter is not valid YAML, most often a key written
  twice or an unquoted value with a colon in it (`role: a: b`). The
  build skips the file, names it in a closing `WARNING: the build
  skipped …` line, and still exits 0

### Diagnosis steps

For one entity, run `gma publish explain "<vault-relative path>"` — it
prints the folder's place in the folder map (or lack of one), the file's
`type:` status, and the build's verdict in one shot. Vault-wide, `gma publish doctor --site --config <dir>/vault.config.json` reports the same
causes: `FOLDER_UNMAPPED` (a folder with typed pages inside that will
not publish), `FILE_UNTYPED` (no `type:` in frontmatter, so the file
never publishes) and `FILE_UNPARSEABLE` (frontmatter the build cannot
parse, with the parser's message). `gma vault-check <vault> frontmatter`
lists the unparseable files too.

### Fix

**Folder not in the folder map:**
`settings get player_site.folder_map`, then `settings set` the map whole
with the folder and a URL slug added. For creatures kept in a folder
called `Bestiary`:
```bash
gma publish settings set 'player_site.folder_map={<existing entries>,"Bestiary":"creatures"}' --config <dir>/vault.config.json
```

**Folder hidden (`player_site.hide.folders`):**
On the GM's yes, `settings remove player_site.hide.folders <folder>`,
or move the entity to a different folder. A note under `_midwife/`,
`_QA/` or `_inbox/` is the plugin's own working paper and never
publishes, whatever the list holds: move it into the campaign's
folders to publish it.

**Missing type field:**
Add `type: npc` (or the appropriate type) to the entity's
frontmatter. See `schema-reference.md` for the list of known types.
For a working note that should never publish, add `publish: false`
instead; `manifest never-publish --untyped` previews every such note
and `--write` marks them with `publish: false` and `keep_hidden: true`, the pin a wrap-up reveal never clears (a root `AGENTS.md`/`CLAUDE.md` is skipped).

**Frontmatter that cannot be parsed:**
Fix the YAML near the line the message names; for an unclosed quote
the parser names the end of the block, not the line with the quote.
Quote a value that holds a colon (`role: "a: b"`). For a key written
twice, keep one; if the two values differ, ask the GM which is right.
Then rebuild.

---

## Failure 4: "Links are broken"

### Symptom

A link on a page either goes to a 404 page or points to the
wrong entity.

### Cause

Wiki-link resolution is case-sensitive and matches the exact
title of the target note. If the `[[wiki-link]]` text in a vault
file does not match the target file's title or its `aliases`
frontmatter exactly, the link will not resolve.

### Diagnosis steps

Run `gma publish doctor --site --config <dir>/vault.config.json`. A
`LINK_UNRESOLVED` row names the page and the `[[target]]` that matches no
note — its fix line already suggests the nearest real page
name when one is close enough to be the likely typo.

A link to a note that exists but has no page is not a broken link and
is not listed here. The site prints its name as plain words, and the
audit lists the note once as `NAMED_NO_PAGE`, with the pages that name
it. campaign-qa's Site Faults check gives the note a page with its
secrets hidden, or records that it stays hidden.

### Fix

**Link text is wrong:**
Update the `[[wiki-link]]` in the source file to match the
target file's filename exactly.

**Target file is known by another name:**
Rename the target file to match what the links use (with
`gma relink <vault> <old path> <new name>`
for a dry run, then again with `--apply` after the GM's yes, so no link
breaks), or add the alternate spelling to the target file's `aliases` list:
```yaml
aliases:
  - The Crimson Duke
  - Duke Maedalor
```

**File has been renamed:**
If the vault file was renamed without its links, rename it back, then
rename it with
`gma relink <vault> <old path> <new name>`
(a dry run), then again with `--apply` after the GM's yes. It rewrites
every link to it.

---

## Failure 5: "npm: command not found" or "npx: command not found"

### Symptom

Running `npm run build` or `npx gm-apprentice-publish` produces
"command not found" or a similar error.

### Cause

Node.js is not installed, or it was installed but is not on
the system PATH.

### Fix

1. Install the current Node.js LTS from https://nodejs.org
2. Close and reopen your terminal
3. Run `node --version` to confirm it is installed
4. Run `npm --version` to confirm npm is available

On macOS, if you used a package manager like Homebrew or nvm,
check that it added Node to your PATH (the installer should
prompt you to do this).

---

## Failure 6: Build succeeds but site shows old content

### Symptom

`npm run build` completes without errors, but the live site
still shows outdated content after pushing.

### Cause

The `docs/` folder was built, but either:
- The changes were not committed and pushed, or
- GitHub Pages has not finished redeploying yet

### Fix

1. Run `git status` in the site directory. If `docs/` appears
   as modified or untracked, stage and commit it:
   ```bash
   git add docs/
   git commit -m "Rebuild site"
   git push
   ```
2. Go to your repository on GitHub and click the **Actions** tab.
   Wait for the Pages deployment workflow to show a green
   checkmark. This usually takes one to two minutes.
3. If the Actions tab shows a failure, the deployment failed on
   GitHub's side. Check the log for details.

---

## Failure 7: Build uses old templates or missing features

### Symptom

The build completes without errors, but the output does not
reflect recent plugin updates. Pages may use old templates,
missing layout improvements, or lack new features that should
be available.

### Cause

The site repo's `package.json` still points at an old version
of the `gm-apprentice-publish` package in the plugin cache. When
the plugin updates (new version installed), the cache path changes
but existing site repos keep their old `file:` dependency, so
builds continue using the stale code.

This can also happen if the dependency was set to `"latest"` —
npm resolves that to whatever version is already installed locally,
which may be outdated.

The build tool detects this itself: at the start of a build it
compares the version it is running as against the newest version
installed in the plugin cache, and prints a **version-drift
warning** naming the exact `file:` path to switch to. If you see
that warning, this is the failure — follow the fix below.

### Diagnosis steps

Run `gma publish doctor --site --config <dir>/vault.config.json`. A
`VERSION_DRIFT` row names the version the site is pinned to, the newest
version installed in the plugin cache, and the fix (`gma publish
update-pin`).

### Fix

Run the routine update workflow ("update my site"). Step 2 of
that workflow automatically detects version mismatches and updates
the dependency.

To fix manually:

1. Update the `file:` path in the site repo's `package.json` to
   point at the current plugin cache version.
2. Run `npm install` in the site repo directory to pull in the
   updated package.
3. Rebuild with `npm run build`.

---

## Failure 8: "Cannot find module" / missing runtime dependencies

### Symptom

`npm run build` fails immediately with either:

- `Error: Cannot find module 'gray-matter'` (or `lunr`,
  `markdown-it`), or
- `Error: gm-apprentice-publish is missing runtime dependencies:
  ...`

The CLI already prints the diagnosis and the fix — run the printed fix.

---

## Failure 9: Session recap and Story page are empty

### Symptom

The build succeeds, but the landing "Latest Session" recap, the Story
So Far contents page, and the "NPCs/Locations in Play" widgets are all
empty — even though `session-wrapup` ran and wrap-up files exist.

### Cause

Recap surfacing keys off *published* `type: session` and `type: chapter`
pages. The wrap-up (`type: session_wrap`) supplies the recap text and is folded into the
session's Story page (it keeps its own page only when none takes it), but it only surfaces
when its paired session index — and for the Story So Far, its chapter
note, with a status other than `planned` — are published too. Two common breakdowns:

1. The vault's `Chapters/` folder is missing from `player_site.folder_map`,
   so every chapter, session, scene, and wrap-up file is skipped. Builds from tool 1.6.0 print a
   `scanner: skipping "<dir>" — not in player_site.folder_map` warning; older builds
   skip silently. (Scaffolds from 1.6.0 include the mapping by default.)
2. The session index or chapter page exists but is unpublished — held
   back by the manifest, `DRAFT` status, or player-mode auto-exclusion.

### Diagnosis steps

Run `gma publish doctor --site --config <dir>/vault.config.json`. A
`RECAP_INCOMPLETE` row names the wrap-up file and which of "a published
session with status played, wrap-up or reviewed" or "a published chapter
page" is
missing — exactly the two breakdowns above.

### Fix

Add the missing folder to `player_site.folder_map`, publish the session index and its
chapter note alongside the wrap-up, and rebuild. To show a
recap, the session index (`type: session`) and the wrap-up
(`type: session_wrap`) must publish; the Story So Far also needs its
chapter note (`type: chapter`, not `planned`). Players see only the
chapter's Teaser or recap, on its Story page.

---

## Getting more information from the build

If none of the above explains the problem, run the build and
capture the full output:

```bash
npm run build 2>&1 | tee build-log.txt
```

**On Windows (PowerShell):**
```powershell
npm run build 2>&1 | Tee-Object -FilePath build-log.txt
```

Share the contents of `build-log.txt`. The build log includes
per-page processing notes, skipped files, and any per-page errors
that did not abort the full build.
