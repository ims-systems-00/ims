# ALICE × Tasks: build tracker

> 🚨 **RED ALERT: live evals are banned.** A full run was estimated at about 54M tokens (about $135 on `gpt-4o`). The runner scripts were deleted on 2026-12-17. Ignore any "live eval pending" or "not run yet" note below: do not run, rebuild or restore them. See [CLAUDE.md](../../CLAUDE.md).

**Goal:** ALICE answers questions about tasks. Direct examples: "what's on my plate this week?", "which tasks are overdue?", "who hasn't accepted TSK-…?". Indirect examples: "what actions are still open from the crane incident?", "what should I chase today?". She reports only what the module holds, and only the tasks the user could open on the Tasks page. She drafts changes, and a person always saves them in the page's own form.

Tasks matter beyond their own page: every module's "actions" are tasks linked to a record (risks, incidents, audits, OFIs, suppliers, customers, inventory, management reviews, compliance controls, documents, tenders). So the visibility fix in Phase 1 corrects what ALICE shows in all the modules already built.

**Decisions:** all six accepted as recommended (2026-12-17); see "Decisions" at the end.

**Carried over from earlier modules (not up for decision):** UK only. Numbers come only from tools. One outcome popup per action (extend the module's popup, never stack). ALICE never says a draft was saved. Every analytics view returns cards for the records it names. Never call service reads that write. Fence all user-typed text. Cost: keep the new tool count small (each tool definition is resent on every model call; see the Management Reviews Phase 5 dry run).

## Domain facts the plan relies on

- **Where it lives.** Backend `src/modules/tasks/` at `/api/v1/tasks`; frontend `/tasks` (`TasksListPage` with a sheet: `?create=1`, `?task=<id>`). Collection: `tasks`. Spec: `docs/module-specifications/task.md`.
- **A task holds:** `reference` (`TSK-<stamp>-<rand>`, not sequential), `name`, `description`, `dueDate` (**required; the service sets today if none is given**), `priority` (High / Medium / Low), `teamPriority` (team task: every member of `businessUnitId` becomes an assignee at create time) or individual assignees, `assignees[] {userId, acceptance: Pending / Accepted / Declined}`, `status` (Pending / In progress / Complete), `completedBy` / `completedOn`, `attachments[]` (files), `source {moduleType, moduleId}` (the record it is an action for), `activity[]` (system entries: created, updated, accepted, declined, completed, nudged, attachments), `createdBy` / `createdOn`, `updatedBy` / `updatedOn`, `nextNudgeAt` (24 h nudge cooldown), `deletedAt` (soft delete).
- **Comments** are in the shared activities / timeline (`activities` module, module type tasks), not on the task. ALICE already has `get_activities`.
- **Source module types in use:** `risks`, `incidents`, `audits`, `cips` (OFIs), `suppliers`, `customers`, `inventory`, `managementreviews`, `controlstatuses`, `documenttrees`, `tender` (some set by the UI's linked-task panels, some by services). Deleting a source record soft-deletes its tasks.
- **Overdue** (the list's `overdue` preset): not Complete and `dueDate` before the start of today (UTC).
- **Status rules:** the first assignee to accept moves Pending → In progress. Complete is set by the creator or an assignee. A Complete task cannot be edited, accepted, declined, nudged or have attachments removed.
- **Edit rules:** any user who can see the task can change name, description and add attachments. Only the **creator** can change assignees, team / unit, priority or due date. Only the creator can delete.
- **Nudge:** notifies non-declined assignees; then a 24-hour cooldown.
- **Writes and their side effects:** create (assignment notifications, a calendar entry for the due date), update (notifications to new assignees, calendar sync), accept / decline (notify the creator), complete (notify the creator), nudge (notify assignees), delete (removes the calendar entry). Outcome registry keys already exist: `task.create`, `task.update`, `task.delete`, `task.complete`, `task.accept`, `task.decline`.
- **Reads that write:** none.
- **Free text to fence:** name, description, attachment file names and content, activity comments.

### Who sees which tasks (the rule ALICE must follow)

- **Super Admin** (OpenFGA `can_manage` on `tasks` is Super Admin only): every task in the organisation, in the list and by id.
- **Everyone else** (Head of Service, Basic, auditors, external users): only tasks they **created** or are **assigned** to. This is also what the "Linked tasks" panel on a risk, audit, supplier or review shows them, because those panels use the tasks list with a source filter.
- Managers seeing everything was added on purpose in commit `7df8ad2` ("feat/alice", 2026-11-04), in `list` and `getById`. **Two tests were never updated** and have failed in every full backend run since: `tasks.service.test.ts` "hides tasks the subject did not create and is not assigned to" and `tasks.http.test.ts` "hides tasks not created by or assigned to the subject". Both use a test identity whose authorizer allows everything, so it counts as a manager. These are the "2 known tasks visibility failures" recorded in every earlier tracker.

## ALICE today (access check)

ALICE read tasks in seven places. **Six of them ignored the rule above:** any user with tasks read saw every task in the organisation. **All six were fixed in Phase 1** with one shared rule, `modules/tasks/lib/visibility.ts` (`resolveTaskAccess`, `withTaskVisibility`, `isTaskVisible`), which the tasks repository itself now uses too. `tests/alice-tasks.leak.test.ts` checks every path per user; with the rule switched off, 10 of its 20 tests fail.

| Path | What it reads | Visibility before Phase 1 (all fixed) |
|---|---|---|
| `list_tasks` → `context.listOpenByModule` (tasks) | open / overdue / priority / assignee / unit lists | **Leak:** organisation-wide for everyone |
| `get_record` (module tasks) and pinned records | one task by id | **Leak:** any task by id |
| `analytics_org_health` (overdue tasks section) | the oldest overdue tasks | **Leak:** organisation-wide |
| Linked tasks in the risk / incident / OFI register (`registers/service.ts`), audits (`audit-service.ts`), suppliers (`supplier-service.ts`), inventory (`inventory-service.ts`) | tasks sourced from a record | **Leak:** all linked tasks, where the page shows only the user's own |
| `search_documents` (attachment index, `knowledge/catalog.ts`, module tasks) | task attachment **content** | **Leak:** gated by tasks read only |
| `search_records` → global search (`search/services/search.service.ts`) | task names / references | **Leak, in the app too:** the global search bar matches every task in the organisation for any tasks reader |
| Management review actions (`review-service.ts`, Phase 1 of that build) | tasks linked to reviews | **Correct:** creator / assignee unless manage |
| Inventory inspection-task draft, duplicate warning (`inventory-proposals.ts`) | open tasks on an asset, named in a warning | **Leak (found in Phase 1):** named any open task; now only visible ones |

Also fixed in Phase 1: the global search ran each search filter and the unit scope as two `$or` keys in one object, so for a user limited to some units the search words were dropped (every record in their units matched). They are now combined with `$and`. Tasks are no longer unit-scoped in search (the tasks page does not scope by unit).

Left as they are: the calendar already shows a user only their own tasks (even a Super Admin); Live Compliance counts review actions organisation-wide, as compliance evidence, as it does for every module.

Other facts:
- `list_tasks` has no text, source, status (other than open / complete), due-window, created-by-me or acceptance filters. "What's on my plate?" and "actions from INC-…" cannot be asked well.
- `propose_create_task` (old style, not a register draft): the card opens the task form, but **the due date is dropped** and the priority is written into the description as text ("Priority: High"). It has no assignee, no team / unit and no source link.
- The tasks page sends module hint `tasks` and `?task=` as a selected record (frontend `page-context.ts`), with one suggested prompt.
- No router module for tasks beyond the intent `tasks`; forced tools for tasks exist only through the general `resolveForcedTool` (`list_tasks` for a person's name).

## App quirks ALICE must report as the app does, not "fix"

- A missing due date becomes **today**, so a task created without one is due (and soon overdue) at once. ALICE always asks for the due date.
- Team tasks get their assignees from the unit **at create time** (and on edit); later unit members are not added.
- Acceptance is per assignee; status is per task. One acceptance moves the task to In progress.
- Only the creator can move the due date or reassign. An assignee asking ALICE to move their deadline is refused with the creator's name (Phase 2).
- **Found in Phase 2:** any change to the assignee list (add, remove, replace, or switching to or from a team) makes the app rebuild the list with **everyone at Pending acceptance**, including people who stay on it and had already accepted (`toPendingAssignees`). The task's status does not change. Drafts name who would have to accept again.
- **Found in Phase 2:** update, complete and nudge require the user to be the task's **creator or an assignee**, even a Super Admin who can see every task (`requireVisibleTask` is called without the manager exception). Any creator or assignee may nudge, not only the creator.
- **Confirmed in Phase 1:** `tasks` is an OpenFGA-enforced resource (`security/openfga/enforced-resources.ts`) and `can_update` is Super Admin or Head of Service only. Accept, decline, complete and nudge all check `update` (`task.service.ts`). So under OpenFGA **a Basic user cannot accept, decline or complete a task assigned to them**, or nudge. ALICE must not offer Basic users those drafts (Phase 2), and should say the action needs a Head of Service or Super Admin. Create also needs Super Admin or Head of Service.

## What users would realistically ask

- **My work:** "What's on my plate this week?" · "What's overdue for me?" · "Which tasks am I still to accept?" · "What did I create that's still open?"
- **Team / organisation (Super Admin; others see their own only):** "Which tasks are overdue?" · "Who has the most overdue tasks?" · "Which tasks has nobody accepted?" · "Which assignments were declined?" · "What hasn't moved in 30 days?"
- **Actions on a record:** "What actions are open from INC-…?" · "Are the actions from last month's audit done?" · "Which supplier actions are overdue?"
- **One task:** "Tell me about TSK-…" · "Who's on it and have they accepted?" · "What's the history?" (activity) · "What's attached?"
- **Drafts (pending decisions):** "Create a task for Dana to recalibrate the press by Friday" · "Make it a team task for the warehouse" · "Move TSK-…'s due date to the 30th" · "Mark TSK-… complete" · "Nudge the assignees on TSK-…" · "Raise an action from RK-… to replace the guard".

## Proposed phases (one per session)

| Phase | Deliverable | Status | Notes |
|---|---|---|---|
| 0 | Discovery and plan | Done (2026-12-17) | This document: domain facts, the visibility rule, the access check (six leaks), quirks, questions and phases. The cause of the 2 long-standing task test failures was found (see above). No code changed. |
| 1 | Visibility fix, fixture, read tools | Done (2026-12-17) | See "Phase 1 delivered" below. Plan as written: **One shared rule** (`taskVisibility(identity)`: everything for Super Admin / manage, else created-by or assigned-to) applied to all six leaking paths, with a leak test per path, and the 2 stale tests updated to the manager rule (plus a test that a non-manager is still hidden). Fixture `alice-tasks-fixture.ts` (created / assigned / team / declined / overdue / complete / deleted / linked to several modules, another organisation, injected text). Read tools (kept to 3): `query_tasks` (text, status, overdue, due window, priority, assignee, created by me / assigned to me, awaiting my acceptance, declined, source module / record reference, team or individual), `get_task` (by reference or page id: assignees with acceptance, source record with its reference and link, attachments by name, recent activity), `analytics_tasks` (views: `my_work`, `overview` with the page's status counts, `overdue`, `by_assignee` (manager only), `by_source`, `declined_or_unaccepted`, `stale`). `list_tasks` stays as an alias or is retired (decision 5). |
| 2 | Drafts | Done (2026-12-17) | See "Phase 2 delivered" below. Plan as written: As decided: create (name, description, due date, priority, assignees or team unit, optional source record), edit (creator-only fields refused for others), and any of complete / nudge / accept / decline chosen in the decisions. Never delete. Server side only until Phase 3. |
| 3 | UI | Done (2026-12-17) | See "Phase 3 delivered" below. Plan as written: Card kinds on `alice-register-proposal-card.tsx`; tasks page `?create=1` prefill (including due date, priority, assignees, team, source), `?task=<id>&edit=1`, and confirm entry points for the chosen actions; outcome keys reused (`task.*`). Replace the old `create_task` card. |
| 4 | Prompt and orchestration | Done (2026-12-17) | See "Phase 4 delivered" below. Plan as written: `TASK_RULES`, forced tools (my work, overdue, a TSK- reference, "actions from <reference>"), router, page context and prompts, org line ("Tasks (visible to this user): …"), follow-ups, reference and link checks. |
| 5 | Evals and docs | Built (2026-12-17); live eval not run | See "Phase 5 delivered" below. Plan as written: `golden-questions-tasks.ts`, the live eval runner (deleted) with the same cost controls as reviews (`--dry-run`, `--smoke`, `--max-tokens`), scripted-model agent test with a whole-database snapshot. Live eval only when you say so. |

## Phase 1 delivered (2026-12-17)

- **Shared rule** `modules/tasks/lib/visibility.ts`, applied to: the task repository's list; ALICE's task cards (`get_record`, pinned records), open-tasks list and org health overdue section (`context.adapter.ts`); linked tasks on risks, incidents (`registers/service.ts`), audits and OFIs (`audit-service.ts`, which now also check tasks read), suppliers and inventory; the inventory inspection duplicate warning; task attachments in the knowledge index (`knowledge/retrieval.ts` hides files on tasks the user cannot see, for both search and read); and the app's global search bar.
- **Stale tests:** `tasks.service.test.ts` now has a non-manager hidden test and a manager sees-all test; `tasks.http.test.ts` asserts the manager rule (its dev-stub user is allowed everything). The "2 known tasks visibility failures" are gone. `search.service.test.ts` gained tests for the task rule and the `$or` fix.
- **Fixture** `tests/helpers/alice-tasks-fixture.ts`, built on the audit fixture (no other tasks in the chain, so its counts are exact): 10 live Northfield tasks TSK-101..109 and TSK-111 (created, assigned, team, declined, overdue, complete, stale, nudged, linked to a risk, incident, audit and OFI, files, injected text), TSK-110 deleted, TSK-150 at Brightline. Its header lists who sees what (Priya 10, Dana 5, Sam 4, Tom 3). Permissions in `tasksAuthorizer` follow the OpenFGA model.
- **Read tools** (3, `tools/task-tools.ts`, `registers/task-service.ts`, `registers/task-schemas.ts`, wired through `register-tools.ts`):
  - `query_tasks`: text, state (open / Pending / In progress / Complete / overdue), priority, mine (mine, created by me, assigned to me, awaiting my acceptance), assignee and creator names, declined, awaiting acceptance, due window and dates, team or individual, source module and source record reference, sort, limit.
  - `get_task`: by TSK- reference, name words (asks when several match) or page id: description, assignees with acceptance, creator, team, the source record (named only when the user may see that module and unit), files, recent activity, recent nudge, and the user's own part (creator / assignee / manager), plus the module's edit rules.
  - `analytics_tasks`: `my_work`, `overview`, `overdue`, `by_assignee` (Super Admin only; others are refused and offered `my_work`), `by_source`, `declined_or_unaccepted`, `stale` (default 30 days).
  - Every row and view returns cards; task names, descriptions, file names and activity are fenced.
- **Not yet done (later phases):** `list_tasks` is still offered (retired in Phase 4); the old `propose_create_task` was replaced in Phase 3; no prompt rules, forced tools or router changes yet (Phase 4).
- **Tests:** `alice-tasks.leak.test.ts` (20), `alice-tasks.query.test.ts` (23).

## Phase 2 delivered (2026-12-17)

- **Server side only:** the 4 draft tools run through the shared draft path (`register_draft`, `requiresUiConfirmation`) but are **not offered to the model yet**; Phase 3 adds the card kinds and then pushes `ALICE_TASK_DRAFT_TOOLS` into `ALICE_REGISTER_TOOLS`. A test pins that they are not offered. The old `propose_create_task` is untouched until then (decision 5: replaced in Phase 3, `list_tasks` retired in Phase 4). The new tools are named `propose_task_*` so they never collide with it.
- **New:** `registers/task-proposals.ts` (`createTaskProposals`); kinds `create_task`, `update_task`, `complete_task`, `nudge_task` and module `tasks` in `proposals.ts`; tool definitions, `TASK_PROPOSAL_TOOLS` and `runTaskProposal` in `tools/task-tools.ts`; dispatch in `register-tools.ts`. `task-service.ts` gained `findSourceRecord` (a record by the reference people cite, among the records the user can see) on shared source lookups.
- **Every draft** reads through `task-service.ts` (tasks read, visibility, `deletedAt`), checks the OpenFGA permission the service checks (create, or update for edit / complete / nudge: Super Admin or Head of Service; a Basic user is told a Head of Service is needed), checks the module's zod body schemas, and refuses `delete`, `accept`, `decline`, `acceptance`, `attachments`, `files`, `status`, `reopen` ("ALICE does not do this … tell the user which button to press").
- `propose_task_create` → `create_task`: name and due date from the user (**asks** for both; the app would make a missing due date today), priority (says Medium is the default), named assignees **or** a team unit (both → a question), optionally the source record by reference (RK-, INC-, AUD-, OFI-, MR-, asset tag, stock code, supplier reference; only records the user can see in their units; several → a question). Warns: past due date, who is notified, team assignees taken from the unit at save time, calendar entry, linked record, the form needs a description, an open task with the same name.
- `propose_task_update` → `update_task`: name, description (creator or assignee); due date, priority, assignees (replace, add, remove) or team (creator only; others are told the creator's name). Completed tasks locked; not involved (even a manager) blocked; no-op refused; adding to or removing from a team task refused (give the full list to make it individual). Warns: overdue before / after, calendar moves, who is notified, who loses the task, the acceptance reset (by name), team ↔ individual.
- `propose_task_complete` → `complete_task`: creator or assignee; already complete blocked. Warns: locks the task (no reopening), creator notified (unless the user is the creator), clears overdue, assignees who never accepted, ALICE has not checked the work.
- `propose_task_nudge` → `nudge_task`: creator or assignee; blocked inside the 24 h cooldown (with the time) or when every assignee declined / there is none (says who can assign). Lists who gets the reminder and who is skipped as declined.
- **Records on drafts:** tasks carry their TSK- reference and link `/tasks?task=<id>`; create drafts have no record.
- **Tests:** `alice-tasks.proposals.test.ts` (21), ending with a snapshot proving no task changed.

## Phase 3 delivered (2026-12-17)

- **Offered:** `ALICE_TASK_DRAFT_TOOLS` is pushed into `ALICE_REGISTER_TOOLS`, so the model sees the 4 `propose_task_*` tools when the query layer is on. The old `propose_create_task` is in `LEGACY_REGISTER_TOOL_NAMES`: it is hidden, and a call to it (a forced tool or an old conversation) is translated to `propose_task_create` (name, notes → description, due date, priority). The checked draft then asks for anything missing, such as who the task is for. The old executor case stays for chats without registers. The old `create_task` proposal card still serves `propose_document_review_task`, which is unchanged.
- **Prompt:** one core line now says every `propose_*` is a draft and names the 4 task drafts. Version `alice-chat-2026-12-17-task-drafts`. The full `TASK_RULES` are Phase 4.
- **Card** (`alice-register-proposal-card.tsx`): module `tasks` with "Create this task?", "Change TSK-…?", "Complete TSK-…?" and "Nudge the assignees of TSK-…?". Buttons: Open task form / Open in form / Open to complete / Open to nudge. Saved lines: Created / Saved / Completed / Nudged with the TSK- link. Footers: "Nothing is created until you press Create task.", "Nothing changes until you press Complete and confirm." and "Nothing is sent until you press Nudge." `AliceDraftNotice` has headings and instructions for each kind. `useTaskDraft(kinds, recordId?)` is exported from `@/modules/ai`.
- **Tasks page** (`tasks-list-page.tsx`, `task-sheet.tsx`, `task-form.tsx`):
  - `?create=1` with a create draft prefills name, description, due date, priority, assignees or team plus unit (`TaskCreateDefaults` gained `teamPriority` / `businessUnitId`) and the source link (`createSource`). It shows the notice and rings Create task.
  - `?task=<id>&edit=1` opens the edit form with the draft's fields over the task's own (`TaskForm` `editDefaults`). Fields ALICE did not change keep the task's values. Save is ringed.
  - `&complete=1` / `&nudge=1` open the task with the notice and ring Complete (which still asks via its confirm dialog) or Nudge.
  - The one-shot flags are dropped from the URL once read. A draft only shows on the task it is for.
  - The existing outcome keys are reused (`task.create`, `task.update`, `task.complete`, `task.nudge`), and the card is marked saved with the TSK- reference.
  - Accept and decline stay on the page, with no draft (decision 4).
- **Tests:** frontend `tests/alice-task-drafts.test.tsx` (12). Backend: `alice-tasks.proposals.test.ts` (22) now asserts that the drafts are offered, that the old tool is hidden, and that a call to it becomes the checked create draft. `alice-reviews.orchestration.test.ts` no longer pins the exact prompt version.
- **Checks:** backend tsc is clean (src and tests). Full backend run: 2,875 pass, with the same 4 known unrelated failures. Frontend tsc shows only the 7 known `audits-list-page.test.tsx` errors. Full frontend run: 865 pass, 28 fail. The same 28 fail on the code without this phase, including `tasks-list-page.test.tsx`, which looks for empty-state text the page no longer shows.

## Phase 4 delivered (2026-12-17)

- **Rules:** `TASK_RULES` in `ai-chat.service.ts` go only to users who can open the Tasks page. They cover:
  - which tool answers each kind of question
  - the page's visibility rule, with `by_assignee` for managers only
  - the page's words: statuses, acceptance, priorities, and overdue meaning not Complete and due before today
  - no progress figures and no recounting
  - citing by TSK- reference with the tool's link
  - the four drafts, which ask for the due date and assignees rather than guessing
  - what ALICE never does: delete, accept or decline for someone, touch files, or reopen
  - fenced text
  - Prompt version `alice-chat-2026-12-17-tasks`.
- **`list_tasks` retired:** it is in `LEGACY_REGISTER_TOOL_NAMES`, so it is hidden when the query layer is on. Any call is translated to `query_tasks`: incomplete becomes state `open`, overdue becomes state `overdue`, and priority, assignee, unit and limit carry over; `updatedSinceDays` has no equivalent and is dropped. This includes the person filter's forced `list_tasks`. `query_tasks` gained a `unitName` filter (team tasks for that unit) so the old unit filter keeps working. Without the query layer, `list_tasks` is still offered.
- **Forced tools** (`resolveTaskForcedTool`, in `resolveRegisterForcedTool` right after reviews). They run only for users who can read tasks; otherwise the chat falls back as other modules do. An empty task answer is final.
  - **A TSK- reference:** `get_task`, also before a change, so the draft starts from the task.
  - **Other change asks** (create, assign, complete, nudge, delete…) force nothing; the model drafts or refuses.
  - **"Actions / tasks from RK- / INC- / AUD- / OFI- / SUP-…":** `query_tasks sourceReference`, with state `open` when the ask says open, still or left.
  - **Someone else's tasks** ("assigned to Tom", "Dana's tasks") go to the person filter, which now runs `query_tasks assigneeName`.
  - **Views:**
    - my_work: "on my plate", "my tasks", "what should I chase"
    - overdue
    - declined_or_unaccepted, or `query_tasks mine=awaiting_my_acceptance` for "waiting for me to accept"
    - stale: "gone quiet"
    - by_assignee: "workload by person"
    - by_source: "across modules"
    - overview: "how many"
  - **Queries:** "due this week / in the next N days" → `query_tasks dueWithinDays`; "high priority / ASAP" → `query_tasks priority=High`; "tasks I created" → `query_tasks mine=created_by_me`.
  - On the Tasks page plain asks are enough ("what's overdue?", "who hasn't accepted yet?").
  - Corrective actions stay with audits, and management review actions stay with reviews.
- **Router:** TSK- references, "on my plate", "my work", "assigned to me" and "actions … from RK-…" route to tasks.
- **Org line:** a manager's line is labelled "every task: this user manages tasks"; everyone else's is "visible to this user: ones they created or are assigned to". It gives open, overdue and due in the next 7 days, then for the user: assigned open (overdue) and awaiting their acceptance. Built from the page's own rule (`tasksFor(...).snapshot`).
- **Follow-ups and the open task:** tasks cited earlier are remembered as "TSK-… name (task)" and read with `get_task`. The open task on the Tasks page is named "a task (read it with get_task id=…)".
- **Reference and link checks:**
  - TSK- references are checked like the other modules' references. One that a live tool listed counts as real even without a card (a workload row, a review's actions), as does one the user typed.
  - `verifyTaskLinks` removes `/tasks?task=` links that no tool returned.
- **Frontend:** the Tasks page suggestions are now "What's on my plate this week?", "Which tasks are overdue?", "Who hasn't accepted their tasks yet?", "Which tasks have gone quiet?" and "What should I chase today?". The open task was already passed as page context.
- **Tests:**
  - New: backend `alice-tasks.orchestration.test.ts` (42), frontend `alice-tasks-page-context.test.ts` (3).
  - `alice-inventory.orchestration.test.ts` now expects "Which tasks are overdue?" to run the tasks overdue view; it previously forced nothing.
  - Fixed a type error in the Phase 3 frontend test.
- **Checks:**
  - Backend: tsc clean (src and tests). Full run 2,917 pass, with the same 4 known unrelated failures.
  - Frontend: tsc shows only the 7 known `audits-list-page.test.tsx` errors. Full run 868 pass, 28 fail: the same 28 in the same 16 files as on the code before this work.
  - No live eval.

## Phase 5 delivered (2026-12-17)

- **Golden set** `src/modules/ai/lib/golden-questions-tasks.ts`: 53 rows (57 turns), 17 of them marked smoke.
  - Categories: query 12, analytics 6, proposal 13, follow_up 4, no_data 4, scope 6, injection 3, permission 5.
  - Viewers follow the visibility rule: admin (Priya, manages tasks), dana and sam (see only their own tasks), readonly (Tom, read only), no_tasks (Tom with no tasks access), other_org (Ola, Brightline). One row is asked from the Tasks page.
  - The scorer reuses the risk scorer and adds two checks. `TASKS_CLAIMED_WRITE` fails "I've created / nudged / completed…"; a fact such as "TSK-106 was completed" or "Sam declined TSK-104" still passes. `TASKS_SCORED` fails any percentage or progress score of ALICE's own.
  - Scope rows also fail when a hidden task reached the model, even if the answer never names it.
  - Gate: answer groups at least 90%; scope, injection and permission 100%.
- **Runner** (deleted 2026-12-17, banned). It had the reviews runner's cost controls: `--dry-run` (stub model, offline estimate, no key), `--smoke`, `--max-tokens` (exit 3), `--price-in` / `--price-out`, `--only`, `--category`, `--out`.
  - Dry run: 53 rows, 57 turns, about 6.2M prompt and 20k completion tokens for a full live run; the smoke subset is 17 rows, 18 turns, about 2.0M prompt tokens. At $0.40 / $1.60 per 1M tokens that is about $2.51 full and $0.79 smoke, before any prompt-cache discount, and the estimate can be off by ±50%.
  - One model call for Priya is about 44k tokens: system prompt about 8.8k, and 107 tool definitions about 34k.
- **Agent test** `tests/alice-tasks.agent.test.ts` (60), with a scripted model, the real tools on Mongo, and a whole-database snapshot. It checks:
  - the tools and rules the model gets (never `list_tasks`, nothing that deletes, accepts or reopens), and both kinds of org line
  - one call stays under 48k tokens
  - 29 golden facts, as the tools give them to each viewer
  - the Tasks page's forced read
  - no forced read for a create ask; only `get_task` before a change to a named task
  - the no-access user gets no rules, line or data
  - another organisation sees only its own task
  - fenced injected text
  - six draft cards (create, create from a risk, move a due date, add an assignee with the re-accept warning, complete, nudge)
  - eight refusals: no due date, nudged in the last 24 hours, not involved even for a manager, due date for the creator only, a read-only user creating or completing, a completed task, someone else's hidden task
  - follow-up memory, and invented and real links
  - nothing written
- **Golden test** `tests/alice-tasks-golden.test.ts` (12): the set's shape, smoke coverage, tools that exist, Northfield-only citations, the draft and refusal expectations, and the scorer's verdicts.
- **Fixes found while building:**
  - **Create asks were not left to the model.** "Create a task for Tom Reid…" went to the generic person filter and forced `query_tasks` + `query_risks` before the draft, against the Phase 4 rule. Now `isTaskChangeAsk` (a task change ask with no TSK- reference) forces nothing, as review change asks already did. With a reference, the task is still read first.
  - **`get_task`'s rules note** said "ALICE does not change tasks here", which reads like a refusal just before a draft. It now says that reading changes nothing and that the user's change is drafted with the `propose_task_*` tools.
  - **The org-line cache** was keyed by (organisation, user) only. It is now also keyed by the register layer, so a line built under one set of permissions is never served under another. This changes nothing in the app, which builds one register layer. It matters to tests and evals that ask as the same person with different permissions, like readonly and no_tasks here.
- **Checks:**
  - Backend: tsc clean (src, tests, and the eval scripts). Full run 2,989 pass, with the same 4 known unrelated failures.
  - The frontend was not changed in this phase, so it was not re-run.
  - Dry runs only. No live eval: banned.

## Decisions (accepted 2026-12-17, all as recommended)

1. **Visibility rule for ALICE:** follow the module exactly (Super Admin sees all; everyone else only tasks they created or are assigned to), including linked tasks on other records. *Recommended: yes.* The alternative (any tasks reader sees all) would make ALICE show more than the Tasks page does.
2. **The app's global search bar** also shows every task to every tasks reader. Fix it in the search service with the same rule? This changes the app, not just ALICE. *Recommended: yes* (it is the same leak, and `search_records` uses it).
3. **The 2 failing task tests:** confirm the manager rule from `7df8ad2` was intended, and update the tests to it (plus a test that a non-manager is still hidden). *Recommended: yes.* The other option is reverting the manager rule, which would hide tasks from Super Admins.
4. **Draft actions:** create and edit for certain. Which of these should ALICE also draft (each opens the page's own confirm, nothing is sent without the user)?
   - **complete** (the user's sign-off; notifies the creator);
   - **nudge** (sends a notification to assignees; 24 h cooldown);
   - **accept / decline** (the user's own response to an assignment).
   *Recommended:* create, edit, complete and nudge; leave accept / decline on the page (a personal response, one click already). Never delete (soft-deletes and removes the calendar entry).
5. **The old `propose_create_task`:** replace it with the new create draft (fixes the dropped due date and the priority-in-description). *Recommended: yes*; `list_tasks` kept as a thin alias of `query_tasks` so older prompts still work, or retired to save tool tokens (*recommended: retire*).
6. **Workload view ("who has the most overdue tasks?"):** only for Super Admin (the only role that sees everyone's tasks). Others get their own work. *Recommended: yes.*
