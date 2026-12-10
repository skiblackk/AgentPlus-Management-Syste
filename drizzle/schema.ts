import {
  boolean,
  index,
  int,
  json,
  longtext,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 * Columns use camelCase to match both database fields and generated types.
 */
const createdAt = () => timestamp("createdAt").defaultNow().notNull();
const updatedAt = () => timestamp("updatedAt").defaultNow().onUpdateNow().notNull();

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  /** Stable session identity. Accounts use `acct_<random>`; unique per user. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  /** `scrypt$<salt>$<hash>`; null until the account sets a password. */
  passwordHash: varchar("passwordHash", { length: 255 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
}, table => ({ emailUnique: uniqueIndex("users_email_uq").on(table.email) }));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const workspaces = mysqlTable("workspaces", {
  id: int("id").autoincrement().primaryKey(),
  stableKey: varchar("stableKey", { length: 96 }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  websiteUrl: varchar("websiteUrl", { length: 2048 }).notNull().default(""),
  /** Company logo as a data URL, embedded in the UI and on generated PDFs. */
  logoUrl: mediumtext("logoUrl"),
  /** Current company revenue as the owner reports it. Separate from received payments. */
  revenueMinor: int("revenueMinor").notNull().default(0),
  revenueCurrency: varchar("revenueCurrency", { length: 3 }).notNull().default("USD"),
  revenueAsOf: varchar("revenueAsOf", { length: 10 }),
  revenueNote: varchar("revenueNote", { length: 200 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({ stableKeyUnique: uniqueIndex("workspaces_stable_key_uq").on(table.stableKey) }));

export const googleWorkspaceConnections = mysqlTable("googleWorkspaceConnections", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull().unique(),
  accountEmail: varchar("accountEmail", { length: 320 }).notNull(),
  encryptedTokens: mediumtext("encryptedTokens").notNull(),
  scopes: text("scopes").notNull(),
  connectedBy: int("connectedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({ workspaceIndex: index("google_workspace_connections_workspace_idx").on(table.workspaceId) }));

export const workspaceMembers = mysqlTable("workspaceMembers", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  userId: int("userId").notNull(),
  role: mysqlEnum("role", ["owner", "admin", "finance", "project_manager", "staff"]).notNull().default("staff"),
  title: varchar("title", { length: 120 }),
  /** Per-member module overrides granted by an owner or admin; null follows the role defaults. */
  access: json("access").$type<Record<string, boolean>>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  memberUnique: uniqueIndex("workspace_members_workspace_user_uq").on(table.workspaceId, table.userId),
  userIndex: index("workspace_members_user_idx").on(table.userId),
}));

export const departments = mysqlTable("departments", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  managerUserId: int("managerUserId"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  nameUnique: uniqueIndex("departments_workspace_name_uq").on(table.workspaceId, table.name),
  workspaceIndex: index("departments_workspace_idx").on(table.workspaceId),
}));

export type Department = typeof departments.$inferSelect;

export const EMPLOYMENT_STATUSES = ["active", "inactive", "on_leave"] as const;

export const employeeProfiles = mysqlTable("employeeProfiles", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  userId: int("userId").notNull(),
  employeeCode: varchar("employeeCode", { length: 40 }),
  phone: varchar("phone", { length: 40 }),
  photoUrl: mediumtext("photoUrl"),
  departmentId: int("departmentId"),
  jobTitle: varchar("jobTitle", { length: 120 }),
  reportingManagerUserId: int("reportingManagerUserId"),
  dateJoined: varchar("dateJoined", { length: 10 }),
  employmentStatus: mysqlEnum("employmentStatus", EMPLOYMENT_STATUSES).notNull().default("active"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  userUnique: uniqueIndex("employee_profiles_workspace_user_uq").on(table.workspaceId, table.userId),
  codeUnique: uniqueIndex("employee_profiles_workspace_code_uq").on(table.workspaceId, table.employeeCode),
  workspaceIndex: index("employee_profiles_workspace_idx").on(table.workspaceId),
  departmentIndex: index("employee_profiles_department_idx").on(table.departmentId),
}));

export type EmployeeProfile = typeof employeeProfiles.$inferSelect;

export const TASK_STATUSES = ["not_started", "in_progress", "under_review", "completed", "rejected"] as const;
export const TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;

export const tasks = mysqlTable("tasks", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  description: text("description"),
  assignedUserId: int("assignedUserId"),
  createdBy: int("createdBy"),
  departmentId: int("departmentId"),
  priority: mysqlEnum("priority", TASK_PRIORITIES).notNull().default("medium"),
  status: mysqlEnum("status", TASK_STATUSES).notNull().default("not_started"),
  startDate: varchar("startDate", { length: 10 }),
  dueDate: varchar("dueDate", { length: 10 }),
  completionNotes: text("completionNotes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  workspaceIndex: index("tasks_workspace_idx").on(table.workspaceId),
  assigneeIndex: index("tasks_assignee_idx").on(table.assignedUserId),
  departmentIndex: index("tasks_department_idx").on(table.departmentId),
  statusIndex: index("tasks_workspace_status_idx").on(table.workspaceId, table.status),
  dueIndex: index("tasks_due_idx").on(table.workspaceId, table.dueDate),
}));

export type Task = typeof tasks.$inferSelect;

export const taskComments = mysqlTable("taskComments", {
  id: int("id").autoincrement().primaryKey(),
  taskId: int("taskId").notNull(),
  authorUserId: int("authorUserId").notNull(),
  body: text("body").notNull(),
  createdAt: createdAt(),
}, table => ({
  taskIndex: index("task_comments_task_idx").on(table.taskId, table.createdAt),
}));

export type TaskComment = typeof taskComments.$inferSelect;

export const taskAttachments = mysqlTable("taskAttachments", {
  id: int("id").autoincrement().primaryKey(),
  taskId: int("taskId").notNull(),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  mimeType: varchar("mimeType", { length: 120 }),
  sizeBytes: int("sizeBytes"),
  data: longtext("data"),
  url: mediumtext("url"),
  createdBy: int("createdBy"),
  createdAt: createdAt(),
}, table => ({
  taskIndex: index("task_attachments_task_idx").on(table.taskId),
}));

export type TaskAttachment = typeof taskAttachments.$inferSelect;


export const CLIENTS_TYPES = ["lead", "prospect", "active", "previous", "inactive"] as const;

export const clients = mysqlTable("clients", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  code: varchar("code", { length: 24 }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  company: varchar("company", { length: 200 }),
  phone: varchar("phone", { length: 40 }),
  email: varchar("email", { length: 320 }),
  location: varchar("location", { length: 200 }),
  type: mysqlEnum("type", CLIENTS_TYPES).notNull().default("lead"),
  source: varchar("source", { length: 120 }),
  notes: text("notes"),
  createdBy: int("createdBy"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  codeUnique: uniqueIndex("clients_workspace_code_uq").on(table.workspaceId, table.code),
  workspaceIndex: index("clients_workspace_idx").on(table.workspaceId, table.type),
  nameIndex: index("clients_name_idx").on(table.name),
}));

export const clientNotes = mysqlTable("clientNotes", {
  id: int("id").autoincrement().primaryKey(),
  clientId: int("clientId").notNull(),
  kind: mysqlEnum("kind", ["note", "call", "email", "meeting", "whatsapp", "follow_up"]).notNull().default("note"),
  body: text("body").notNull(),
  followUpOn: varchar("followUpOn", { length: 10 }),
  followUpDone: boolean("followUpDone").notNull().default(false),
  authorUserId: int("authorUserId"),
  createdAt: createdAt(),
}, table => ({
  clientIndex: index("client_notes_client_idx").on(table.clientId, table.createdAt),
  followUpIndex: index("client_notes_follow_up_idx").on(table.followUpOn),
}));

export const services = mysqlTable("services", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  category: varchar("category", { length: 120 }).notNull().default("General"),
  description: text("description"),
  /** Deliverables shown as the published feature list, separated by " · ". */
  features: text("features"),
  priceMinor: int("priceMinor").notNull().default(0),
  /** Top of the published project estimate; null when the plan is a single starting price. */
  priceMaxMinor: int("priceMaxMinor"),
  /** True when the published estimate is open-ended, e.g. "$800-$2,500+". */
  priceMaxOpen: boolean("priceMaxOpen").notNull().default(false),
  /** Local-currency planning note, e.g. "≈ KSh 25,000 planning equivalent · USD/KSh may vary". */
  priceNote: varchar("priceNote", { length: 255 }),
  billing: mysqlEnum("billing", ["one_time", "recurring", "maintenance"]).notNull().default("one_time"),
  interval: varchar("interval", { length: 40 }),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  workspaceNameUnique: uniqueIndex("services_workspace_name_uq").on(table.workspaceId, table.name),
  workspaceIndex: index("services_workspace_idx").on(table.workspaceId),
}));

export const PROJECT_STATUSES = [
  "lead",
  "quotation_sent",
  "awaiting_deposit",
  "in_progress",
  "under_review",
  "completed",
  "delivered",
  "on_hold",
  "cancelled",
] as const;

export const projects = mysqlTable("projects", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  code: varchar("code", { length: 24 }).notNull(),
  clientId: int("clientId").notNull(),
  serviceId: int("serviceId"),
  name: varchar("name", { length: 240 }).notNull(),
  description: text("description"),
  serviceCategory: varchar("serviceCategory", { length: 120 }),
  budgetMinor: int("budgetMinor").notNull().default(0),
  startDate: varchar("startDate", { length: 10 }),
  deadline: varchar("deadline", { length: 10 }),
  status: mysqlEnum("status", PROJECT_STATUSES).notNull().default("lead"),
  progress: int("progress").notNull().default(0),
  notes: text("notes"),
  createdBy: int("createdBy"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  codeUnique: uniqueIndex("projects_workspace_code_uq").on(table.workspaceId, table.code),
  clientIndex: index("projects_client_idx").on(table.clientId),
  workspaceStatusIndex: index("projects_workspace_status_idx").on(table.workspaceId, table.status),
  deadlineIndex: index("projects_deadline_idx").on(table.deadline),
}));

export const projectMembers = mysqlTable("projectMembers", {
  id: int("id").autoincrement().primaryKey(),
  projectId: int("projectId").notNull(),
  userId: int("userId").notNull(),
  role: varchar("role", { length: 80 }).notNull().default("Contributor"),
  createdAt: createdAt(),
}, table => ({
  memberUnique: uniqueIndex("project_members_project_user_uq").on(table.projectId, table.userId),
  userIndex: index("project_members_user_idx").on(table.userId),
}));

export const projectTodos = mysqlTable("projectTodos", {
  id: int("id").autoincrement().primaryKey(),
  projectId: int("projectId").notNull(),
  workspaceId: int("workspaceId").notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  done: boolean("done").notNull().default(false),
  position: int("position").notNull().default(0),
  createdBy: int("createdBy"),
  completedAt: timestamp("completedAt"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  projectIndex: index("project_todos_project_idx").on(table.projectId),
  workspaceIndex: index("project_todos_workspace_idx").on(table.workspaceId),
}));

export type ProjectTodo = typeof projectTodos.$inferSelect;

export const TRANSACTION_KINDS = ["income", "expense"] as const;
export const TRANSACTION_STATUSES = ["received", "pending", "refunded", "cancelled"] as const;
export const EXPENSE_CATEGORIES = [
  "Software subscriptions",
  "API costs",
  "Hosting and domains",
  "Marketing",
  "Salaries and contractors",
  "Equipment",
  "Operations",
  "Other expenses",
] as const;

export const transactions = mysqlTable("transactions", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  kind: mysqlEnum("kind", TRANSACTION_KINDS).notNull(),
  clientId: int("clientId"),
  projectId: int("projectId"),
  serviceId: int("serviceId"),
  invoiceId: int("invoiceId"),
  occurredOn: varchar("occurredOn", { length: 10 }).notNull(),
  amountMinor: int("amountMinor").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  method: varchar("method", { length: 40 }),
  reference: varchar("reference", { length: 120 }),
  description: text("description"),
  category: varchar("category", { length: 80 }),
  status: mysqlEnum("status", TRANSACTION_STATUSES).notNull().default("received"),
  receiptUrl: varchar("receiptUrl", { length: 2048 }),
  createdBy: int("createdBy"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  workspaceDateIndex: index("transactions_workspace_date_idx").on(table.workspaceId, table.occurredOn),
  clientIndex: index("transactions_client_idx").on(table.clientId),
  projectIndex: index("transactions_project_idx").on(table.projectId),
  invoiceIndex: index("transactions_invoice_idx").on(table.invoiceId),
  kindIndex: index("transactions_workspace_kind_idx").on(table.workspaceId, table.kind, table.status),
}));

export const DOCUMENT_TYPES = ["quotation", "invoice", "receipt", "statement", "proposal"] as const;
export const DOCUMENT_STATUSES = ["draft", "sent", "partial", "paid", "overdue", "void"] as const;

export const documents = mysqlTable("documents", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  type: mysqlEnum("type", DOCUMENT_TYPES).notNull().default("invoice"),
  number: varchar("number", { length: 40 }).notNull(),
  clientId: int("clientId").notNull(),
  projectId: int("projectId"),
  status: mysqlEnum("status", DOCUMENT_STATUSES).notNull().default("draft"),
  issueDate: varchar("issueDate", { length: 10 }).notNull(),
  dueDate: varchar("dueDate", { length: 10 }),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  subtotalMinor: int("subtotalMinor").notNull().default(0),
  discountMinor: int("discountMinor").notNull().default(0),
  taxPercent: int("taxPercent").notNull().default(0),
  totalMinor: int("totalMinor").notNull().default(0),
  notes: text("notes"),
  paymentInstructions: text("paymentInstructions"),
  createdBy: int("createdBy"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  numberUnique: uniqueIndex("documents_workspace_number_uq").on(table.workspaceId, table.number),
  clientIndex: index("documents_client_idx").on(table.clientId),
  workspaceTypeIndex: index("documents_workspace_type_idx").on(table.workspaceId, table.type, table.status),
}));

export const documentItems = mysqlTable("documentItems", {
  id: int("id").autoincrement().primaryKey(),
  documentId: int("documentId").notNull(),
  description: varchar("description", { length: 400 }).notNull(),
  quantity: int("quantity").notNull().default(1),
  unitPriceMinor: int("unitPriceMinor").notNull().default(0),
  sortOrder: int("sortOrder").notNull().default(0),
}, table => ({ documentIndex: index("document_items_document_idx").on(table.documentId) }));

export const activities = mysqlTable("activities", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  actorUserId: int("actorUserId"),
  kind: varchar("kind", { length: 40 }).notNull(),
  entityType: varchar("entityType", { length: 40 }),
  entityId: int("entityId"),
  summary: varchar("summary", { length: 400 }).notNull(),
  amountMinor: int("amountMinor"),
  createdAt: createdAt(),
}, table => ({ workspaceIndex: index("activities_workspace_idx").on(table.workspaceId, table.createdAt) }));

export const auditLogs = mysqlTable("auditLogs", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  actorUserId: int("actorUserId"),
  action: varchar("action", { length: 60 }).notNull(),
  entityType: varchar("entityType", { length: 40 }).notNull(),
  entityId: int("entityId").notNull(),
  detail: json("detail").$type<Record<string, unknown>>(),
  createdAt: createdAt(),
}, table => ({ entityIndex: index("audit_entity_idx").on(table.entityType, table.entityId, table.createdAt) }));

/** Events mirrored from the public AgentPlus site into the management workspace. */
export const websiteEvents = mysqlTable("websiteEvents", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  eventType: mysqlEnum("eventType", ["visitor", "order", "subscriber", "analytics", "whatsapp"]).notNull(),
  externalId: varchar("externalId", { length: 180 }).notNull(),
  visitorId: varchar("visitorId", { length: 180 }),
  name: varchar("name", { length: 200 }),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 80 }),
  service: varchar("service", { length: 200 }),
  status: varchar("status", { length: 80 }),
  source: varchar("source", { length: 180 }),
  page: varchar("page", { length: 500 }),
  summary: varchar("summary", { length: 500 }),
  /** Country of the visit, taken from the proxy's IP header or the site's payload. */
  country: varchar("country", { length: 56 }),
  region: varchar("region", { length: 120 }),
  city: varchar("city", { length: 120 }),
  payload: json("payload").$type<Record<string, unknown> | null>(),
  occurredAt: timestamp("occurredAt").notNull().defaultNow(),
  createdAt: createdAt(),
}, table => ({
  externalUnique: uniqueIndex("website_events_workspace_external_uq").on(table.workspaceId, table.externalId),
  workspaceDateIndex: index("website_events_workspace_date_idx").on(table.workspaceId, table.occurredAt),
  typeIndex: index("website_events_workspace_type_idx").on(table.workspaceId, table.eventType, table.occurredAt),
}));

export type WebsiteEvent = typeof websiteEvents.$inferSelect;

/** The saved admin session for the public agentsplus.online site, one per workspace. */
export const siteConnections = mysqlTable("siteConnections", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull().unique(),
  /** The site's admin token, sealed with SESSION_SECRET. The API never returns it. */
  token: text("token").notNull(),
  connectedBy: int("connectedBy"),
  connectedAt: timestamp("connectedAt").defaultNow().notNull(),
  lastSyncAt: timestamp("lastSyncAt"),
  lastError: varchar("lastError", { length: 400 }),
});

/** A record copied from the public site's admin history: visitors, orders and notifications. */
export const siteHistory = mysqlTable("siteHistory", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  kind: varchar("kind", { length: 20 }).notNull(),
  externalId: varchar("externalId", { length: 190 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  detail: varchar("detail", { length: 500 }),
  status: varchar("status", { length: 60 }),
  country: varchar("country", { length: 56 }),
  occurredAt: timestamp("occurredAt").notNull(),
  createdAt: createdAt(),
}, table => ({
  externalUnique: uniqueIndex("site_history_workspace_external_uq").on(table.workspaceId, table.kind, table.externalId),
  dateIndex: index("site_history_workspace_date_idx").on(table.workspaceId, table.occurredAt),
}));

export type SiteHistoryRecord = typeof siteHistory.$inferSelect;

export const businessNotifications = mysqlTable("businessNotifications", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  /** Who caused the event, so a person is never alerted on their laptop about their own action. */
  actorUserId: int("actorUserId"),
  /** Set for a private event such as a direct message: only this member sees the row. Null reaches the workspace. */
  recipientUserId: int("recipientUserId"),
  kind: varchar("kind", { length: 40 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  body: varchar("body", { length: 500 }).notNull().default(""),
  link: varchar("link", { length: 200 }),
  readAt: timestamp("readAt"),
  createdAt: createdAt(),
}, table => ({ inboxIndex: index("business_notifications_workspace_idx").on(table.workspaceId, table.createdAt) }));

export const pushSubscriptions = mysqlTable("pushSubscriptions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  /** Web Push endpoint URL (unique per subscription). */
  endpoint: varchar("endpoint", { length: 500 }).notNull(),
  p256dh: varchar("p256dh", { length: 200 }).notNull(),
  auth: varchar("auth", { length: 100 }).notNull(),
  createdAt: createdAt(),
}, table => ({
  byUser: index("push_subscriptions_user_idx").on(table.userId),
  uniqueEndpoint: uniqueIndex("push_subscriptions_endpoint_unique").on(table.endpoint),
}));

export const assistantMessages = mysqlTable("assistantMessages", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  userId: int("userId").notNull(),
  role: mysqlEnum("role", ["user", "assistant"]).notNull(),
  content: text("content").notNull(),
  payload: json("payload").$type<Record<string, unknown>>(),
  createdAt: createdAt(),
}, table => ({
  threadIndex: index("assistant_thread_idx").on(table.workspaceId, table.userId, table.createdAt),
}));

export type AssistantMessage = typeof assistantMessages.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Service = typeof services.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type DocumentRecord = typeof documents.$inferSelect;

export const LEAVE_TYPES = ["annual", "sick", "personal", "unpaid"] as const;
export const LEAVE_STATUSES = ["pending", "approved", "declined", "cancelled"] as const;

export const attendanceRecords = mysqlTable("attendanceRecords", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  userId: int("userId").notNull(),
  businessDate: varchar("businessDate", { length: 10 }).notNull(),
  checkInAt: timestamp("checkInAt").notNull().defaultNow(),
  checkOutAt: timestamp("checkOutAt"),
  note: text("note"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  dailyUnique: uniqueIndex("attendance_workspace_user_date_uq").on(table.workspaceId, table.userId, table.businessDate),
  workspaceDateIndex: index("attendance_workspace_date_idx").on(table.workspaceId, table.businessDate),
  userDateIndex: index("attendance_user_date_idx").on(table.userId, table.businessDate),
}));

export const leaveRequests = mysqlTable("leaveRequests", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  userId: int("userId").notNull(),
  type: mysqlEnum("type", LEAVE_TYPES).notNull().default("annual"),
  startDate: varchar("startDate", { length: 10 }).notNull(),
  endDate: varchar("endDate", { length: 10 }).notNull(),
  reason: text("reason").notNull(),
  status: mysqlEnum("status", LEAVE_STATUSES).notNull().default("pending"),
  decisionBy: int("decisionBy"),
  decisionAt: timestamp("decisionAt"),
  decisionNote: text("decisionNote"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  workspaceStatusIndex: index("leave_workspace_status_idx").on(table.workspaceId, table.status, table.createdAt),
  userIndex: index("leave_user_idx").on(table.userId, table.createdAt),
}));

export type AttendanceRecord = typeof attendanceRecords.$inferSelect;
export type LeaveRequest = typeof leaveRequests.$inferSelect;

export const RESEARCH_ASSET_KINDS = ["image", "video", "link", "document"] as const;

/** Written research a team member files: text, images, uploaded video and video links. */
export const researchPosts = mysqlTable("researchPosts", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  authorUserId: int("authorUserId").notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  topic: varchar("topic", { length: 80 }).notNull().default(""),
  body: mediumtext("body").notNull(),
  pinned: boolean("pinned").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  workspaceIndex: index("research_posts_workspace_idx").on(table.workspaceId),
  workspaceUpdatedIndex: index("research_posts_workspace_updated_idx").on(table.workspaceId, table.updatedAt),
  authorIndex: index("research_posts_author_idx").on(table.authorUserId),
}));

/**
 * Attachments for a research entry. Images and uploaded videos keep their bytes in `data`
 * (base64) and are served by the authenticated /api/research/assets route; links keep their
 * provider and address in `url`.
 */
export const researchAssets = mysqlTable("researchAssets", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  postId: int("postId").notNull(),
  kind: mysqlEnum("kind", RESEARCH_ASSET_KINDS).notNull(),
  provider: varchar("provider", { length: 32 }).notNull().default(""),
  url: mediumtext("url"),
  mimeType: varchar("mimeType", { length: 120 }),
  fileName: varchar("fileName", { length: 255 }),
  sizeBytes: int("sizeBytes"),
  data: longtext("data"),
  createdAt: createdAt(),
}, table => ({
  postIndex: index("research_assets_post_idx").on(table.postId),
  workspaceIndex: index("research_assets_workspace_idx").on(table.workspaceId),
}));

export type ResearchPost = typeof researchPosts.$inferSelect;
export type ResearchAsset = typeof researchAssets.$inferSelect;

export const RESEARCH_EDIT_STATUSES = ["pending", "approved", "declined", "revoked"] as const;

/**
 * A teammate asking the author of a research entry for permission to edit it. One row per
 * (entry, asker): asking again refreshes the row, and an approval grants editing until revoked.
 */
export const researchEditRequests = mysqlTable("researchEditRequests", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  postId: int("postId").notNull(),
  requesterUserId: int("requesterUserId").notNull(),
  ownerUserId: int("ownerUserId").notNull(),
  message: varchar("message", { length: 500 }).notNull().default(""),
  status: mysqlEnum("status", RESEARCH_EDIT_STATUSES).notNull().default("pending"),
  decisionNote: varchar("decisionNote", { length: 500 }),
  decidedAt: timestamp("decidedAt"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  pairUnique: uniqueIndex("research_edit_requests_pair_uq").on(table.postId, table.requesterUserId),
  postIndex: index("research_edit_requests_post_idx").on(table.postId),
  ownerIndex: index("research_edit_requests_owner_idx").on(table.workspaceId, table.ownerUserId, table.status),
  requesterIndex: index("research_edit_requests_requester_idx").on(table.workspaceId, table.requesterUserId),
}));

/**
 * A merged copy of two research entries. `diff` is a unified diff kept in its own record so the
 * originals are never touched; `summary` is the AI's best-of-both write-up of the pair.
 */
export const researchMerges = mysqlTable("researchMerges", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  topic: varchar("topic", { length: 80 }).notNull().default(""),
  sourceIds: json("sourceIds").$type<number[]>().notNull(),
  sources: json("sources").$type<{ id: number; title: string; author: string }[]>(),
  diff: mediumtext("diff").notNull(),
  summary: mediumtext("summary"),
  summaryModel: varchar("summaryModel", { length: 80 }),
  summarisedAt: timestamp("summarisedAt"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  workspaceIndex: index("research_merges_workspace_idx").on(table.workspaceId, table.createdAt),
}));

export type ResearchEditRequest = typeof researchEditRequests.$inferSelect;
export type ResearchMerge = typeof researchMerges.$inferSelect;

export const MESSAGE_KINDS = ["direct", "broadcast"] as const;

/**
 * Team messaging. A direct message names one recipient and is only ever returned to its sender
 * and recipient. A broadcast leaves `recipientUserId` null and is readable by the whole workspace;
 * only owners and admins may send one.
 */
export const teamMessages = mysqlTable("teamMessages", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  senderUserId: int("senderUserId").notNull(),
  recipientUserId: int("recipientUserId"),
  kind: mysqlEnum("kind", MESSAGE_KINDS).notNull().default("direct"),
  body: text("body"),
  createdAt: createdAt(),
}, table => ({
  workspaceIndex: index("team_messages_workspace_idx").on(table.workspaceId),
  recipientIndex: index("team_messages_recipient_idx").on(table.recipientUserId),
  senderIndex: index("team_messages_sender_idx").on(table.senderUserId),
}));

export const teamMessageAttachments = mysqlTable("teamMessageAttachments", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  messageId: int("messageId").notNull(),
  kind: mysqlEnum("kind", ["image", "video", "document"] as const).notNull(),
  mimeType: varchar("mimeType", { length: 120 }),
  fileName: varchar("fileName", { length: 255 }),
  sizeBytes: int("sizeBytes"),
  data: longtext("data"),
  createdAt: createdAt(),
}, table => ({
  messageIndex: index("team_message_attachments_message_idx").on(table.messageId),
  workspaceIndex: index("team_message_attachments_workspace_idx").on(table.workspaceId),
}));

export type TeamMessageAttachment = typeof teamMessageAttachments.$inferSelect;

/** Per-member read state, so unread counts belong to a person rather than the workspace. */
export const teamMessageReads = mysqlTable("teamMessageReads", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  messageId: int("messageId").notNull(),
  userId: int("userId").notNull(),
  readAt: timestamp("readAt").defaultNow().notNull(),
}, table => ({
  readUnique: uniqueIndex("team_message_reads_message_user_uq").on(table.messageId, table.userId),
  userIndex: index("team_message_reads_user_idx").on(table.workspaceId, table.userId),
}));

export type TeamMessage = typeof teamMessages.$inferSelect;
export type TeamMessageRead = typeof teamMessageReads.$inferSelect;

/** The company's own live projects, as tracked by the project monitor. */
export const MONITOR_ENVIRONMENTS = ["production", "staging", "preview"] as const;

export const projectMonitors = mysqlTable("projectMonitors", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  url: varchar("url", { length: 2048 }).notNull(),
  description: varchar("description", { length: 500 }).notNull().default(""),
  environment: mysqlEnum("environment", MONITOR_ENVIRONMENTS).notNull().default("production"),
  /** Repository that ships the site, when it has one (`owner/name`). */
  repo: varchar("repo", { length: 160 }),
  active: boolean("active").notNull().default(true),
  sortOrder: int("sortOrder").notNull().default(0),
  createdBy: int("createdBy"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  workspaceIndex: index("project_monitors_workspace_idx").on(table.workspaceId, table.sortOrder),
  urlIndex: index("project_monitors_url_idx").on(table.workspaceId, table.url),
}));

/** One probe of one monitored site. Kept short: only the newest checks per site are retained. */
export const projectMonitorChecks = mysqlTable("projectMonitorChecks", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  monitorId: int("monitorId").notNull(),
  ok: boolean("ok").notNull(),
  statusCode: int("statusCode").notNull().default(0),
  latencyMs: int("latencyMs").notNull().default(0),
  detail: varchar("detail", { length: 200 }).notNull().default(""),
  checkedAt: timestamp("checkedAt").defaultNow().notNull(),
}, table => ({
  monitorIndex: index("project_monitor_checks_monitor_idx").on(table.monitorId, table.id),
  workspaceIndex: index("project_monitor_checks_workspace_idx").on(table.workspaceId, table.checkedAt),
}));

export type ProjectMonitor = typeof projectMonitors.$inferSelect;
export type ProjectMonitorCheck = typeof projectMonitorChecks.$inferSelect;

/**
 * Which Vercel project a monitored site is built from. One row per monitor, written only
 * when an owner or admin connects it. The access token is never stored here: it lives in
 * the server environment as `VERCEL_TOKEN`, so it can be revoked without touching the data.
 */
export const projectVercelLinks = mysqlTable("projectVercelLinks", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  monitorId: int("monitorId").notNull(),
  /** Vercel project id (`prj_…`) or its exact name; the API resolves both. */
  projectId: varchar("projectId", { length: 120 }).notNull(),
  connectedBy: int("connectedBy"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  monitorUnique: uniqueIndex("project_vercel_links_monitor_uq").on(table.workspaceId, table.monitorId),
}));

/**
 * The newest Vercel answer for one monitor, cached so a page view never calls Vercel.
 * Only the freshest `SNAPSHOT_HISTORY` rows per monitor are kept.
 */
export const projectInfraSnapshots = mysqlTable("projectInfraSnapshots", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  monitorId: int("monitorId").notNull(),
  capturedAt: timestamp("capturedAt").defaultNow().notNull(),
  ok: boolean("ok").notNull().default(false),
  /** State of the newest deployment, e.g. READY, BUILDING, ERROR. */
  deploymentState: varchar("deploymentState", { length: 24 }).notNull().default(""),
  deploymentUrl: varchar("deploymentUrl", { length: 1024 }).notNull().default(""),
  deploymentTarget: varchar("deploymentTarget", { length: 32 }).notNull().default(""),
  deploymentCommit: varchar("deploymentCommit", { length: 120 }).notNull().default(""),
  deploymentMessage: varchar("deploymentMessage", { length: 300 }).notNull().default(""),
  deployedAt: timestamp("deployedAt"),
  /** JSON array of the newest deployments, newest first. */
  deployments: longtext("deployments"),
  detail: varchar("detail", { length: 300 }).notNull().default(""),
}, table => ({
  monitorIndex: index("project_infra_snapshots_monitor_idx").on(table.monitorId, table.id),
  workspaceIndex: index("project_infra_snapshots_workspace_idx").on(table.workspaceId, table.capturedAt),
}));

/* ------------------------------------------------------------------ */
/* AI news desk                                                        */
/* ------------------------------------------------------------------ */

/** One story from a public AI news feed, kept per workspace with the AI's read on it. */
export const aiNews = mysqlTable("aiNews", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  /** Hash of the story's own feed id, so a replayed feed cannot duplicate it. */
  guid: varchar("guid", { length: 64 }).notNull(),
  source: varchar("source", { length: 48 }).notNull(),
  sourceLabel: varchar("sourceLabel", { length: 120 }).notNull(),
  region: varchar("region", { length: 48 }).notNull().default(""),
  title: varchar("title", { length: 500 }).notNull(),
  url: varchar("url", { length: 1000 }).notNull(),
  excerpt: text("excerpt"),
  publishedAt: timestamp("publishedAt").notNull(),
  fetchedAt: timestamp("fetchedAt").defaultNow().notNull(),
  /** Plain-English explanation of the story. */
  analysis: text("analysis"),
  /** What it could mean for this specific business. */
  impact: text("impact"),
  analysisModel: varchar("analysisModel", { length: 120 }),
  analysedAt: timestamp("analysedAt"),
}, table => ({
  guidUnique: uniqueIndex("ai_news_workspace_guid_uq").on(table.workspaceId, table.guid),
  feedIndex: index("ai_news_workspace_published_idx").on(table.workspaceId, table.publishedAt),
}));

export type AiNewsItem = typeof aiNews.$inferSelect;
