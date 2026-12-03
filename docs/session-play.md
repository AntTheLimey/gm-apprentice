# session-play

## What It Does

Your at-the-table assistant during live play. session-play is optimised for speed — brief answers, essential facts only. It handles quick lookups, rules questions, on-the-fly content generation, and note capture.

## When to Use It

Reach for session-play when you need to:

- Look up an NPC's details or a location description quickly
- Get a fast answer to a rules question
- Generate an NPC, location, or shop on the spot
- Capture raw play notes for later processing

## What You Need

**Obsidian:** Optional. session-play works with any vault or plain folders. It reads existing files for lookups but doesn't create complex structures.

## Example Prompts

### Quick Lookups

- "Quick — what's Inspector Barrow's current status?"
- "What did the investigators learn about the warehouse in session 4?"
- "Where did the PCs leave the ritual dagger?"
- "What does the cult's symbol look like again?"
- "Who runs the Dockside Tavern?"

### Rules Questions

- "Can they grapple while prone in GURPS?"
- "How does the Pushed Roll work in CoC?"
- "What happens when you resist a Consequence in Blades?"
- "Does flanking give advantage in D&D 5e 2024?"

### On-the-Fly Content

- "I need a bartender for this scene"
- "Give me 3 options for where the cult could be meeting"
- "I need a gun shop — the players want to go shopping"
- "Generate a random NPC the investigators meet on the street"
- "The players broke into an office — what do they find on the desk?"
- "I need a name for a beat cop they just bumped into"

### Note Capture

- "Note: players decided to go to the docks instead of the library"
- "Note: the group split — two went to the museum, three to the hotel"
- "Note: they convinced the harbour master to let them into the warehouse"
- "Note: combat with the cultists — one PC took a major wound"
- "Mark that Inspector Barrow is now suspicious of the investigators"

## What to Expect

Claude keeps responses to 1-5 sentences. No analysis, no unsolicited suggestions. When it generates content (NPCs, locations), it asks if you want to save it to the vault — you can defer that decision if players haven't chosen yet.

If the last session stopped part-way through a scene, play opens on that scene and where it stood when your Plan points at it or there is no Plan. When your Plan leaves it out, play names it in one line under "Paused, not in this Plan".

## The Stage

`gma table <vault>` opens the run sheet on your computer. Beside it is a newer page, the Stage: add `/stage` to the same address (for example `http://127.0.0.1:PORT/stage`, using the port `gma table` prints). The old run sheet still works at `/`, and the two share the night's state.

On the Stage a scene is a package: a place, the people, the things and the pictures you gather for it. You choose a scene before the players see it, press ▶ to show it and ■ to take it down. Find searches the whole vault, Preview shows a scene as the players will see it, Read goes through a prepared scene beat by beat, and a fight starts from a scene with exactly the people on it. A scene you built is saved to the vault as a scene note, and wrap-up offers the table scenes not yet saved. Keeper pictures are never offered to the players' screen.

## Tips

- Keep prompts short. Claude matches your energy — brief in, brief out.
- Generated content is provisional until you confirm saving. Unsaved content gets flagged for wrap-up.
- Don't worry about detailed notes during play. Fragments and shorthand are fine — session-wrapup will process them properly.
