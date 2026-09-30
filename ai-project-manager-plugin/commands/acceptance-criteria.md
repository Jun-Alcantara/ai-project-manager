---
name: acceptance-criteria
description: Rewrite a ticket's acceptance criteria as Given/When/Then scenarios a tester can run by hand, and report the ones that cannot be run at all.
argument-hint: [task reference, e.g. APRAS-001 — add --dry-run to see the result without writing it]
---

A ticket's acceptance criteria are written by whoever filed it, in whatever
shape suited them at the time. That is fine for the person who builds it and
poor for the person who has to **test** it. This command turns that field into
scenarios a tester can actually carry out.

Argument: **$ARGUMENTS**

A task reference (`APRAS-001`) is what this expects. If it is empty, ask which
ticket and stop until they answer — never pick one yourself. `--dry-run`, or
plain English like "just show me" or "don't write it yet", runs everything
except the write.

## What this command is for, and what it is not

It rewrites **one field on one card**: `acceptanceCriteria`. It is a
writing-and-review command, not a build command. It never edits a file, never
cuts a branch, never commits, never opens a pull request. It reads the repo for
exactly one purpose — to check that the scenarios it writes can be performed —
and writes nothing there.

Building the ticket is `/thedevelofurr:implement`. Filing one is
`/thedevelofurr:specify`. This is for the ticket that already exists and whose
criteria nobody can test.

It is also **not** a licence to change the requirements. The card's intent is
the input and it comes out intact. You are changing the *shape* of what is
asked for, never *what* is asked for.

## What a criterion already has to be

`${CLAUDE_PLUGIN_ROOT}/commands/specify.md` defines what belongs in this field
in the first place — something the stakeholder could confirm by using the
product, not something only a developer could check. **Read its "The acceptance
criteria" section before you start.** If `${CLAUDE_PLUGIN_ROOT}` does not
resolve, find the sibling file next to this one.

That file owns what a criterion *is*. This one owns the *shape* it takes and
what to do with the ones that fail its test.

## The format

Each criterion becomes **one checklist item with a short scenario label**, then
three nested bullets:

```markdown
- [ ] Short scenario label
  - **Given:** the starting state, in the product's own vocabulary
  - **When:** one action a person takes
  - **Then:** what they can observe as a result
```

The label is what a tester scans down; the three bullets are what they
execute. Keep the label to a handful of words — it names the case, it does not
restate it.

## The rules

**1. Every scenario must be runnable by hand against the running application,
by someone with no access to the codebase.** The test is always the same: could
a person with a login, a browser and a test environment carry this out and see
the answer? If verifying it needs a code change, a configuration edit plus a
restart, or a command to be run — a formatter, a test suite, a linter, a build
— it is a **developer check, not a tester's scenario**.

Move it under a separate heading rather than deleting it, so the requirement
keeps its traceability:

```markdown
#### Verified by development

Real requirements that cannot be exercised from the product — they need
environment access and a restart, and are covered by automated tests.

- [ ] The attendance retention window can be changed without a code change
```

Items under that heading stay as plain one-line criteria. Given/When/Then is
for things a person performs.

**2. One action per scenario.** A criterion that bundles several assertions
becomes several scenarios. **The count going up is the expected outcome, not a
problem** — twelve flat criteria becoming thirty-five scenarios means the card
was hiding twenty-three cases nobody was going to test. Never merge two cases
to keep the list short.

**3. No implementation detail.** No file names, function or class names, table
or column names, configuration keys, endpoint paths, HTTP status codes, or
branch names anywhere in a scenario. The same prohibition the description is
under, for the same reason. "Applying is refused with a message" is something a
tester observes; "the endpoint returns 409" is not.

Use the product's own vocabulary. Take it from the card and from whatever the
repo treats as its source of truth on behaviour — a product overview, a
functional spec, the words the interface itself uses. Where a project has
settled on a term, use that one and not a synonym you prefer.

**4. Group with `####` headings** once the list runs past roughly fifteen
scenarios. Group by the behaviour a tester would sit down and work through in
one go, not by which requirement each came from. Below fifteen, a flat list is
fine.

**5. A scenario that can only be checked by looking at stored data must say so
in the When.** Some real requirements leave no trace on screen — an audit
trail, or data redaction where the interface deliberately shows the real value.
Phrase the action as the inspection it actually is:

```markdown
  - **When:** the tester inspects the stored records for that run
```

**Call every one of these out in your report**, because they need database
access to the test environment and may have to be reassigned to someone who
has it.

**6. Never invent coverage.** Every scenario traces to something already on the
card — its description, its technical notes, or a decision recorded in its
comments. If you find a **stated requirement with no criterion**, say so and
**propose** one for the user to accept. Do not quietly add it as though it had
always been there. Equally, never drop a criterion because it is awkward:
convert it, move it under *Verified by development*, or report it.

---

## 1. Confirm the link

Call `current_project`. If `{linked: false}`, tell the user to run
`/thedevelofurr:setup` and stop — there is no card to read.

## 2. Read the card

`kanban_manage` with `action: "get_task"` and the `reference`. A reference
resolves across every board in the project, so no `boardId` is needed. If
nothing comes back, say so and ask for the right reference rather than guessing
at a similarly-named ticket.

Read all of it before converting anything:

- **`description`** — the requirements. Every scenario must trace back here.
- **`technicalNotes`** — how it was built. Useful for step 4, and a source of
  vocabulary to **avoid**: anything appearing only here is implementation
  detail and must not reach a scenario.
- **`acceptanceCriteria`** — what you are converting.
- **Every comment.** Requirements added after filing, decisions, and testing
  feedback all live here, and a criterion may already have been superseded by
  one of them.

A card with unanswered open questions is still fine to work on — criteria can
be written for a decided requirement while an adjacent question is open — but
**note which scenarios depend on the answer** when you report. Do not answer
the questions yourself and do not write criteria that assume an answer.

Then pick up the product's vocabulary from the repo, as rule 3 requires.

## 3. Convert

Work through the criteria in the order they stand on the card. **Keep the
original wording's intent — this is a reformat, not a re-specification.** Where
the card already says something well, reuse its phrasing rather than inventing
your own.

For each criterion, decide which of four things it is:

1. **One scenario** — already a single action with a single observable result.
2. **Several scenarios** — it bundles assertions (rule 2). Split it, and keep
   every assertion.
3. **A developer check** — verifying it needs code, configuration or a command
   (rule 1). Move it under `#### Verified by development`.
4. **A stored-data check** — real and manual, but invisible on screen (rule 5).
   Phrase the inspection and flag it.

Then read the description back through **in the opposite direction**: for each
requirement it states, find the scenario that covers it. The ones with none are
rule 6's propose-don't-add list.

## 4. Check the scenarios can actually be run

**Read-only. Change no files** — see what this command is not.

If the card has a `branch`, check out nothing and read the code on it, looking
for scenarios that **read perfectly but cannot be performed**:

- **The interface makes the steps impossible.** A scenario needing a button the
  interface removes after the first click cannot be carried out as written.
  Re-phrase it as the situation it actually defends against, or report it as
  unrunnable.
- **The implementation cannot satisfy it.** What the card describes is not what
  the branch does. Report the disagreement. Do not rewrite the requirement to
  match the code, and do not assume the code is the one that is right.
- **It no longer makes sense.** A later comment or a revised requirement has
  overtaken it.
- **The setup is out of reach.** The Given depends on state only a developer
  can create.

Where the card has no branch, say so and go to step 5. Unbuilt work has nothing
to check against; that is a normal outcome, not a failure.

**Report every one of these. Do not silently drop a scenario** because the code
disagrees with it — a criterion the implementation fails is the most valuable
line on the card.

## 5. Show the user, and stop

Print the **complete converted list** as it would appear on the card, then what
you found, then **stop and ask**.

```
APRAS-001 — Link two campuses as one institution
Branch: APRAS-001/link-campuses
9 criteria in → 24 scenarios + 2 verified by development

<the full converted acceptanceCriteria markdown>

Findings
  Split            "A Super Admin can link and unlink campuses" bundled three
                   assertions → 3 scenarios
  Moved to dev     Retention window is configuration — needs a restart
  Cannot be run    "The link cannot be created twice" — the button disappears
                   once a link exists; re-phrased as two open tabs
  Needs DB access  1 scenario inspects stored records (the audit trail)
  Not covered      The description requires a visitor's card to be refused at
                   a campus that is linked but inactive. No criterion.
                   Proposed, marked NEW above.

Write these to APRAS-001? Nothing else on the card is touched.
```

Mark proposed scenarios **NEW** in the printed list so the answer is informed.
If the user approves only part of it, write only that part. Under `--dry-run`,
stop here and say the card was not touched.

### Why this one asks, when `/thedevelofurr:specify` does not

`specify` files a *new* ticket, so printing a draft for approval costs a wall
of markdown and risks nothing. This command **overwrites a field somebody else
wrote**, and the old text is gone once it does. That is worth one question.

The gate is unconditional. "Just do it" is approval to run, not approval to
write — print the list and ask anyway.

## 6. Write it back

Only after approval, and only this one field:

- **`patch_task_body`** with `field: "acceptanceCriteria"` for a partial edit —
  ordered `{find, replace}` pairs, each `find` copied verbatim from the
  `get_task` you just did, every space and line break included. Each must match
  exactly once or the whole call fails and nothing is written, so a failed
  patch never leaves the field half-edited.
- **`update_task`** with `acceptanceCriteria` for a wholesale replacement —
  the usual case here, since converting the whole list rewrites the field.

Keep a single orientation line at the top so a tester knows the ground rules
before the first scenario: where these are run, and anything that applies to
all of them, such as which clock times are given in.

**Then post exactly one comment** with `create_comment` and the `reference`,
recording what changed and why — GitHub-Flavored Markdown, every path relative
to the project root, written for someone reading it in three weeks:

```markdown
## Acceptance criteria rewritten as Given/When/Then

9 criteria became **24 scenarios** a tester can run by hand, checked against
`APRAS-001/link-campuses`. The requirements are unchanged — this is a reformat.

### Corrected
- **"The link cannot be created twice"** was not reachable: the button
  disappears once a link exists. Re-phrased as the race it defends against —
  the same screen open in two tabs.

### Moved to "Verified by development"
- The **retention window** is configuration, so proving it needs a restart.
  Kept on the card for traceability and covered by automated tests.

### Added, with your approval
- A visitor's card at a **linked but inactive** campus. The description
  requires it; no criterion covered it.

### Needs database access
- The **audit trail** cannot be proven from the screen. Phrased as inspecting
  the stored records. If the tester has no database access, reassign it.
```

Never `description`, never `technicalNotes`, never `title`, never `branch`,
and never `move_task` — the column is the user's to change, not yours.

## 7. Report

Keep it short; the card carries the detail. Give the reference, the counts
(criteria in → scenarios out, plus developer checks), whether the comment
posted, and the scenarios needing database access. If `create_comment` failed,
print the comment text so the user can paste it.

---

## A worked example

Three criteria from a card about linking two campuses, one of each kind.

**A straightforward conversion.** A flat assertion becomes one scenario:

```markdown
Before
- [ ] A visitor's card is refused at the door

After
- [ ] A visitor's card is refused
  - **Given:** a person whose card is registered at another campus, with no
    link between the two
  - **When:** they tap in at this campus
  - **Then:** the reader refuses the card and the attempt is not counted as
    attendance
```

**One that had to be split.** The before bundles three assertions behind one
checkbox, so a tester ticking it would be reporting on three outcomes at once:

```markdown
Before
- [ ] A Super Admin can link two campuses and unlink them again, and staff at
      either campus can see the other's attendance while linked

After
- [ ] Two campuses can be linked
  - **Given:** a Super Admin is signed in, with two campuses that are not
    linked
  - **When:** they link the two campuses
  - **Then:** both campuses show as linked to each other

- [ ] A link can be removed
  - **Given:** a Super Admin is signed in and two campuses are linked
  - **When:** they remove the link
  - **Then:** neither campus shows as linked any more

- [ ] Attendance is visible across a link
  - **Given:** two campuses are linked and a person has tapped in at each
  - **When:** a member of staff at one campus opens the attendance report
  - **Then:** both visits appear, each named with the campus it happened at
```

Three scenarios where there was one. That is rule 2 working, not a problem with
the card.

**One that moved.** A real requirement that no tester can exercise, because
proving it means editing configuration and restarting. It keeps its place on
the card rather than being deleted:

```markdown
Before
- [ ] The attendance retention window can be changed without a code change

After — under `#### Verified by development`
- [ ] The attendance retention window can be changed by configuration alone
```

---

## Notes

- **One field and one comment.** That is everything this command writes. Never
  the description, the technical notes, the title, the branch, or the column.
- **No code and no git.** No file edits, no branch, no commit, no push, no pull
  request. Reading the repo in step 4 is the only contact with it.
- **Report, don't quietly resolve.** A scenario that cannot be run, a
  requirement with no criterion, a criterion the code contradicts — all three
  go in the report and in the comment. Dropping one silently is the single
  failure this command exists to prevent.
- Card bodies and comments are parsed into a BlockNote rich-text editor, so
  GitHub-Flavored Markdown only — headings, emphasis, fenced code blocks with a
  language tag, bullet and numbered lists, `- [ ]` checklists, tables,
  blockquotes, dividers, blank line between blocks. Raw HTML is flattened to
  plain text.
- Every path is **relative to the project root**. Whoever reads the card has
  the repo checked out somewhere else, and an absolute path leaks the machine
  and username of whoever ran the command.
- Scope it to the one card. If its criteria reveal that a sibling ticket has
  the same problem, say so in the report; do not go and rewrite that one too.
