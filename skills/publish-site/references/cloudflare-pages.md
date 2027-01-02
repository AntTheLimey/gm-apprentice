# Cloudflare Pages — Setup and Deploy

This guide covers publishing a campaign site to **Cloudflare Pages**
instead of GitHub Pages. It is written for non-technical GMs — every
step is spelled out.

Cloudflare Pages is a free static-site host, like GitHub Pages. Pick it
if you want Cloudflare's features (fast global CDN, easy custom domains,
image optimization). The generated site is identical either way — only
where it's hosted and how it's deployed changes.

**You still build the site the same way** (`npm run build`). The only
difference is the final step: instead of `git push`, you run one
`wrangler` command to upload the built `docs/` folder.

---

## What you need first

1. A **free Cloudflare account** — sign up at https://dash.cloudflare.com/sign-up
2. **Node 22.21 or later** (same as for building the site).
3. `wrangler`, Cloudflare's command-line tool — you do **not** need to
   install it; every command below runs it with `npx wrangler@4`, which
   fetches it on demand. The `@4` pins the major version so a future
   wrangler release can't silently change the deploy behaviour; you can
   drop it once you've installed a specific version yourself.

---

## Step 1: Create an API token

An API token lets the deploy command publish on your behalf without a
browser login each time. Create one scoped to **only** what publishing
needs — nothing more.

These are Cloudflare's screens as of November 2026. The GM-facing
walkthrough with screenshots is
https://gmapprentice.com/tutorials/set-up-cloudflare/.

1. Open https://dash.cloudflare.com/profile/api-tokens (in the dashboard:
   **User settings → API credentials → API tokens**).
2. Click **Create token**.
3. In **Token name**, type a name such as `gm-apprentice-publish`.
4. Under **Policies**, click **Start from scratch**, then **Start with an
   Account policy**. The policy opens with **Include · All accounts**; a
   GM with more than one Cloudflare account picks the one for their
   campaign sites there.
5. In the permission search box, type `Cloudflare Pages`, then tick
   **Edit** on the **Cloudflare Pages** row.
6. Leave **Token expiration** at **No expiration** and click **Continue
   to summary**.
7. Check the summary lists **Cloudflare Pages: Edit** (and **Workers KV
   Storage: Edit** if added below), then click **Create Token**.
8. **Copy the token now**, and nothing around it: a stray quotation mark
   makes the setup refuse it. Cloudflare shows it only once. If you lose
   it, delete it and make a new one.

> **One optional tick now saves a trip later.** If you think you might
> ever want the live status bar or the at-table change-request inbox, at
> step 5 also type `Workers KV` in the search box and tick **Edit** on the
> **Workers KV Storage** row, and you'll never need to touch this token
> again. If you only want a plain shareable site, **Cloudflare Pages:
> Edit** is all you need.

Keeping the token to just "Cloudflare Pages: Edit" means that even if it
leaked, it could only touch your Pages sites — not billing, DNS, or
anything else.

---

## Step 2: Save the token in your own terminal

**Never ask for the token in the chat.** Anything pasted there goes to the
model provider and into the session transcript. The token goes from
Cloudflare to the GM's own terminal window, and from there to their
computer only.

1. Run `gma publish doctor --set-cloudflare-creds` yourself, from any
   folder. With no one to type into it, it saves nothing and prints the
   line for the GM's own terminal: `node`, the publish tool's full path
   in quotes, then `doctor --set-cloudflare-creds`. It runs as it is in
   any terminal, on a Mac, Linux or Windows.

2. Hand the GM that line exactly as it printed, and tell them:
   - Open a terminal window: Terminal on a Mac, PowerShell or Windows
     Terminal on Windows, any terminal on Linux.
   - Paste the line and press Enter.
   - When it asks, paste the token and press Enter. Nothing shows as
     you paste: that is on purpose.

It then:

- **saves the token** to the right place for your computer
  automatically — zsh, bash, or Windows; you don't need to know which,
- **works out your Account ID from Cloudflare** and saves that too (this
  is why you're never sent hunting for it), and
- **confirms it worked**, all **without ever printing your token back**.

**On Windows**, it ends by asking the GM to close and reopen the app
their assistant runs in, and any terminal windows: programs that were
already open do not see a saved variable until they start again. Until
then, `doctor` reports wrangler as not authenticated.

**If the GM pastes a token into the chat anyway**, don't use it. Tell them
it is now in the chat's record, so they should delete that token in
Cloudflare's API tokens page, create a new one (Step 1), and run the line
above.

> **The old foot-gun is gone.** This guide used to warn that credentials
> put in `~/.zshrc` instead of `~/.zshenv` were the **#1 reason a deploy
> fails** ("not authenticated" even though the token is set) — because
> `~/.zshrc` is only read by *interactive* terminal windows, while the
> automated shells a deploy runs in skip it. `--set-cloudflare-creds`
> removes that trap entirely: it always writes the file **every** shell
> reads (`~/.zshenv` on zsh, `~/.bashrc` on bash, a user environment
> variable on Windows), so the credentials are always there.

### Only if you'd rather do it by hand

You can skip the command above and set the two variables yourself. On
macOS/Linux with zsh (the default on modern macOS) they must go in
**`~/.zshenv`**, not `~/.zshrc`.

> **Why `~/.zshenv` and not `~/.zshrc`?** `~/.zshrc` is only read by
> *interactive* terminal windows. Automated/non-interactive shells — the
> kind a deploy command or an assistant runs in — skip it. `~/.zshenv`
> is read by **every** shell, so the credentials are always available.
> Putting them only in `~/.zshrc` is the #1 reason a deploy says "not
> authenticated" even though the token is set.

Open the file in an editor (this keeps the token out of your shell
history), and add the token line with your real token:

```bash
export CLOUDFLARE_API_TOKEN="paste-your-token-here"
```

- **zsh (macOS default):** put it in `~/.zshenv`, then run
  `source ~/.zshenv`.
- **Bash (most Linux):** if your shell is Bash rather than zsh (check
  with `echo $SHELL`), put the line in `~/.bashrc` instead —
  Bash does not read `~/.zshenv`. On some setups a login shell reads
  `~/.bash_profile` rather than `~/.bashrc`; if verification below still
  fails, add the line there too. Then run `source ~/.bashrc` (or open a
  new terminal).
- **Windows:** set `CLOUDFLARE_API_TOKEN` as a user environment variable
  (System Settings → Environment Variables), then open a new terminal.

Then find your Account ID: Cloudflare's dashboard pages no longer show it
in a sidebar, but wrangler prints it once the token is set:

```bash
npx wrangler@4 whoami
```

Copy the 32-character **Account ID** from its table and add it the same
way, as `CLOUDFLARE_ACCOUNT_ID` (`export CLOUDFLARE_ACCOUNT_ID="..."` in
the same file on macOS/Linux, a second user environment variable on
Windows). Run `npx wrangler@4 whoami` again in a new terminal to check.

You should see your account name and Account ID, and a line noting the
token was read from `CLOUDFLARE_API_TOKEN`. This command prints your
account — never the token itself. If it says "not authenticated," the
variables aren't in `~/.zshenv`, or you need a new terminal / `source`.

---

## Step 3: Point the site at Cloudflare

```bash
gma publish settings set player_site.host=cloudflare-pages player_site.url=https://<project-name>.pages.dev --config <dir>/vault.config.json
```

The address must be the Cloudflare one: with a `github.io` address
left from an earlier GitHub site the build warns and the 404 page
loses its styling. When the project's name is not the site folder's
name, also set `player_site.cloudflare_project=<project-name>`.
Project names are lowercase letters, numbers and hyphens.

---

## Step 4: First deploy

From the site directory:

```bash
npm run build                                   # generate docs/
npx wrangler@4 pages project create <project-name> --production-branch=main --force
npx wrangler@4 pages deploy --branch=main
```

`--force` goes on the create alone: without it wrangler hands the
create to Cloudflare Workers and stops with "Missing entry-point to
Worker script or to assets directory". A wrangler too old to know the
flag says so (an older copy in the npx cache): run the create without it.

The scaffold ships a `wrangler.toml` with `pages_build_output_dir = "docs"`,
so the deploy is `npx wrangler@4 pages deploy --branch=main` — no `docs/`
argument; passing it positionally conflicts with the config and errors.
Only a site with no `wrangler.toml` (an older scaffold) uses the explicit
`pages deploy docs/ --project-name=<project-name> --branch=main --commit-dirty=true`
form instead. `gma publish deploy` chooses the form for you — the explanation
above is the fallback for running wrangler by hand.

The `project create` step is a one-time setup per site. When it finishes,
the deploy prints two URLs:

- A per-deploy snapshot: `https://<hash>.<project>.pages.dev` (a frozen
  copy of this exact upload)
- The live site: `https://<project>.pages.dev` — this is the one to
  share; it always points at the latest deploy.

---

## Updating the site later

After the first deploy, publishing an update is just build + deploy —
no `project create`, no git, no browser:

```bash
npm run build
npx wrangler@4 pages deploy --branch=main
```

wrangler only uploads files that changed, so repeat deploys are fast.
`gma publish deploy --verify` runs this same build-then-deploy pair and
also checks that the site's address serves the deployment wrangler
printed (exit 1 if it does not) — the commands above are the fallback for
running it by hand. The vault's build steps run with every build,
and a step that fails stops it before anything is deployed. `settings
get player_site.before_build player_site.after_build` lists them.

---

## Change-request inbox (one-time setup)

The change-request inbox lets players submit sheet edits from their phones. It
needs a KV namespace bound to your Pages project. Do this once per site.

A fresh Tier-1 site scaffolds a **minimal** `wrangler.toml` — it has
`pages_build_output_dir` (so the bare `npx wrangler@4 pages deploy` keeps
working) but **no** `[[kv_namespaces]]` block — and **no** `functions/`
directory. The KV binding and the `functions/` are added only when you opt
into the inbox or the live status bar: either the streamlined
`gma publish setup-inbox` / `setup-status-bar` commands below, or the manual
steps further down in this section. Already-deployed inbox sites are
unaffected — this only changes what a brand-new site ships.

> **The party page already shows a static initiative table at Tier 1** —
> with no backend at all — when the site shows character sheets, the game
> system has a party board, and at least one PC in play has board data.
> Setting up the live status bar (`setup-status-bar`, below) is what turns
> that static table into a live, phone-updatable board; with sheets off
> there is no table to turn. The inbox reuses the same KV namespace.
> The party page is the generated index of the PCs; a note you write as
> the PCs folder's own index (`Index.md`) replaces it, and the board is
> not on that page.

### The fast way — `setup-status-bar` / `setup-inbox`

These do everything the manual steps below do — create/reuse the `INBOX` KV
namespace, align `wrangler.toml`'s `name` to the Cloudflare project, patch in
the `[[kv_namespaces]]` block, turn the switch on in the vault's
settings, rebuild, and deploy — in one command. Run from the site directory:

```bash
gma publish setup-status-bar   # live status bar (Tier 2a)
gma publish setup-inbox        # change-request inbox (Tier 2b)
```

Each defaults to `./vault.config.json`; pass `--config <path>` if you're
running from elsewhere. Both are:

- **Settings check first** — the command turns on `player_site.features.live_stats`
  (`setup-status-bar`) or `player_site.features.inbox` (`setup-inbox`) in the
  vault's settings. If they cannot be written it
  stops with `cannot edit the vault's settings: …` before it touches
  wrangler or KV; the line says why. Nothing is written to `vault.config.json`.
- **KV-permission probe next** — the command lists KV namespaces to
  confirm the token can manage KV before it creates or changes anything (this is the
  command's own check, not a `doctor` run). If the token can't manage KV, it stops with the fix
  rather than half-applying anything: edit the token on
  https://dash.cloudflare.com/profile/api-tokens to add **Workers KV
  Storage: Edit**
  (Cloudflare returns `Authentication error [code: 10000]` for this case),
  then re-run — no undo needed.
- **Idempotent** — safe to re-run. A namespace id already in `wrangler.toml`
  (or an existing `INBOX` namespace) is reused rather than recreated.

`setup-inbox` requires and ensures the same KV namespace as the status bar
(**inbox ⇒ KV** — you never create it separately) and is **infra-only**: it
turns `player_site.features.inbox` on but does not open a session or set a
`config:code`. Set the campaign's code word with `inbox code <CODE>` (it
stays set, with no session or watcher), and open a live session with the
`inbox open` loop (Part 3 / `references/change-request-loop.md`) once the
switch is live.

The switches are the only thing that turns these features on. The build does
not detect a deployed backend: with `player_site.features.live_stats` / `player_site.features.inbox`
unset, a site that has the KV binding and the Functions still builds without
them. See `configuration.md` § Switches.

If you'd rather see each step yourself, or the command isn't available on
your setup, the manual path below does the same thing by hand.

### Or by hand

**You do not hand-copy the Functions.** Once a switch (`player_site.features.inbox` or
`player_site.features.live_stats`) is on in the vault's settings, the next
`npm run build` copies the plugin's Cloudflare Functions into the site's
`functions/` for you, each feature's files for its own switch (live stats:
`loadout`, `loadout-list`; the inbox: `request`; a Tier-1 site with both switches
off gets none — they live beside `vault.config.json`, not in `docs/`). Setting
a switch to off removes that feature's files on the next build or deploy,
and the removal reaches the live site with the next deploy. The manual steps
below do exactly that: create the namespace, bind it in `wrangler.toml`, turn
the switch on, rebuild, deploy.

The at-table **loadout** endpoint (`/api/loadout`) ships in the same
`functions/api/` directory and **reuses this same `INBOX` KV namespace**
(under a `loadout:` key prefix) — no new namespace, binding, or
`wrangler.toml` change. Once the inbox is set up, the loadout endpoint is
already alongside it. Existing sites that set up the inbox before the loadout
existed: copy `functions/api/loadout.js` and
`functions/api/loadout-core.mjs` from the scaffold alongside the inbox
files, then redeploy.

### `/api/loadout-list` (GM party dashboard — read only)

`GET /api/loadout-list?campaign=<campaignId>` returns every party member's live
state (`{ "<key>": {v,items,hp,fp,updatedAt}, … }`) for the party page's party
board. It is **read-only** — it exposes only `onRequestGet`, never a write. Bound
to the same `INBOX` KV namespace as `/api/loadout`; no new namespace or binding is
needed. With a switch on it ships with the rebuild; a legacy site
that hand-manages `functions/` must copy `functions/api/loadout-list.js` **and
its `functions/api/loadout-core.mjs` dependency** (`loadout-list.js` imports it —
skip it only if the loadout endpoint already put it there), then re-deploy.

> **KV list-quota fix — existing sites must refresh the loadout + inbox Functions
> and redeploy.** Early builds had the party board poll the list endpoint every 5
> seconds, and both that endpoint and the change-request inbox used `kv.list()` on
> every poll. Cloudflare's free tier allows only **1,000 list operations per
> day**, so one party-board tab left open exhausted the day's quota in about
> 1h23m (after which the board stops updating until the quota resets at UTC
> midnight); a long inbox-loop session added to the same burn. The fix removes
> `kv.list()` from both hot paths — the party board maintains a per-campaign
> `roster:<campaignId>` index (written on save, read with plain gets) and the
> inbox maintains a `config:req-index` key — and slows the board to a 60-second
> poll that only runs while a game is actually in progress. To adopt it, re-copy
> from the scaffold: `functions/api/loadout-core.mjs`, `functions/api/loadout.js`,
> `functions/api/loadout-list.js`, `functions/api/inbox-core.mjs`, and the roster
> page's `js/gurps-party.js`, then redeploy. A site still running the **old**
> Functions keeps burning the list quota until it is updated; the two versions do
> not need to match across deploys, but the old one is not fixed until you
> redeploy the new files. **Migration is automatic and needs no backfill:** the
> party roster starts empty and each member is added the first time they save
> (which happens seconds into any session), the roster key's TTL is refreshed on
> every save so it never expires under an active party, and every pre-existing
> per-player key stays valid. The inbox index is seeded once from a single
> `kv.list()` the first time it is missing, so any in-flight pending requests on
> an upgraded site are recovered rather than lost, and it never lists again after
> that. **Immediate mitigation while you wait to redeploy:** closing the
> party-board tab stops the burn right away, and the quota resets at UTC midnight.

> **Existing sites — set the project name first.** Open `wrangler.toml` and set
> `name` to your **existing** Cloudflare Pages project name (the one you first
> ran `pages project create` with, e.g. `dead-end`). The scaffold fills `name`
> from the site title, which may not match — and a mismatched `name` deploys to
> a *different* project. If unsure, run `npx wrangler@4 pages project list`.

> **Your API token needs KV permission too.** If you took the optional
> **Workers KV Storage: Edit** tick when you created the token
> (Step 1), you're already done here — skip to creating the namespace. Otherwise:
> the token from Step 1 of this
> guide is scoped to *Cloudflare Pages* only — enough to deploy, but **not** to
> create or use a KV namespace. Before the steps below, edit that token (or
> create a new one) so it also has **Workers KV Storage: Edit**. Open
> https://dash.cloudflare.com/profile/api-tokens, edit the token, type
> `Workers KV` in the permission search box, tick **Edit** on the **Workers KV
> Storage** row, and save. Editing keeps the same token value, so you
> do not need to change `CLOUDFLARE_API_TOKEN`. A new token has a new value:
> save it with the line from Step 2, in the GM's own terminal, before the
> steps below. Without this, `kv namespace
> create` fails with `Authentication error [code: 10000]`.

1. **Create the KV namespace:**

   ```bash
   npx wrangler@4 kv namespace create INBOX
   ```

   It prints an `id`.

   > **This command is for a real site's namespace only — never for test or
   > session cleanup.** The "never hand-delete" rule applies to everyone; the
   > tooling paragraph below is *for contributors and agent-driven test
   > sessions* — it names a file in the gm-apprentice repo, not something a
   > marketplace install has. Issue #142: an ad-hoc cleanup sweep ran hand-typed
   > `wrangler` commands and deleted a **production** `INBOX` namespace by
   > matching on its title. Ephemeral resources for E2E/session test work
   > must be created and torn down only through
   > `tools/publish/lib/e2e-resources.js`, which names everything
   > `e2e-<runId>-<label>` and refuses to delete anything without that
   > prefix — never `wrangler kv namespace delete` /
   > `wrangler pages project delete` typed by hand or matched by listing.
   > A plain `INBOX` (or any other production-shaped name) is never a valid
   > deletion target, and cleanup always runs dry-run first to confirm the
   > deletion list before anything is actually deleted. Each test run must
   > pick its own unique `runId` — two runs sharing one would let one run's
   > cleanup delete the other's still-in-use resources.

2. **Bind it in `wrangler.toml`.** A minimal Tier-1 `wrangler.toml` has no KV
   block yet — add one, pasting the id from step 1:

   ```toml
   [[kv_namespaces]]
   binding = "INBOX"
   id = "<paste the id from step 1>"
   ```

   (If yours is an older scaffold that still has an
   `id = "PUT-YOUR-KV-NAMESPACE-ID-HERE"` line, replace that id instead of
   adding a second block.)

3. **Turn on the inbox switch.** From the site directory:

   ```bash
   npx gm-apprentice-publish settings set player_site.features.inbox=true
   ```

   (For the live status bar / party board, also pass
   `player_site.features.live_stats=true` — it reuses the same namespace.) This is what makes the next build ship the inbox
   chatbox **and** copy the inbox Functions into `functions/`. With the switch
   on and no real KV id in `wrangler.toml`, the build warns and leaves the
   feature out.

4. **Build and deploy.** The build copies the Functions in because a switch
   is now on:

   ```bash
   npm run build
   npx wrangler@4 pages deploy
   ```

   > **Note — same deploy command as the rest of this guide.** This is the
   > same bare `npx wrangler@4 pages deploy` used throughout this guide — no
   > `docs/` argument. The `wrangler.toml` (`pages_build_output_dir = "docs"`)
   > is what makes the bare form required; there is nothing inbox-specific
   > about it. `gma publish deploy` chooses the form for you; the commands
   > above are the fallback for running wrangler by hand.

5. **Verify the endpoint** — with no session code set yet, a submit must be
   rejected:

   ```bash
   curl -s -X POST https://<project>.pages.dev/api/request \
     -H 'content-type: application/json' \
     -d '{"code":"TEST","character":"x","text":"hello"}'
   # → {"error":"code"}   (no session open yet — expected)
   ```

   Setting a live session code and draining the queue are covered by the loop
   (Part 3).

---

## Custom domain (optional)

If you own a domain and want the site at `campaign.example.com` instead
of `<project>.pages.dev`:

1. In the Cloudflare dashboard: **Workers & Pages** → your project →
   **Custom domains** → **Set up a domain**.
2. Enter the domain. If the domain's DNS is already on Cloudflare, it's
   configured automatically. Otherwise Cloudflare shows the DNS record
   to add at your registrar.
3. `settings set player_site.url=https://campaign.example.com`, then
   rebuild and deploy, so the 404 page's links resolve correctly.

---

## Troubleshooting

**"You are not authenticated. Please run `wrangler login`."**
The token isn't reaching the command. Almost always the variables are in
`~/.zshrc` instead of `~/.zshenv` (see Step 2), or you're in a terminal
opened before you added them — open a new one or run `source ~/.zshenv`.
Running the Step 2 line again in the GM's own terminal fixes this by
writing the file every shell reads. On Windows, the app the assistant runs
in needs closing and reopening after it.
Confirm with `npx wrangler@4 whoami`.

**A wrong path (e.g. `/nope`) returns a Cloudflare 5xx instead of the
themed 404 page.** On a **brand-new** project this is normal for the
first few minutes — asset routes go live before the not-found handler
propagates. Recheck after a few minutes. If it persists, confirm
`docs/404.html` exists in the build output.

**The 404 page loads but is unstyled / links are broken.**
`player_site.url` is still a `github.io` address. Set it to your
`.pages.dev` (or custom) address and rebuild — see Step 3.

**"A project with this name already exists."** The `project create` step
only runs once per site. Skip it and run the `deploy` command directly.

**Deploy is slow the first time.** The first deploy uploads every file;
later deploys upload only what changed. Large vaults (hundreds of pages)
can take a minute or two on the first run — that's expected.

---

## Running alongside GitHub Pages

Because the built `docs/` folder is the same for both hosts, you can keep
publishing to GitHub Pages *and* Cloudflare during a transition. Deploy
to Cloudflare with the command above; GitHub Pages keeps updating on
`git push` as before. When you're ready to make Cloudflare the only home,
just stop pushing (or leave both running — they don't conflict).
