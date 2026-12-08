# Skill edits

Loaded when working under `skills/`. Moved from the root `CLAUDE.md`.

- **Use Opus** for writing new skill content, priming prose, or
  routing design. **Sonnet is fine** for mechanical edits
  (replacements, references, structural changes) when the exact
  content is specified in a plan or instructions.
- **Run `skill-creator` validation** before committing skill changes.
  **CI does not run this** — schema + markdownlint passing does *not* cover it.
  Run it manually and never defer it: it has no automated backstop, so a
  deferred skill-creator check simply never happens. "CI is green" ≠ "validated."
- `SKILL.md` is the routing layer — keep it concise
- Detailed content belongs in `skills/*/references/`
- **Inline vs extract threshold:** Every file read costs ~90 tokens of
  fixed overhead (tool call + wrapper + line numbers). Don't extract
  content to a shared file if it's always needed and short (<500 bytes).
  Do extract if the content is large (>2KB) or conditional (<50% of
  invocations). Extracting small always-needed content (like version
  checks) makes things slower and more expensive — proven by Phase 1
  proof runs.
