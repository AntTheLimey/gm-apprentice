# gm-apprentice — Roadmap

The roadmap lives in the GitHub project **[The Apprentice](https://github.com/users/AntTheLimey/projects/2)**: every open issue is an item, and planned work without a bug behind it is an issue labelled `idea`. Its **Roadmap** view sorts by Pin, then Score. Higher score = do first.

What shipped before the move, and the notes of every item at the move, are in [docs/history/roadmap-completed.md](docs/history/roadmap-completed.md).

**Formula:** Score = (Impact × 2 + Urgency) / Effort

| Impact | Meaning |
|:------:|---------|
| 5 | Directly improves the user's active game |
| 4 | Improves the user's primary system |
| 3 | Improves general plugin quality |
| 2 | Adds support for secondary systems |
| 1 | Nice to have |

| Urgency | Meaning |
|:-------:|---------|
| 5 | Blocks other work |
| 4 | Active need (user's current campaign) |
| 3 | Next logical step |
| 2 | Eventually |
| 1 | Whenever |

| Effort | Meaning |
|:------:|---------|
| S (1) | < 1 hour |
| M (2) | 1-4 hours |
| L (3) | 4-12 hours |
| XL (4) | 12+ hours |

---

## Adding or rescoring work

1. Dupe-search the issues first; file the work as an issue (label `idea` when no bug is behind it, plus `size:`).
2. In the project, set **Impact**, **Urgency** and **Effort** from the tables above, and **Stage** (Pinned, Next,
   Planned, In progress, Experiment, Idea, Parked). Pinned items take a **Pin** number: the owner's order.
3. Run `python3 scripts/roadmap_score.py` to set **Score** on every item (GitHub has no formula fields).
4. Closing the issue marks the item Done (the project's own workflow).

