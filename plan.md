# Agentsplus Worklog — Implementation Plan

## Product direction
A private-to-the-company work log where Agentsplus staff record what is complete, in progress, blocked, or still outstanding. Manus OAuth provides sign-in. On first sign-in, each user joins the shared Agentsplus workspace and sees its seeded work board. The application is a standalone work app with an editable website URL and an “Open store” shortcut; do not guess the domain or claim a direct ecommerce integration until the exact URL and platform are known.

## Implementation approach
- Keep the initialized React + Vite frontend, Express/tRPC server, Drizzle ORM, and managed MySQL database. Preserve the starter’s real Manus OAuth and application session validation; all board, people, and inbox data is served through authenticated server procedures.
- Model workspaces and membership, boards, collapsible colored groups, people with names and roles, board items, standard and custom columns, custom item values, per-board automation settings, inbox notifications, and idempotent digest run records. Deleting a custom column removes its saved values in the same server operation.
- Create the shared Agentsplus workspace idempotently and enroll new users on first authenticated access. Seed one “Agentsplus Work Log” board with four groups, about 18 realistic work items, five people, varied statuses, dates, priorities and notes, plus three intentionally overdue items. Seed/repair only missing demo records; never overwrite a user’s edits.
- Implement a common filtered board dataset and inline edits for Table, drag-and-drop Kanban, due-date Calendar with an undated side list, and resizable/shiftable Timeline views. Search, owner and overdue-only filters apply consistently across views. Keep interaction feedback immediate and durable.
- Use Manus’s managed LLM API to turn a one-sentence project brief into a validated new board with groups, 10–20 items, names/roles for owners, and realistic future start/due dates. Store AI results through the same board model and allow edits afterward.
- On transitions to Done, write an in-app inbox notification for the item owner. For overdue digests, create a board-scoped scheduled callback at 00:00 UTC (08:00 Asia/Singapore), show board-level enable/disable, Run now, and a run log. Authenticate callbacks using the documented scheduler ticket flow. Persist a unique board + Singapore-local digest date run key and per-owner delivery records transactionally so scheduler retries cannot duplicate a digest. The digest reports only past-due items whose status is not Done.
- Add the exact **newagentplusstore** website URL as editable workspace settings, with a persistent store link in the app. Do not embed into or modify the external store until its URL and platform/integration method are supplied.

## Project structure
- `client/src/pages/Home.tsx`: app shell, workspace/board selection, filters, view navigation, and signed-in states.
- `client/src/components/board/`: table, Kanban, calendar, timeline, item editor, group controls, column manager, and shared status/priority primitives.
- `client/src/components/settings/`: website connection, automation switches, digest run log, and inbox.
- `client/src/lib/`: tRPC client, board types, date/time helpers, drag interactions, and view/filter utilities.
- `server/routers/`: authenticated workspace, board, item, column, inbox, automation, AI generation, and connection procedures.
- `server/db.ts` and `drizzle/schema.ts`: typed query helpers and durable relational data model.
- `server/_core/`: preserve starter auth; add the scheduled-work HTTP callback alongside existing API routes.
- `drizzle/`: additive schema migration and idempotent demo seed/repair logic.
- `public/manus-routes.json`: authoritative page-route manifest synchronized with implemented routes.

## Design
- **Unselected styles:** editorial ledger / dense studio tooling (0.08); warm industrial field manual (0.05); quiet monochrome control room (0.03).
- **Chosen style — editorial ledger.**
- **Design Movement:** Contemporary editorial operations software: the clarity of a typeset register paired with the speed of a spreadsheet.
- **Core Principles:** High information density; strong column alignment; status at a glance; low-friction inline editing.
- **Color Philosophy:** Warm off-white and graphite provide a quiet paper-like base. Burnt vermilion `#C65A3A` is the ownable Agentsplus accent—used for the logo mark, selected view, and AI action, never for ordinary status semantics. Status and priority colors remain distinct and consistent.
- **Layout Paradigm:** Fixed narrow workspace rail, compact board header and controls, then a full-width working surface; board content takes priority over decorative chrome.
- **Signature Elements:** Vermilion bracket-like “A+” monogram; thin ledger rules; narrow colored group rails.
- **Interaction Philosophy:** Edit cells in place, preserve keyboard-friendly controls, keep changes visible and undoable where practical; drag only where the view naturally communicates movement.
- **Animation:** Short 120–180 ms transitions for menus, inline edit confirmation, drag states, and dialogs; no ambient motion or entrance animation.
- **Typography System:** Inter for compact interface text and IBM Plex Mono for dates, IDs, and data-like details. Small labels; readable task titles; restrained weight changes.
- **Brand Essence:** The practical record of what Agentsplus has done and what still needs doing. Personality: exact, calm, accountable.
- **Brand Voice:** Direct and operational. Example lines: “What’s moving this week?” and “Nothing gets lost between done and next.”
- **Wordmark & Logo:** Custom typographic Agentsplus wordmark with a compact vermilion A+ ledger-mark, built as a crisp vector mark rather than an illustration.
- **Signature Brand Color:** Burnt vermilion `#C65A3A`.

## Scope and constraints
The app includes editable Table, Kanban, Calendar, and Timeline views; standard status/owner/start/due/priority/notes fields; custom text/number/date/status/person columns; shared search/owner/overdue filters; a shared workspace and seeded board; Manus AI board creation; completion inbox notifications; and per-board digest automation with idempotency, Run now, and a log. The external store connection remains a configurable URL/link, not a claimed integration, until the actual URL and platform are available. Automated scheduled execution requires a published app with the callback route deployed; the UI will expose setup/run state honestly if publication or scheduler registration is unavailable.
