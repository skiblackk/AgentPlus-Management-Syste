# Agentsplus Worklog — Delivery Outcomes

## 1. Manus sign-in, shared workspace, and seed data
- Users sign in with Manus login; preserve the starter’s real OAuth and validated application session behavior.
- A workspace has boards. Every new authenticated user joins the shared Agentsplus demo workspace.
- Seed one board titled “Agentsplus Work Log” for recording completed and outstanding company work; it has four groups, about 18 items, five people with names and roles, and a mix of statuses.
- Include three overdue items. Demo seeding is idempotent and does not overwrite edits made by users.

## 2. Board data, inline editing, and custom columns
- A board has collapsible groups; every group has its own color and contains item rows.
- Every item has status, owner, start date, due date, priority, and text notes.
- Status labels are Not started (gray), Working on it (amber), Stuck (red), In review (blue), and Done (green). Priority is displayed as labeled values Critical, High, Medium, and Low.
- Users can add custom columns of type text, number, date, status (with their own labels and colors), or person. Deleting a custom column also deletes its saved item values.

## 3. Board views and shared filters
- Provide four editable views of the same board: Table, Kanban, Calendar, and Timeline. Changes in any view update the same underlying items.
- Table is a dense spreadsheet-style grid with every cell edited in place. Status and priority appear as solid colored blocks. Every group has a summary row showing its status mix as a stacked color bar.
- Kanban has one column per status; dragging a card changes that item’s status.
- Calendar is a month grid placing items on their due date; dragging an item moves its due date. A side list shows items without dates.
- Timeline is Gantt-style, spans item start dates through due dates, and has a “today” line. Dragging a bar moves it; dragging either edge resizes it.
- Search, owner filter, and overdue-only filter work consistently in every view.

## 4. AI board creation
- A button opens an AI dialog where the user describes a project in one sentence.
- AI creates a new board with groups, 10–20 items, owners who have new names and roles, and realistic start and due dates from today onward. The generated board is saved to the workspace and can be edited afterward.

## 5. Completion notifications and overdue digests
- Each board can turn automations on or off.
- When an item’s status changes to Done, notify its owner in an in-app inbox.
- Every morning at 08:00 Asia/Singapore, send each owner a digest of their overdue items. An item is overdue when its due date is in the past and its status is not Done.
- Include a “Run now” button and run log.
- Digest retries must not send the same digest twice; store idempotency state by board and Singapore-local run date, and retain per-owner delivery/run state so retries do not duplicate side effects.

## 6. Agentsplus website connection
- Provide an editable website URL for newagentplusstore and a persistent link/“Open store” action in the work app.
- Do not guess the domain, claim a direct ecommerce integration, or modify/embed into the external site unless its exact URL/platform are provided.

## 7. Professional work-tool design
- Use a dense, professional interface for people who work in it all day: small type, tight rows, thin borders, no decorative illustrations.
- Use one distinctive brand color that is not the usual SaaS blue or purple for the logo, active view tab, and AI action.
