# Change requests — Blades in the Dark

Read this with `change-request-loop.md` when the campaign's `sheetFamily`
is `fitd` and the GM has turned the inbox on (a Blades site leaves it off
by default). It is step 2 of "When a batch arrives" for Blades; everything
else (roster match, questions, the look, the ambiguity rule, the one
deploy per batch, replies) is in `change-request-loop.md`.

Players keep their own sheets, and on a Blades site almost everything is a
tap on the sheet itself, with or without the loop running. A scoundrel's
sheet needs no code; the crew sheet needs the campaign's code word, which
stays set between sessions. A change request is only for an edit no tap
covers.
There is no points pool and no player override.

- **On the sheet: `advice`.** For a scoundrel: alias, look, heritage,
  background, vice, action dots, stress, trauma, harm, healing, armour,
  XP, abilities, friends and rivals, a project's progress, a new project
  (name and clock size), coin, stash and Notes. For the crew: everything its sheet shows. Apply nothing; the
  value reaches the note at the flush on stop. Finalize:

  ```bash
  npx gm-apprentice-publish inbox reply <id> advice "That's on your sheet: tap it there and it saves straight away."
  ```

- **Never edit the crew's note during play.** A hand edit makes the crew
  page start again from the note at the next build, and the night's crew
  taps are lost. A crew request no tap covers (its name, its type) is the
  GM's: reply `advice` saying so and log a `⚠ NEEDS YOU` line.
- **A new long-term project: apply.** Add a row to the scoundrel's
  `## Long-Term Projects` table (`| Project | Clock | Progress |`) with the
  clock size asked for (8 if none) and Progress `0`. Collect it into the
  applied batch; log a `✓`.
- **A scoundrel's name or playbook: the GM's.** Reply `advice` that it's
  one for the GM at the table, and log a `⚠ NEEDS YOU` line.
