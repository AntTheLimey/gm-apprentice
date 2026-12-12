---
type: session_wrap
session: "[[Session NN - Title]]"
session_number: null           # the session number, as an integer
chapter: "[[Chapter C - Title]]"
campaign: "[[Campaign Overview]]"  # or the campaign's plain name — match the vault
play_date: null                # real-world date played, "YYYY-MM-DD"
in_game_date: null             # fictional date at session end; timeline
                               # story's own form ("Day 2", "May 1814");
                               # a non-Earth calendar keeps its own
source_document: "[[]]"        # wiki-link to the Play Notes file
canon_status: DRAFT            # reconcile promotes to AUTHORITATIVE
created_by: session-wrapup
reconciled: null               # stamped "YYYY-MM-DD" by reconcile
tags: []
---

<!-- Placeholders: NN = zero-padded session number, CC = zero-padded
chapter number, C = the chapter's real (unpadded) number as used in
folder names; {braces} = replace with content. Sections marked
optional/conditional are omitted entirely when empty — never leave
an empty heading. A section the template lacks is welcome: `##` is
for players, `###` under GM Notes is not. -->

# Chapter CC · Session NN — {Title} — Wrap-Up

<!-- gm-only -->
> [!info] Source
> {Where this wrap-up's content came from — play notes file, export
> name — and any structural caveat, e.g. "session ended mid-scene."}
<!-- /gm-only -->

## Narrative Recap

{3–5+ paragraphs of campaign prose, every entity `[[wiki-linked]]`.
This section is lifted by the publish tool as the session's
player-facing recap — write it for players.}

## Memorable Moments

{Optional, player-facing. One bold beat line + one italic context
line per moment; block-quote memorable table dialogue with
`— [[Speaker]]` attribution. Omit the section if not wanted.}

<!-- gm-only -->

## GM Notes

### Quick Bullets

{Optional — 5–8 one-line bullets for a fast GM refresher. Omit the
section when the Play Notes already carry a scene list.}

### PC Carry-Forward

#### [[PC Name]] (Player)

- **MAJOR —** {arc-level beat, if any — omit the bullet otherwise}
- **Moment:** {what touched this PC tonight, from the notes; or "none"}
- **Intent:** {stated plans, unfinished actions}
- **Knows:** {exclusive information gained this session}
- **Relationships:** {shifted NPC ties}
- **Advancement:** {XP/points recorded on the sheet this session
  (unspent total); if none is recorded, say so and leave it for the GM}
- **Resources:** {money, gear; never HP, SAN or other figures, which
  the players keep}

### What Carries Forward

{Bold-lead bullets in every subsection. Omit any empty subsection.
Name every referent in the bullet that uses it — the document, the
person, the reason — these bullets are read cold by session-prep.}

#### Unresolved Threads

{A thread is active when it is a question or an obligation that can plausibly bear on the sessions ahead, given where the party is at the end of this session. Not threads: finished or overtaken, an event, colour, one session's business, a copy, on the wrong sheet. A loose end the party left behind this session goes here too; Reconcile parks it. Where play stopped goes in the Handoff; what happened goes in the recap.}

#### Resolved Threads

{Written by `vw threads close`: each thread closed this session, with the line that closes it.}

#### Player-Stated Intentions

{What the players said they will do next, in their terms.}

#### Pending Consequences

{Decisions made this session whose effects haven't landed yet.}

#### NPCs Needing Follow-Up

{NPCs whose next move or state the GM must decide or track.}

#### Skipped Prep

{Every planned scene that didn't fire, and the clues in it the
players still need.}

### World State

- **In-game date:**
- **Location:**
- **The party knows:**
- **The party still lacks:**
- **Active threats:**
- **Faction posture:**
- **Ticking clocks:**

### Keeper Checklist

- [ ] {forward-looking GM decisions and prep tasks only: scenes to
  write, GM decisions, rules to review, handouts to build, and any
  advancement the notes don't record}

{Resolve items as `- [x] ~~item~~ — resolution`; never delete them.}

### Name Conflicts (export vs. vault canon)

{Only when play notes came from a table-assistant export. Omit
otherwise.}

| Export said | Vault canon | Applied |
|-------------|-------------|---------|

### Cross-Entity Claims

{Only if any. One line per claim: claim → CONFIRMED / REJECTED /
HELD, by whom, written where. Held claims carry an inline
`<!-- UNVERIFIED (Ch{c} S{n}): {claim} -->` marker for reconcile
(`(S{n})` with no chapter).}

### World Fact Findings

{Only if any. Per finding: fact — `Domains:` tags — disposition
(**→ Canon** {file} / Deferred / Suppressed as already encoded).}

### Quality Notes

{What the players enjoyed or didn't, what worked / what was
missing / what to adjust — plus provenance:
name canonicalisations applied, entities deliberately folded rather
than created. Mark any claim in these GM Notes that the Play Notes,
the plan or a named vault file don't support with
`<!-- UNVERIFIED (Ch{c} S{n}): {claim} -->` (`(S{n})` with no
chapter); reconcile queues them.}

### Handoff to session-prep

{2–4 sentences: exactly where, when, and in what state the next
session opens.}

### Reconciliation Context

{Appended by reconcile, not by session-wrapup — leave absent until
reconcile runs.}

<!-- /gm-only -->
