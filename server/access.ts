/**
 * Module access.
 *
 * Every screen in the workspace maps to one module. A role decides the starting
 * access; an owner or admin can then grant or revoke single modules per member.
 * The same resolved map drives the navigation and the server checks, so a grant
 * is real access to the API, not only a visible link.
 */

export type AppRole = "owner" | "admin" | "finance" | "project_manager" | "staff";

export type ModuleKey =
  | "dashboard"
  | "people"
  | "research"
  | "news"
  | "messages"
  | "assistant"
  | "finance"
  | "crm"
  | "projects"
  | "monitor"
  | "catalog"
  | "team"
  | "employees"
  | "departments"
  | "tasks";

export type Access = Record<ModuleKey, boolean>;

const EVERYONE: readonly AppRole[] = ["owner", "admin", "finance", "project_manager", "staff"];

export const MODULES: readonly {
  key: ModuleKey;
  label: string;
  description: string;
  roles: readonly AppRole[];
}[] = [
  { key: "dashboard", label: "Overview", description: "Workspace dashboard and activity feed.", roles: EVERYONE },
  { key: "people", label: "People", description: "Own attendance and leave. Managers see the team.", roles: EVERYONE },
  { key: "research", label: "Research library", description: "Team research notes, images, video and links.", roles: EVERYONE },
  { key: "news", label: "AI news", description: "World AI news, explained, with what it means for the business.", roles: EVERYONE },
  { key: "messages", label: "Team messages", description: "Private messages between members and owner/admin broadcasts.", roles: EVERYONE },
  { key: "assistant", label: "AI assistant", description: "The in-app assistant and its history.", roles: EVERYONE },
  { key: "finance", label: "Finance, invoices & reports", description: "Revenue, expenses, invoices, quotes and reports.", roles: ["owner", "admin", "finance"] },
  { key: "crm", label: "Clients", description: "Client records, contacts and history.", roles: ["owner", "admin", "finance", "project_manager"] },
  { key: "projects", label: "Projects", description: "Project delivery, assignments and status.", roles: ["owner", "admin", "project_manager", "finance"] },
  { key: "monitor", label: "Project monitor", description: "Live status of the company's deployed sites.", roles: EVERYONE },
  { key: "catalog", label: "Services", description: "Published service catalogue and pricing.", roles: ["owner", "admin", "finance", "project_manager"] },
  { key: "team", label: "Team & control room", description: "Team roles, integrations and the admin control room.", roles: ["owner", "admin"] },
  { key: "employees", label: "Employees", description: "Employee directory, profiles and confidential records.", roles: ["owner", "admin", "project_manager"] },
  { key: "departments", label: "Departments", description: "Department setup, managers and member lists.", roles: ["owner", "admin", "project_manager"] },
  { key: "tasks", label: "Tasks", description: "Task assignment, progress and review.", roles: EVERYONE },
];

export const MODULE_KEYS = MODULES.map(module => module.key);

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Administrator",
  finance: "Finance manager",
  project_manager: "Project manager",
  staff: "Staff member",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

/** Role defaults; an owner always holds every module. */
export function defaultAccess(role: string): Access {
  const map = {} as Access;
  for (const module of MODULES) {
    map[module.key] = role === "owner" || module.roles.includes(role as AppRole);
  }
  return map;
}

/**
 * Reads a stored override row. Drizzle parses JSON on MySQL, but MariaDB keeps a JSON
 * column as LONGTEXT and hands back the text, so both shapes are accepted here.
 */
export function readOverrides(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof raw === "object" ? (raw as Record<string, unknown>) : null;
}

/**
 * Role defaults plus the member's stored overrides. Unknown keys and non-boolean
 * values are ignored so a malformed row can never widen access by accident.
 * An owner always resolves to full access and cannot be narrowed.
 */
export function effectiveAccess(role: string, overrides?: Record<string, unknown> | string | null): Access {
  const map = defaultAccess(role);
  const parsed = readOverrides(overrides);
  if (role === "owner" || !parsed) return map;
  for (const module of MODULES) {
    const value = parsed[module.key];
    if (typeof value === "boolean") map[module.key] = value;
  }
  return map;
}

export function has(access: Access, key: ModuleKey): boolean {
  return access[key] === true;
}

/** A stored override row with one module set, ready to persist on workspaceMembers.access. */
export function withOverride(
  current: Record<string, unknown> | string | null | undefined,
  key: ModuleKey,
  allowed: boolean
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  const parsed = readOverrides(current);
  if (parsed) {
    for (const module of MODULES) {
      const value = parsed[module.key];
      if (typeof value === "boolean") next[module.key] = value;
    }
  }
  next[key] = allowed;
  return next;
}

export function isModuleKey(value: string): value is ModuleKey {
  return MODULE_KEYS.includes(value as ModuleKey);
}
