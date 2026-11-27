import { useMemo, useState } from "react";
import type React from "react";
import { addDays, addMonths, differenceInCalendarDays, endOfMonth, format, getDay, isBefore, parseISO, startOfMonth, subMonths } from "date-fns";
import { Activity, AlarmClock, ArrowDown, ArrowLeft, ArrowRight, Bell, CalendarDays, Check, ChevronDown, ChevronRight, CircleHelp, Columns3, ExternalLink, FilePlus2, Flag, GripVertical, Inbox, LayoutGrid, ListFilter, Loader2, MoreHorizontal, Plus, Search, Settings2, Sparkles, Table2, Trash2, WandSparkles, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

export type WorkStatus = "Not started" | "Working on it" | "Stuck" | "In review" | "Done";
export type Priority = "Critical" | "High" | "Medium" | "Low";
export type Person = { id: number; name: string; role?: string | null };
export type WorkGroup = { id: number; name: string; color: string; collapsed?: boolean; sortOrder?: number };
export type CustomColumn = { id: number; name: string; type: "text" | "number" | "date" | "status" | "person"; options?: unknown; sortOrder?: number };
export type WorkItem = { id: number; groupId: number; title: string; status: WorkStatus; ownerPersonId?: number | null; startDate?: string | null; dueDate?: string | null; priority: Priority; notes?: string | null; sortOrder?: number; customValues?: Record<string, string> };
export type BoardData = { workspace: { id: number; name: string; websiteUrl?: string | null }; board: { id: number; name: string; completionEnabled?: boolean; digestEnabled?: boolean; scheduleTaskUid?: string | null }; groups: WorkGroup[]; items: WorkItem[]; columns: CustomColumn[]; people: Person[] };
export type InboxItem = { id: number; title: string; body?: string; createdAt: Date | string; readAt?: Date | string | null; itemId?: number };

const STATUSES: WorkStatus[] = ["Not started", "Working on it", "Stuck", "In review", "Done"];
const PRIORITIES: Priority[] = ["Critical", "High", "Medium", "Low"];
const STATUS_CLASS: Record<WorkStatus, string> = { "Not started": "not-started", "Working on it": "working", Stuck: "stuck", "In review": "review", Done: "done" };
const PRIORITY_CLASS: Record<Priority, string> = { Critical: "critical", High: "high", Medium: "medium", Low: "low" };
const FALLBACK_COLORS = ["#c65a3a", "#6f8b67", "#b68c42", "#77829a", "#927c9b"];

function dateValue(value?: string | null) { return value ? String(value).slice(0, 10) : ""; }
function singaporeToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
function itemIsOverdue(item: WorkItem) { return Boolean(item.dueDate && item.status !== "Done" && dateValue(item.dueDate) < singaporeToday()); }
function safeDate(value?: string | null) { if (!value) return null; const date = parseISO(dateValue(value)); return Number.isNaN(date.getTime()) ? null : date; }
function compactName(name = "") { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase(); }

export default function WorkBoard({ data, inbox = [], unreadCount = 0, hasOwnerIdentity = false, onManagePeople, onBoardCreated, onMarkRead }: { data: BoardData; inbox?: InboxItem[]; unreadCount?: number; hasOwnerIdentity?: boolean; onManagePeople?: () => void; onBoardCreated?: (boardId: number) => void; onMarkRead?: (id: number) => void }) {
  const utils = trpc.useUtils();
  const [view, setView] = useState<"Table" | "Kanban" | "Calendar" | "Timeline">("Table");
  const [search, setSearch] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(startOfMonth(new Date()));
  const [showColumns, setShowColumns] = useState(false);
  const [showInbox, setShowInbox] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showAddColumn, setShowAddColumn] = useState(false);
  const [showNewBoard, setShowNewBoard] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [showStore, setShowStore] = useState(false);
  const [columnName, setColumnName] = useState("");
  const [columnType, setColumnType] = useState<CustomColumn["type"]>("text");
  const [statusOptions, setStatusOptions] = useState([{ label: "Open", color: "#89909b" }, { label: "In progress", color: "#d99b31" }, { label: "Complete", color: "#4b9874" }]);
  const [websiteDraft, setWebsiteDraft] = useState(data.workspace.websiteUrl ?? "");
  const [boardName, setBoardName] = useState("");
  const [aiBrief, setAiBrief] = useState("");
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const [timelineDrag, setTimelineDrag] = useState<{ itemId: number; mode: "move" | "start" | "end"; origin: string } | null>(null);
  const [calendarDragItem, setCalendarDragItem] = useState<number | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const boardId = data.board.id;

  const invalidate = async () => { await Promise.all([utils.work.board.invalidate({ boardId }), utils.work.home.invalidate()]); };
  const updateItem = trpc.work.updateItem.useMutation({ onSuccess: () => void invalidate(), onError: e => toast.error(e.message) });
  const createItem = trpc.work.createItem.useMutation({ onSuccess: () => void invalidate(), onError: e => toast.error(e.message) });
  const updateGroup = trpc.work.updateGroup.useMutation({ onSuccess: () => void invalidate(), onError: e => toast.error(e.message) });
  const createGroup = trpc.work.createGroup.useMutation({ onSuccess: () => void invalidate(), onError: e => toast.error(e.message) });
  const addColumn = trpc.work.addColumn.useMutation({ onSuccess: () => { void invalidate(); setShowAddColumn(false); setColumnName(""); }, onError: e => toast.error(e.message) });
  const deleteColumn = trpc.work.deleteColumn.useMutation({ onSuccess: () => { void invalidate(); toast.success("Column and its values removed"); }, onError: e => toast.error(e.message) });
  const updateCellValue = trpc.work.updateCellValue.useMutation({ onSuccess: () => void invalidate(), onError: e => toast.error(e.message) });
  const updateWebsite = trpc.work.updateWebsite.useMutation({ onSuccess: () => { void invalidate(); setShowStore(false); toast.success("Website link saved"); }, onError: e => toast.error(e.message) });
  const setAutomation = trpc.work.setAutomation.useMutation({ onSuccess: () => { void invalidate(); toast.success("Automation settings updated"); }, onError: e => toast.error(e.message) });
  const runDigest = trpc.work.runDigestNow.useMutation({ onSuccess: async result => { await Promise.all([invalidate(), utils.work.digestRuns.invalidate({ boardId })]); toast.success(result.alreadyCompleted ? "Digest already completed today; no duplicate notices sent." : `Digest recorded: ${result.overdueCount} overdue items for ${result.ownerCount} owners.`); }, onError: e => toast.error(e.message) });
  const digestRuns = trpc.work.digestRuns.useQuery({ boardId }, { enabled: showSettings && showLogs, refetchOnWindowFocus: false });
  const createBoard = trpc.work.createBoard.useMutation({ onSuccess: async result => { await utils.work.home.invalidate(); onBoardCreated?.(result.id); setShowNewBoard(false); setBoardName(""); toast.success("Board created"); }, onError: e => toast.error(e.message) });
  const generateBoard = trpc.work.generateBoard.useMutation({ onSuccess: async result => { await utils.work.home.invalidate(); onBoardCreated?.(result.board.id); setShowAi(false); setAiBrief(""); toast.success("AI board created"); }, onError: e => toast.error(e.message) });

  const peopleById = useMemo(() => new Map(data.people.map(person => [person.id, person])), [data.people]);
  const filteredItems = useMemo(() => data.items.filter(item => {
    const matchesSearch = !search || `${item.title} ${item.notes ?? ""}`.toLowerCase().includes(search.toLowerCase());
    const matchesOwner = ownerFilter === "all" || String(item.ownerPersonId ?? "") === ownerFilter;
    return matchesSearch && matchesOwner && (!overdueOnly || itemIsOverdue(item));
  }), [data.items, search, ownerFilter, overdueOnly]);
  const overdueCount = data.items.filter(itemIsOverdue).length;
  const doneCount = data.items.filter(item => item.status === "Done").length;
  const progress = data.items.length ? Math.round(doneCount / data.items.length * 100) : 0;

  const saveField = (item: WorkItem, key: "title" | "status" | "ownerPersonId" | "startDate" | "dueDate" | "priority" | "notes", value: string) => {
    let patch: Record<string, unknown> = { [key]: value };
    if (key === "ownerPersonId") patch = { [key]: value ? Number(value) : null };
    if ((key === "startDate" || key === "dueDate") && !value) patch = { [key]: null };
    updateItem.mutate({ itemId: item.id, patch } as any, { onSuccess: () => { if (key === "status" && value === "Done") toast.success("Shipped — nice work", { description: "The team’s delivery board is up to date." }); } });
  };
  const moveItem = (item: WorkItem, status?: WorkStatus, dueDate?: string, startDate?: string) => {
    const patch: Record<string, unknown> = {};
    if (status) patch.status = status;
    if (dueDate !== undefined) patch.dueDate = dueDate;
    if (startDate !== undefined) patch.startDate = startDate;
    updateItem.mutate({ itemId: item.id, patch } as any, { onSuccess: () => { if (status === "Done") toast.success("Shipped — nice work", { description: "The team’s delivery board is up to date." }); } });
  };
  const addItem = (groupId: number) => createItem.mutate({ boardId, groupId, title: "New task" });
  const groupItems = (group: WorkGroup) => filteredItems.filter(item => item.groupId === group.id).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  return <div className="board-page">
    <div className="board-titlebar">
      <div className="board-title-left">
        <div className="crumbs"><span>{data.workspace.name}</span><ChevronRight size={12} /><span>Boards</span></div>
        <div className="title-row"><h1>{data.board.name}</h1><button className="icon-button tiny" title="Board menu" onClick={() => setShowSettings(v => !v)}><MoreHorizontal size={17} /></button></div>
        <div className="board-subtitle"><span className="board-dot" /> Shared workspace <span className="sub-divider">·</span> {data.items.length} tasks <span className="sub-divider">·</span> {progress}% complete</div>
      </div>
      <div className="title-actions">
        {data.workspace.websiteUrl ? <a className="outline-button store-link" href={data.workspace.websiteUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open store</a> : <button className="outline-button store-link" onClick={() => { setWebsiteDraft(""); setShowStore(true); }}><ExternalLink size={14} /> Connect store</button>}
        <button className="outline-button" onClick={() => setShowInbox(v => !v)}><Inbox size={14} /> Inbox {unreadCount > 0 && <b className="count-pill">{unreadCount}</b>}</button>
        <button className="ai-button" onClick={() => setShowAi(true)}><Sparkles size={14} /> AI board</button>
      </div>
    </div>
    <div className="board-toolbar">
      <div className="view-tabs" role="tablist" aria-label="Board view">
        {(["Table", "Kanban", "Calendar", "Timeline"] as const).map((name, index) => {
          const Icon = [Table2, LayoutGrid, CalendarDays, Activity][index];
          return <button key={name} role="tab" aria-selected={view === name} className={`view-tab ${view === name ? "active" : ""}`} onClick={() => setView(name)}><Icon size={14} />{name}</button>;
        })}
        <button className="add-view" title="Create board" onClick={() => setShowNewBoard(true)}><Plus size={14} /></button>
      </div>
      <div className="filters">
        <label className="search-box"><Search size={14} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search tasks" /></label>
        <label className="filter-select"><ListFilter size={13} /><select value={ownerFilter} onChange={e => setOwnerFilter(e.target.value)}><option value="all">All owners</option>{data.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
        <button className={`filter-chip ${overdueOnly ? "selected" : ""}`} onClick={() => setOverdueOnly(v => !v)}><AlarmClock size={13} /> Overdue {overdueCount > 0 && <span>{overdueCount}</span>}</button>
        <button className={`icon-button ${showColumns ? "selected" : ""}`} title="Manage columns" onClick={() => setShowColumns(v => !v)}><Columns3 size={15} /></button>
        <button className="icon-button" title="Automation settings" onClick={() => setShowSettings(v => !v)}><Settings2 size={15} /></button>
      </div>
    </div>

    {showColumns && <div className="columns-manager"><div><strong>Custom columns</strong><span>Add fields to track the work that matters to your team.</span></div><div className="column-chip-list">{data.columns.map(column => <span className="column-chip" key={column.id}>{column.name}<button aria-label={`Delete ${column.name}`} onClick={() => deleteColumn.mutate({ columnId: column.id })}><X size={12} /></button></span>)}{data.columns.length === 0 && <span className="muted">No custom columns yet</span>}<button className="small-add" onClick={() => setShowAddColumn(true)}><Plus size={13} /> Add column</button></div></div>}

    <div className="stats-strip"><div><span className="stat-label">TOTAL ITEMS</span><b>{data.items.length}</b></div><div><span className="stat-label">IN PROGRESS</span><b>{data.items.filter(item => item.status === "Working on it" || item.status === "In review").length}</b></div><div><span className="stat-label">OVERDUE</span><b className={overdueCount ? "text-red" : ""}>{overdueCount}</b></div><div className="overall-progress"><div className="progress-track"><i style={{ width: `${progress}%` }} /></div><span>{doneCount} of {data.items.length} complete</span></div></div>

    <div className="view-stage">
      {view === "Table" && <TableView data={data} filteredItems={filteredItems} collapsed={collapsed} setCollapsed={setCollapsed} saveField={saveField} addItem={addItem} addGroup={() => createGroup.mutate({ boardId, name: "New group", color: FALLBACK_COLORS[data.groups.length % FALLBACK_COLORS.length] })} updateGroup={(groupId, patch) => updateGroup.mutate({ groupId, patch })} peopleById={peopleById} updateCellValue={(itemId, columnId, value) => updateCellValue.mutate({ itemId, columnId, value })} onAddColumn={() => setShowAddColumn(true)} onDeleteColumn={id => deleteColumn.mutate({ columnId: id })} />}
      {view === "Kanban" && <KanbanView data={data} items={filteredItems} onDrop={(item, status) => moveItem(item, status)} />}
      {view === "Calendar" && <CalendarView month={calendarMonth} setMonth={setCalendarMonth} items={filteredItems} onDragStart={setCalendarDragItem} onDrop={(itemId, date) => { const item = data.items.find(v => v.id === itemId); if (item) moveItem(item, undefined, date); setCalendarDragItem(null); }} dragItem={calendarDragItem} peopleById={peopleById} />}
      {view === "Timeline" && <TimelineView items={filteredItems} drag={timelineDrag} setDrag={setTimelineDrag} onDrop={(item, mode, target) => {
        if (!item) return;
        const delta = differenceInCalendarDays(parseISO(target), parseISO(timelineDrag?.origin ?? target));
        if (mode === "move") { const s = safeDate(item.startDate); const d = safeDate(item.dueDate); moveItem(item, undefined, d ? format(addDays(d, delta), "yyyy-MM-dd") : target, s ? format(addDays(s, delta), "yyyy-MM-dd") : target); }
        if (mode === "start") { const start = safeDate(item.startDate); const end = safeDate(item.dueDate); if (start && end && isBefore(parseISO(target), end)) moveItem(item, undefined, undefined, target); }
        if (mode === "end") { const start = safeDate(item.startDate); if (start && !isBefore(parseISO(target), start)) moveItem(item, undefined, target); }
        setTimelineDrag(null);
      }} peopleById={peopleById} />}
    </div>

    <div className="board-footer"><span><CircleHelp size={13} /> Changes save automatically</span><span className="footer-right">Agentsplus work log <span className="footer-dot" /> Live board</span></div>

    {showInbox && <div className="popover inbox-popover">
      <div className="popover-head"><div><b>Inbox</b><small>{unreadCount} unread notifications</small></div><button className="icon-button tiny" onClick={() => setShowInbox(false)}><X size={14} /></button></div>
      {!hasOwnerIdentity && <div className="info-note inbox-identity-note">Link your account to a team profile to receive owner-specific alerts. <button className="text-button" onClick={onManagePeople}>Choose profile</button></div>}
      {inbox.length ? <div className="inbox-list">{inbox.map(note => <button className={`inbox-item ${note.readAt ? "read" : ""}`} key={note.id} onClick={() => onMarkRead?.(note.id)}><i className="inbox-mark"><Bell size={12} /></i><span><b>{note.title}</b><small>{note.body}</small><small className="inbox-time">{format(new Date(note.createdAt), "MMM d · h:mm a")}</small></span>{!note.readAt && <i className="unread-dot" />}</button>)}</div> : <div className="popover-empty"><Inbox size={22} /><span>You’re all caught up.</span></div>}
    </div>}

    {showSettings && <div className="settings-popover"><div className="settings-title"><div><span className="eyebrow">BOARD SETTINGS</span><h3>Automations</h3></div><button className="icon-button tiny" onClick={() => setShowSettings(false)}><X size={14} /></button></div><label className="automation-row"><span><b>Done notifications</b><small>Send the owner an inbox alert when a task is marked Done.</small></span><input type="checkbox" checked={Boolean(data.board.completionEnabled)} onChange={e => setAutomation.mutate({ boardId, completionEnabled: e.target.checked })} /></label><label className="automation-row"><span><b>Overdue morning digest</b><small>Daily at 08:00 Asia/Singapore · only unfinished items past due. Scheduled runs require a published callback.</small></span><input type="checkbox" checked={Boolean(data.board.digestEnabled)} onChange={e => setAutomation.mutate({ boardId, digestEnabled: e.target.checked })} /></label><button className="run-digest" disabled={runDigest.isPending} onClick={() => runDigest.mutate({ boardId })}>{runDigest.isPending ? <Loader2 size={14} className="spin" /> : <Activity size={14} />} Run now</button><button className="log-toggle" onClick={() => setShowLogs(v => !v)}>{showLogs ? "Hide run log" : "View run log"}<ChevronDown size={13} /></button>{showLogs && <div className="digest-log">{digestRuns.isLoading ? <span>Loading run history…</span> : (digestRuns.data as any[])?.length ? (digestRuns.data as any[]).map((run, i) => <div key={run.id ?? i}><span className={`run-state ${run.status === "completed" ? "good" : ""}`} /> <b>{run.localDate ?? run.date}</b><small>{run.overdueCount ?? 0} overdue items · {run.ownerCount ?? 0} owners · {run.status}</small></div>) : <span>No digest runs yet.</span>}</div>}</div>}

    {showAddColumn && <Modal title="Add custom column" onClose={() => setShowAddColumn(false)}><div className="field-stack"><label>Column name<input value={columnName} onChange={e => setColumnName(e.target.value)} placeholder="e.g. Channel" autoFocus /></label><label>Column type<select value={columnType} onChange={e => setColumnType(e.target.value as CustomColumn["type"])}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="status">Status labels</option><option value="person">Person</option></select></label>{columnType === "status" && <div className="status-options-editor">{statusOptions.map((option, index) => <div key={index}><input aria-label={`Status label ${index + 1}`} value={option.label} onChange={e => setStatusOptions(old => old.map((item, i) => i === index ? { ...item, label: e.target.value } : item))} /><input aria-label={`Status color ${index + 1}`} type="color" value={option.color} onChange={e => setStatusOptions(old => old.map((item, i) => i === index ? { ...item, color: e.target.value } : item))} /></div>)}<button className="text-button" onClick={() => setStatusOptions(old => [...old, { label: `Status ${old.length + 1}`, color: FALLBACK_COLORS[old.length % FALLBACK_COLORS.length] }])}><Plus size={12} /> Add status label</button></div>}<button className="ai-button modal-submit" disabled={!columnName.trim() || addColumn.isPending || (columnType === "status" && statusOptions.some(option => !option.label.trim()))} onClick={() => addColumn.mutate({ boardId, name: columnName.trim(), type: columnType, options: columnType === "status" ? statusOptions : undefined })}><Plus size={14} /> Add column</button></div></Modal>}
    {showNewBoard && <Modal title="Create board" onClose={() => setShowNewBoard(false)}><div className="field-stack"><p className="modal-copy">Start with a blank board for another area of Agentsplus work.</p><label>Board name<input value={boardName} onChange={e => setBoardName(e.target.value)} placeholder="e.g. Store operations" autoFocus /></label><button className="ai-button modal-submit" disabled={!boardName.trim() || createBoard.isPending} onClick={() => createBoard.mutate({ workspaceId: data.workspace.id, name: boardName.trim() })}><FilePlus2 size={14} /> Create board</button></div></Modal>}
    {showAi && <Modal title="Create a board with AI" onClose={() => setShowAi(false)} wide><div className="ai-dialog-icon"><WandSparkles size={18} /></div><div className="field-stack"><p className="modal-copy">Describe a project in one sentence. AI will draft groups, owners, and dated work you can edit.</p><label>Project brief<textarea rows={3} value={aiBrief} onChange={e => setAiBrief(e.target.value)} placeholder="Launch our online store refresh with product photography, catalog QA, and customer announcement…" autoFocus /></label><div className="info-note">Generates 10–20 items with realistic dates from today onward.</div><button className="ai-button modal-submit" disabled={!aiBrief.trim() || generateBoard.isPending} onClick={() => generateBoard.mutate({ workspaceId: data.workspace.id, brief: aiBrief.trim() })}>{generateBoard.isPending ? <><Loader2 size={14} className="spin" /> Creating board…</> : <><Sparkles size={14} /> Generate board</>}</button></div></Modal>}
    {showStore && <Modal title="Connect your website" onClose={() => setShowStore(false)}><div className="field-stack"><p className="modal-copy">Save a link to newagentplusstore so your team can open it from any board.</p><label>Website URL<input value={websiteDraft} onChange={e => setWebsiteDraft(e.target.value)} placeholder="https://" /></label><div className="info-note">This adds a shortcut only; it does not connect or change your store platform.</div><button className="ai-button modal-submit" disabled={!websiteDraft.trim() || updateWebsite.isPending} onClick={() => updateWebsite.mutate({ workspaceId: data.workspace.id, url: websiteDraft.trim() })}><ExternalLink size={14} /> Save store link</button>{data.workspace.websiteUrl && <button className="text-button danger" onClick={() => updateWebsite.mutate({ workspaceId: data.workspace.id, url: "" })}>Remove link</button>}</div></Modal>}
  </div>;
}

function TableView({ data, filteredItems, collapsed, setCollapsed, saveField, addItem, addGroup, updateGroup, peopleById, updateCellValue, onAddColumn, onDeleteColumn }: { data: BoardData; filteredItems: WorkItem[]; collapsed: Record<number, boolean>; setCollapsed: (fn: any) => void; saveField: (item: WorkItem, key: any, value: string) => void; addItem: (groupId: number) => void; addGroup: () => void; updateGroup: (groupId: number, patch: Record<string, unknown>) => void; peopleById: Map<number, Person>; updateCellValue: (itemId: number, columnId: number, value: string | null) => void; onAddColumn: () => void; onDeleteColumn: (id: number) => void }) {
  const columns = ["Task", "Status", "Owner", "Start", "Due date", "Priority", "Notes"];
  return <div className="table-scroll"><table className="work-table"><thead><tr><th className="task-col">Task</th><th>Status</th><th>Owner</th><th>Start date</th><th>Due date</th><th>Priority</th>{data.columns.map(column => <th key={column.id} className="custom-head">{column.name}<button title={`Delete ${column.name}`} onClick={() => onDeleteColumn(column.id)}><MoreHorizontal size={13} /></button></th>)}<th>Notes</th><th className="last-col"><button title="Add custom column" onClick={onAddColumn}><Plus size={14} /></button></th></tr></thead><tbody>{data.groups.map((group, groupIndex) => {
    const items = filteredItems.filter((item: WorkItem) => item.groupId === group.id).sort((a: WorkItem, b: WorkItem) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const isCollapsed = collapsed[group.id] ?? Boolean(group.collapsed);
    const counts = STATUSES.map(status => items.filter((item: WorkItem) => item.status === status).length);
    const total = Math.max(1, items.length);
    return <FragmentGroup key={group.id} group={group} index={groupIndex} items={items} collapsed={isCollapsed} counts={counts} total={total} toggle={() => setCollapsed((old: Record<number, boolean>) => ({ ...old, [group.id]: !isCollapsed }))} addItem={() => addItem(group.id)} updateGroup={updateGroup} data={data} peopleById={peopleById} saveField={saveField} updateCellValue={updateCellValue} />;
  })}</tbody></table><div className="table-bottom"><button onClick={() => data.groups.length && addItem(data.groups[0].id)}><Plus size={14} /> Add item</button><button onClick={addGroup}><Plus size={14} /> Add group</button><span>{columns.length + data.columns.length} columns</span></div></div>;
}

function FragmentGroup({ group, index, items, collapsed, counts, total, toggle, addItem, updateGroup, data, peopleById, saveField, updateCellValue }: any) {
  const colors = ["#c65a3a", "#738a6b", "#b68c42", "#6f7b91", "#997e9b"];
  return <>
    <tr className="group-row"><td colSpan={99}><div className="group-heading"><button className="group-collapse" onClick={toggle}><span className="group-rail" style={{ background: group.color || colors[index % colors.length] }} />{collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button><input className="group-name-input" defaultValue={group.name} key={`group-${group.id}-${group.name}`} onBlur={e => e.currentTarget.value !== group.name && updateGroup(group.id, { name: e.currentTarget.value })} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} /><span className="group-count">{items.length}</span><input className="group-color-input" type="color" title="Group color" defaultValue={group.color || colors[index % colors.length]} onBlur={e => e.currentTarget.value !== group.color && updateGroup(group.id, { color: e.currentTarget.value })} /><button className="add-inline" onClick={addItem}><Plus size={13} /> Add item</button></div></td></tr>
    {!collapsed && <>
      {items.map((item: WorkItem) => <tr className="item-row" key={item.id}>
        <td className="task-cell"><GripVertical className="drag-grip" size={13} /><input className="title-input" defaultValue={item.title} key={`title-${item.id}-${item.title}`} onBlur={e => e.currentTarget.value !== item.title && saveField(item, "title", e.currentTarget.value)} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} /></td>
        <td><select className={`status-select status-${STATUS_CLASS[item.status]}`} value={item.status} onChange={e => saveField(item, "status", e.target.value)}>{STATUSES.map(status => <option key={status} value={status}>{status}</option>)}</select></td>
        <td><select className="owner-select" value={item.ownerPersonId ?? ""} onChange={e => saveField(item, "ownerPersonId", e.target.value)}><option value="">Unassigned</option>{data.people.map((person: Person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></td>
        <td><input className="date-cell" type="date" value={dateValue(item.startDate)} onChange={e => saveField(item, "startDate", e.target.value)} /></td>
        <td><input className={`date-cell ${itemIsOverdue(item) ? "overdue-date" : ""}`} type="date" value={dateValue(item.dueDate)} onChange={e => saveField(item, "dueDate", e.target.value)} /></td>
        <td><select className={`priority-select priority-${PRIORITY_CLASS[item.priority]}`} value={item.priority} onChange={e => saveField(item, "priority", e.target.value)}>{PRIORITIES.map(priority => <option key={priority} value={priority}>{priority}</option>)}</select></td>
        {data.columns.map((column: CustomColumn) => <td key={column.id}><CustomCell item={item} column={column} data={data} updateCellValue={updateCellValue} /></td>)}
        <td><input className="notes-cell" defaultValue={item.notes ?? ""} key={`notes-${item.id}-${item.notes ?? ""}`} onBlur={e => e.currentTarget.value !== (item.notes ?? "") && saveField(item, "notes", e.currentTarget.value)} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} placeholder="Add a note" /></td><td></td>
      </tr>)}
      <tr className="summary-row"><td><span className="summary-label">STATUS MIX</span><div className="stacked-bar">{counts.map((count: number, i: number) => count ? <i key={i} style={{ width: `${count / total * 100}%`, background: ["#9da3ab", "#d9a13b", "#cf625a", "#638bb8", "#55a078"][i] }} title={`${STATUSES[i]}: ${count}`} /> : null)}</div></td><td colSpan={99}><span className="summary-counts">{counts.map((count: number, i: number) => count ? <span key={i}><i style={{ background: ["#9da3ab", "#d9a13b", "#cf625a", "#638bb8", "#55a078"][i] }} />{count} {STATUSES[i]}</span> : null)}</span></td></tr>
    </>}
  </>;
}

function CustomCell({ item, column, data, updateCellValue }: { item: WorkItem; column: CustomColumn; data: BoardData; updateCellValue: (itemId: number, columnId: number, value: string | null) => void }) {
  const value = item.customValues?.[String(column.id)] ?? "";
  if (column.type === "date") return <input className="date-cell" type="date" value={dateValue(value)} onChange={e => updateCellValue(item.id, column.id, e.target.value || null)} />;
  if (column.type === "number") return <input className="custom-input number-input" type="number" value={value} onChange={e => updateCellValue(item.id, column.id, e.target.value || null)} />;
  if (column.type === "person") return <select className="owner-select" value={value} onChange={e => updateCellValue(item.id, column.id, e.target.value || null)}><option value="">Unassigned</option>{data.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>;
  if (column.type === "status") {
    const options: any[] = Array.isArray(column.options) ? column.options : [];
    const selected = options.find(option => (typeof option === "string" ? option : option.label) === value);
    const selectedColor = selected && typeof selected === "object" ? selected.color : undefined;
    return <select className="custom-status" style={selectedColor ? { backgroundColor: selectedColor, color: "#fff" } : undefined} value={value} onChange={e => updateCellValue(item.id, column.id, e.target.value || null)}><option value="">—</option>{options.map((option, i) => { const label = typeof option === "string" ? option : option.label; const color = typeof option === "object" ? option.color : undefined; return <option value={label} key={i} style={color ? { backgroundColor: color, color: "#fff" } : undefined}>{label}</option>; })}</select>;
  }
  return <input className="custom-input" value={value} onChange={e => updateCellValue(item.id, column.id, e.target.value || null)} placeholder="—" />;
}

function KanbanView({ data, items, onDrop }: { data: BoardData; items: WorkItem[]; onDrop: (item: WorkItem, status: WorkStatus) => void }) {
  return <div className="kanban-board">{STATUSES.map(status => <div className="kanban-column" key={status} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const id = Number(e.dataTransfer.getData("item")); const item = items.find(value => value.id === id); if (item) onDrop(item, status); }}><div className="kanban-head"><span className={`status-dot status-dot-${STATUS_CLASS[status]}`} /><b>{status}</b><span className="kanban-count">{items.filter(item => item.status === status).length}</span><button className="icon-button tiny"><MoreHorizontal size={14} /></button></div><div className="kanban-cards">{items.filter(item => item.status === status).map(item => <article className="kanban-card" key={item.id} draggable onDragStart={e => e.dataTransfer.setData("item", String(item.id))}><div className="kanban-card-top"><span className="card-group">{data.groups.find(g => g.id === item.groupId)?.name ?? "Work"}</span><span className={`priority-mini ${PRIORITY_CLASS[item.priority]}`}>{item.priority}</span></div><b>{item.title}</b>{item.notes && <p>{item.notes}</p>}<div className="kanban-card-foot"><span className={itemIsOverdue(item) ? "overdue-date" : ""}>{item.dueDate ? format(parseISO(dateValue(item.dueDate)), "MMM d") : "No due date"}</span><span className="person-avatar" title={data.people.find(p => p.id === item.ownerPersonId)?.name ?? "Unassigned"}>{compactName(data.people.find(p => p.id === item.ownerPersonId)?.name ?? "?")}</span></div></article>)}{!items.some(item => item.status === status) && <div className="kanban-empty">Drop items here</div>}</div></div>)}</div>;
}

function CalendarView({ month, setMonth, items, onDragStart, onDrop, dragItem, peopleById }: { month: Date; setMonth: (date: Date) => void; items: WorkItem[]; onDragStart: (id: number) => void; onDrop: (id: number, date: string) => void; dragItem: number | null; peopleById: Map<number, Person> }) {
  const first = startOfMonth(month); const daysInMonth = endOfMonth(month).getDate(); const offset = getDay(first); const total = Math.ceil((offset + daysInMonth) / 7) * 7;
  const dates = Array.from({ length: total }, (_, index) => addDays(first, index - offset));
  const undated = items.filter(item => !item.dueDate);
  return <div className="calendar-view"><div className="calendar-toolbar"><div><button className="icon-button" onClick={() => setMonth(subMonths(month, 1))}><ArrowLeft size={15} /></button><button className="icon-button" onClick={() => setMonth(addMonths(month, 1))}><ArrowRight size={15} /></button><b>{format(month, "MMMM yyyy")}</b><button className="today-button" onClick={() => setMonth(startOfMonth(new Date()))}>Today</button></div><span className="calendar-tip">Drag tasks to reschedule</span></div><div className="calendar-layout"><div className="month-grid"><div className="weekday-row">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(day => <span key={day}>{day}</span>)}</div><div className="calendar-days">{dates.map((date, i) => { const key = format(date, "yyyy-MM-dd"); const dayItems = items.filter(item => item.dueDate && dateValue(item.dueDate) === key); return <div className={`calendar-day ${date.getMonth() !== month.getMonth() ? "outside-month" : ""} ${format(date, "yyyy-MM-dd") === format(new Date(), "yyyy-MM-dd") ? "today" : ""}`} key={i} onDragOver={e => e.preventDefault()} onDrop={() => dragItem && onDrop(dragItem, key)}><span className="day-number">{format(date, "d")}</span><div className="calendar-day-items">{dayItems.slice(0, 4).map(item => <div className={`calendar-item status-${STATUS_CLASS[item.status]}`} key={item.id} draggable onDragStart={() => onDragStart(item.id)} title={`${item.title} · ${peopleById.get(item.ownerPersonId ?? -1)?.name ?? "Unassigned"}`}><i />{item.title}</div>)}{dayItems.length > 4 && <small>+{dayItems.length - 4} more</small>}</div></div>; })}</div></div><aside className="undated-list"><h3>Unscheduled <span>{undated.length}</span></h3><p>Items without a due date</p>{undated.map(item => <div className="undated-card" key={item.id} draggable onDragStart={() => onDragStart(item.id)}><i className={`status-dot status-dot-${STATUS_CLASS[item.status]}`} /><span>{item.title}</span><GripVertical size={13} /></div>)}</aside></div></div>;
}

function TimelineView({ items, drag, setDrag, onDrop, peopleById }: { items: WorkItem[]; drag: { itemId: number; mode: "move" | "start" | "end"; origin: string } | null; setDrag: (value: any) => void; onDrop: (item: WorkItem | undefined, mode: "move" | "start" | "end", date: string) => void; peopleById: Map<number, Person> }) {
  const today = new Date();
  const defaultStart = addDays(today, -10);
  const defaultEnd = addDays(today, 50);
  const dated = items.flatMap(item => [safeDate(item.startDate), safeDate(item.dueDate)]).filter((value): value is Date => value !== null);
  const earliest = dated.reduce((edge, value) => isBefore(value, edge) ? value : edge, defaultStart);
  const latest = dated.reduce((edge, value) => isBefore(edge, value) ? value : edge, defaultEnd);
  const start = isBefore(earliest, defaultStart) ? addDays(earliest, -3) : defaultStart;
  const end = isBefore(defaultEnd, latest) ? addDays(latest, 3) : defaultEnd;
  const days = Array.from({ length: Math.max(61, differenceInCalendarDays(end, start) + 1) }, (_, index) => addDays(start, index));
  const dayWidth = 28;
  const todayOffset = differenceInCalendarDays(today, start) * dayWidth;
  const ordered = [...items].sort((a, b) => (a.startDate || a.dueDate || "9999").localeCompare(b.startDate || b.dueDate || "9999"));
  const startDrag = (e: React.DragEvent, item: WorkItem, mode: "move" | "start" | "end") => { e.stopPropagation(); setDrag({ itemId: item.id, mode, origin: item.startDate || item.dueDate || format(today, "yyyy-MM-dd") }); e.dataTransfer.setData("item", String(item.id)); e.dataTransfer.setData("mode", mode); };
  const doDrop = (e: React.DragEvent, date: Date) => { e.preventDefault(); const id = Number(e.dataTransfer.getData("item")); const mode = (e.dataTransfer.getData("mode") || drag?.mode || "move") as "move" | "start" | "end"; const item = items.find(value => value.id === id); onDrop(item, mode, format(date, "yyyy-MM-dd")); };
  return <div className="timeline-view"><div className="timeline-legend"><span><i className="legend-bar" /> Task duration</span><span><i className="today-legend" /> Today</span><span className="timeline-help">Drag a bar to move it; drag either end to resize.</span></div><div className="timeline-scroll"><div className="timeline-chart" style={{ width: 250 + days.length * dayWidth }}><div className="timeline-head"><div className="timeline-task-heading">ITEM</div><div className="timeline-axis" style={{ width: days.length * dayWidth }}>{days.map((date, i) => <span className={date.getDate() === 1 ? "month-start" : ""} key={i}>{date.getDate() === 1 ? format(date, "MMM") : format(date, "d")}</span>)}</div></div>{ordered.map(item => { const s = safeDate(item.startDate) ?? safeDate(item.dueDate) ?? today; const d = safeDate(item.dueDate) ?? s; const left = Math.max(0, differenceInCalendarDays(s, start)) * dayWidth; const width = Math.max(dayWidth, (differenceInCalendarDays(d, s) + 1) * dayWidth); const owner = peopleById.get(item.ownerPersonId ?? -1); return <div className="timeline-row" key={item.id}><div className="timeline-row-title"><span className={`status-dot status-dot-${STATUS_CLASS[item.status]}`} /><span>{item.title}</span><i>{owner?.name?.split(" ")[0] ?? "—"}</i></div><div className="timeline-track" style={{ width: days.length * dayWidth }} onDragOver={e => e.preventDefault()} onDrop={e => { const rect = e.currentTarget.getBoundingClientRect(); const x = e.clientX - rect.left; const index = Math.max(0, Math.min(days.length - 1, Math.floor(x / dayWidth))); doDrop(e, days[index]); }}><div className="timeline-grid" style={{ width: days.length * dayWidth }}>{days.map((date, i) => <i key={i} className={date.getDate() === 1 ? "month-grid-start" : ""} />)}</div><div className={`gantt-bar status-${STATUS_CLASS[item.status]}`} style={{ left, width }} draggable onDragStart={e => startDrag(e, item, "move")} title={`${item.title}: ${format(s, "MMM d")} – ${format(d, "MMM d")}`}><span className="resize-handle" draggable onDragStart={e => startDrag(e, item, "start")} /><span className="gantt-label">{item.title}</span><span className="resize-handle" draggable onDragStart={e => startDrag(e, item, "end")} /></div></div></div>; })}<div className="today-line" style={{ left: 250 + todayOffset }}><span>Today</span></div></div></div></div>;
}

function Modal({ title, children, onClose, wide = false }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return <div className="modal-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><section className={`modal-card ${wide ? "wide" : ""}`} role="dialog" aria-modal="true"><header><h2>{title}</h2><button className="icon-button" onClick={onClose}><X size={16} /></button></header>{children}</section></div>;
}
