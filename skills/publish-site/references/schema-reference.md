# Schema Reference — Frontmatter Fields per Entity Type

This file lists the frontmatter fields that `gm-apprentice-publish`
reads when generating site pages. Fields marked **Required** must
be present for the page to render correctly. Fields marked
**Optional** are used when present and silently ignored when absent.

The tool reads the `type` frontmatter field first to decide which
template to use. If `type` is missing or does not match a known
value, the entity falls through to the smart wiki fallback.

---

## Dedicated Templates

These entity types have purpose-built page layouts. Under each type
the list of template fields is generated from the note templates
(`scripts/gen_field_lists.py`). The table beside it covers only what
the site does with a field, or reads though the template does not carry it.

### PC (Player Character)

`type: pc`

<!-- generated:fields-pc (scripts/gen_field_lists.py) -->
Template fields: `sheet_kind` (crew), `player_name`, `occupation`,
`age`, `gender`, `nationality`, `status`
(alive/dead/missing/retired/unknown), `key_traits`, `portrait`,
`display_meta`, `voice`, `sheet_source`, `hook`, `dndbeyond`.
<!-- /generated:fields-pc -->

| Field | Status | Description |
|-------|--------|-------------|
| `status` | Optional | Also a word in `vault.statuses.out_of_play` (which takes the PC out of play) |
| `key_traits` | Optional | List of defining traits (shown on PC card and landing page) |
| `live_key` | Optional | Written by `gma relink` when it renames a PC, so the PC keeps their live stats on the site. Leave it alone |
| `display_meta` | Optional | Ordered list of frontmatter field names to show in the meta row (with none, the setting `player_site.sheets.header_facts` decides) |
| `sheet_source` | Optional | Where the sheet is kept when it is not in the file. Not shown on the site (unless listed in `display_meta`). Without it, a PC whose note gives the system's sheet nothing to render is named in the build's "published with no character sheet" warning |
| `sheet_skin`, `sheet_frame` | Optional | This character's own look, over the campaign's. See `sheet-skins.md` |
| `dndbeyond` | Optional | D&D only. A D&D Beyond character link or id; `gma dnd-ddb` syncs the note from it. Not shown on the site |
| `gravity` | Optional | GURPS only. Local gravity in G (`gravity: 1.2`); absent is 1G. When not 1, the sheet and party board work encumbrance out by B350 and show the value. Above 1G it needs the sheet's `Weight` row. It also gives the DX penalty (B350): a warning at the top of the sheet, a tickable modifier in the to-hit calculator (Beam Weapons exempt) and the party board chip |
| `home_gravity` | Optional | GURPS only. The gravity the PC was raised in, in G (`home_gravity: 0.5`); absent is 1G. The DX penalty counts G-Increments from it (G-Experience, Improved G-Tolerance and G-Intolerance on the sheet change the count) |

**Layout — single panel vs. tabbed:** When no story companion file
exists, the PC template renders body content as collapsible accordion
sections (H2 headings become panel titles). When a story companion
file is present, the page switches to a two-tab layout:

- **Character Sheet** tab — the accordion layout as above
- **Story** tab — prose flow of the story file (see below)

Direct-link to a tab via URL hash: `#sheet` (default) or `#story`.

**Story companion files:** Discovered by naming convention —
`{Name}_Story.md` in the same directory as the PC file. The file
must have `type: character-story` frontmatter. Story files do not
get their own published page; they are consumed by the parent PC
template. `GM Notes` sections in story files are stripped by the
standard filtering pipeline before rendering. Wiki-links in story
prose resolve to published pages.

**Story rendering:** Session headings with narrative paragraphs
beneath them. No accordion — the content flows as continuous prose.

---

### NPC (Non-Player Character)

`type: npc`

<!-- generated:fields-npc (scripts/gen_field_lists.py) -->
Template fields: `companion`, `occupation`, `age`, `gender`,
`nationality`, `status` (alive/dead/missing/unknown), `location`,
`portrait`, `voice`, `unmasked_name`, `unmasked_portrait`, `unseen_as`.
<!-- /generated:fields-npc -->

| Field | Status | Description |
|-------|--------|-------------|
| `rank` | Optional | Military or organizational rank |
| `companion` | Optional | `true`: travels with the party, so Story pages never picture them, as with a PC |
| `unmasked_name`, `unmasked_portrait` | Optional | A disguised NPC's true name and face: never published, and the leak check treats the name as a secret name, as a `gm_aliases` name (also when it is written in `aliases`, or as a `[[link]]`) |

Body content renders below the header card. To keep a body section
such as `Relationships` off the public site, `settings add` its
heading to `player_site.hide.sections`.

---

### Location

`type: location`

<!-- generated:fields-location (scripts/gen_field_lists.py) -->
Template fields: `location_type`, `parent_location`, `atmosphere`,
`portrait`.
<!-- /generated:fields-location -->

| Field | Status | Description |
|-------|--------|-------------|
| `parent_location` | Optional | `[[wiki-link]]` to the containing location — also the grouping key for the Locations listing page; entries without it, or whose parent is the Campaign Overview (every top-level place), group by `location_type`, else under "Other" |
| `atmosphere` | Optional | Tone or mood of the location (rendered as badge) |

The parent location renders as a breadcrumb above the page title
if the linked note can be resolved.

---

### Creature

`type: creature`

<!-- generated:fields-creature (scripts/gen_field_lists.py) -->
Template fields: `unseen_as`, `creature_type`, `threat_level`,
`location`, `portrait`.
<!-- /generated:fields-creature -->

| Field | Status | Description |
|-------|--------|-------------|
| `hp` | Optional | Hit points or equivalent |
| `dr` | Optional | Damage resistance or armour value |
| `speed` | Optional | Movement rate |
| `sm` | Optional | Size Modifier |
| `st` | Optional | Strength |
| `dx` | Optional | Dexterity |
| `iq` | Optional | Intelligence |
| `ht` | Optional | Health |
| `creature_type` | Optional | Type label (rendered as badge) |
| `threat_level` | Optional | Threat rating (rendered as badge) |
| `abilities` | Optional | List of special abilities (rendered as bullet list) |
| `weaknesses` | Optional | List of vulnerabilities (rendered as bullet list) |

The creature template renders a combat stat block at the top of
the page followed by body content. Intended for in-session lookup
during encounters.

---

### Item

`type: item`

<!-- generated:fields-item (scripts/gen_field_lists.py) -->
Template fields: `item_type`, `current_holder`, `origin`, `portrait`.
<!-- /generated:fields-item -->

| Field | Status | Description |
|-------|--------|-------------|
| `damage` | Optional | Damage value or dice |
| `dr` | Optional | Damage resistance (for armour items) |
| `weight` | Optional | Weight in relevant units |
| `cost` | Optional | Cost in campaign currency |
| `tl` | Optional | Tech Level |
| `item_type` | Optional | Type label (rendered as badge) |
| `rarity` | Optional | Rarity level (rendered as badge) |
| `current_holder` | Optional | `[[wiki-link]]` to current owner |
| `origin` | Optional | `[[wiki-link]]` to origin location or entity |

Body content follows the stat block.

---

### Faction / Organization

`type: faction` or `type: organization`

Both factions and organizations use the same template.

<!-- generated:fields-faction (scripts/gen_field_lists.py) -->
Template fields: `faction_type`, `goals`, `resources`, `leadership`,
`territory`, `tier`, `currentPlan`, `planProgress`, `alliances`,
`recentActions`, `status` (active/allied/destroyed/dormant/weakened),
`part_of`, `portrait`.
<!-- /generated:fields-faction -->

| Field | Status | Description |
|-------|--------|-------------|
| `faction_type` | Optional | Type label (rendered as badge; groups the Factions listing — military, corporation, government get curated headings; legacy camelCase factionType is honored) |
| `alignment` | Optional | Faction alignment (rendered as badge) |

Any entity in the vault with a `member_of` relationship pointing to
this faction is listed under **Has member** in the faction page's
Connections section.

---

### Event

`type: event`

<!-- generated:fields-event (scripts/gen_field_lists.py) -->
Template fields: `event_type`, `in_game_date`, `location`,
`participants`, `outcome`.
<!-- /generated:fields-event -->

| Field | Status | Description |
|-------|--------|-------------|
| `in_game_date` | Optional | In-game date of the event (an older `date` is read too) |
| `location` | Optional | `[[wiki-link]]` to where the event occurred |
| `participants` | Optional | List of participants — each entry can be `[[Entity]] (role)`, `[[Entity\|Display]] (role)`, or plain text |
| `outcome` | Optional | What resulted — rendered as a highlighted callout box |
| `portrait` | Optional | Scene art. The template does not carry it |

The event template renders a header card with the title, date, and
location (linked if resolvable), followed by an outcome callout and
a participants list. Participants with `[[wiki-links]]` are resolved
to clickable links. Role annotations in parentheses are preserved
after the name.

Body content renders below the participants section.

---

### Heritage

`type: heritage`

<!-- generated:fields-heritage (scripts/gen_field_lists.py) -->
Template fields: `lifespan_range`, `maturity_age`, `average_height`,
`notable_traits`, `portrait`.
<!-- /generated:fields-heritage -->

| Field | Status | Description |
|-------|--------|-------------|
| `lifespan_range` | Optional | Two-element array `[min, max]` — rendered as "min–max years" in the stat card |
| `maturity_age` | Optional | Age at which members reach adulthood — rendered in the stat card |
| `average_height` | Optional | Typical height range as a string (e.g. "5'6\"–6'2\"") — rendered in the stat card |
| `notable_traits` | Optional | List of defining traits — rendered as badge pills below the header |

The heritage template renders a stat card (lifespan, maturity,
height) beside the portrait, with notable traits as badge pills
below. Body content follows, then the page's Connections.

---

### World Domain

`type: world_domain`

<!-- generated:fields-world_domain (scripts/gen_field_lists.py) -->
Template fields: `domain`, `status` (active/inactive/stub), `summary`,
`rules`.
<!-- /generated:fields-world_domain -->

| Field | Status | Description |
|-------|--------|-------------|
| `summary` | Optional | One-line description rendered as a subtitle below the page title |
| `rules` | Optional | List of rule objects with `rule` (or `id`) field — listed in the page |
| `publish_rules` | Optional | Set to `false` to leave the rules out even when `rules` is present |

The world domain template renders body content with the rules in
the page. Each rule object's `rule` (or `id`) field is
displayed as a list item.

**World flags** (`type: world_flags`) are excluded from the
published site entirely — `_flags.md` is an internal tracking
file and is skipped during build.

---

## Smart Wiki Fallback

Any entity whose `type` does not match a dedicated template
renders using the smart wiki template. This template reads all
frontmatter fields and displays them as metadata badges above
the body content. No fields are required beyond `name`.

The types listed below are common smart-wiki entities.
Dedicated templates for them will be added in later versions.
Any other unrecognised `type` value also falls through here.

### Clue

`type: clue`

<!-- generated:fields-clue (scripts/gen_field_lists.py) -->
Template fields: `clue_type`, `found_at`, `found_by`, `leads_to`,
`reliability`, `discoveryState`.
<!-- /generated:fields-clue -->

Badges rendered: `clue_type`, `found_by`. Not `reliability`: a planted
false clue would publish as "misleading".

### Document

`type: document`

<!-- generated:fields-document (scripts/gen_field_lists.py) -->
Template fields: `doc_type`, `author`, `date`, `condition`,
`current_holder`, `portrait`, `player_version`, `map_of`,
`keeper_overlay` (false/true).
<!-- /generated:fields-document -->

Badges rendered: `document_type`, `author`, `classification`,
`date_written` (the data-field names). They show the template's
`doc_type` and `date`; an older note that carries `document_type` or
`date_written` itself wins when both are set. `classification` is read
by the site and not in the template.

### Chapter

`type: chapter`

<!-- generated:fields-chapter (scripts/gen_field_lists.py) -->
Template fields: `title`, `sort_order`, `status`
(active/complete/planned), `date_range`, `location`, `overview`.
<!-- /generated:fields-chapter -->

Badges rendered: `sort_order`

The player site gives the chapter note no page of its own; its
chapter page in the Story So Far shows one part by `status`: nothing
for `planned` (its sessions stay off the Story too), the note's
`## Teaser` for `active`, and `overview` plus the chapter's recap for
`complete`. A session's recap surfaces only when the session, its
chapter note and the wrap-up (`type: session_wrap`) all publish. A
complete chapter's recap comes from its chapter wrap-up when one
publishes, else from the chapter note's `## Recap`.

### Campaign Overview

`type: campaign_overview`

`status`: not_started, in_progress, paused, completed, abandoned;
`active` is read as `in_progress`

### Session

`type: session`

<!-- generated:fields-session (scripts/gen_field_lists.py) -->
Template fields: `session_number`, `chapter`, `play_date`,
`in_game_date`, `status` (planned/played/prepped/reviewed/wrap-up),
`pcs`, `documents`, `world_evolved`.
<!-- /generated:fields-session -->

Badges rendered: `session_number`, `play_date`, `status`

A published session page drives the landing "Latest Session" recap
and the "NPCs/Locations in Play" widgets. The wrap-up
(`type: session_wrap`) supplies the recap text, but nothing surfaces
unless the session — and, for the Story So Far, its chapter note — publish
too.

The session index is metadata only by design. Once its Wrap-Up
publishes — linked by the index's `documents.wrap_up` or the Wrap-Up's
own `session:`, each resolved like any `[[link]]` on the site (exact
name, vault path or alias; between same-named Wrap-Ups, the one in the
session's folder or chapter) — the index body is withheld from the page
and from search, backlinks and the landing. The page then shows, under the
title and badges: the chapter (linked, if its page publishes), the
`in_game_date`, the opening of the Wrap-Up's recap and a "Read the
full session" link to the Wrap-Up. Its who-appeared and events
lists, in its Connections, come from the Wrap-Up. It never lists scenes. With
no published Wrap-Up the index body publishes as written.
`explain <session index>` says which applies.

### Scene

`type: scene`

Prep by type: never published to the player site. No badges.

The package fields (`name`, `hidden`, `handouts`, `backdrop`, `no_picture`, `made_at`, `places`) are read by the run sheet only; the site never sees a scene.

---

## Common fields

These fields are read by all templates if present:

| Field | Description |
|-------|-------------|
| `aliases` | List of alternate names used for wiki-link resolution |
| `gm_aliases` | Secret alternate names: they resolve wiki-links but are never published. The build rewrites each one, in links and bare frontmatter values, to the owning page's title (plain text if that page isn't published). A name listed in both `aliases` and `gm_aliases` is removed from the published `aliases` |
| `withheld` | `true` makes the note's own name a secret: its file name, title and `aliases` are searched for in everything the build publishes, and an unlabelled link to it prints a neutral placeholder. Absent means false; never published. Read as `gm_only` is (`true`, `yes`, `on`, `1`) |
| `canon_status` | DRAFT / AUTHORITATIVE / SUPERSEDED / STUB — renders a canon status badge (see below) |
| `source_confidence`, `confidence` | Legacy names for `canon_status` — honored at read time for unmigrated vaults, never written |
| `superseded_by` | `[[wiki-link]]` — SUPERSEDED entities redirect links to this target |
| `relationships` | List of `{ target, type, description, tone }` objects shown in the page's Connections, by kind, in both directions (the other end words it by the inverse). The tone shows as warm, hostile or neutral, never the word |
| `tags` | Used for NPC importance scoring on the landing page; not rendered on entity pages |
| `banner` | A picture across the top of the note's own page, from the attachments folder: a bare file name, a path (`_attachments/maps/x.png`, or from the attachments folder, `maps/x.png`), `"[[x.png]]"`, an embed `"![[x.png\|600]]"` (quote both: unquoted, an embed is invalid YAML and the whole note is skipped), a one-item list of any of these, or `{ image, alt, link }` (`link` another attachment the picture opens, copied as it is). A path must lead to the attachment; a web address is not one. An SVG with no `link` is inlined. `false` leaves the page without the site's default (`player_site.theme.page_banner`). Absent: the site's default, or nothing. A name not in the attachments folder is a build warning, and the site's default stands in |

### Canon Status Badges

The publish tool reads `canon_status` from entity frontmatter
(falling back to the legacy `source_confidence`, then
`confidence`, for vaults that haven't run the 1.8.0 migration)
and renders a badge next to the page title:

| Value | Badge | Appearance |
|-------|-------|-----------|
| AUTHORITATIVE | None | Normal page (no badge) |
| DRAFT | "Draft" | Amber badge — content not yet confirmed. With `player_site.hide.drafts` on, the page is left off the site instead |
| STUB | "Stub" | Warning-coloured badge — placeholder only |
| SUPERSEDED | "Superseded" | Grey badge — replaced by newer content |

SUPERSEDED entities also redirect wiki-links to their
`superseded_by` target when that target exists in the site.

**Page title:** The page title is always derived from the vault
filename (without the `.md` extension), not from frontmatter. To
change a page's title, rename the file with
`gma relink <vault> <old path> <new name>`
(a dry run: it shows every change and writes nothing), and after the
GM's yes run it again with `--apply`. It rewrites every link to the
note, and keeps a renamed PC's live stats and story file with it. To
make a page findable under alternate names, use the `aliases` field.
For a name players mustn't see, use `gm_aliases`.

---

## Portrait paths

Portrait paths must be relative to the vault root and use
forward slashes. `vault.attachments` names the folder that
holds them.

Example vault frontmatter:
```yaml
portrait: "_attachments/characters/alice-morgan.jpg"
```

Supported formats: `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`,
`.svg`, `.avif`.

If a portrait file cannot be found at the given path, the portrait
area is hidden rather than showing a broken image.

---

## Site settings

Settings that affect the whole site are not listed here: run
`gma publish settings list`, and `settings describe <name>` for one
(`configuration.md` § Settings).
