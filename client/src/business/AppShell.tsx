import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, Redirect, useLocation } from "wouter";
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  Cable,
  ChevronDown,
  ClipboardList,
  FileText,
  FolderKanban,
  Landmark,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  MessagesSquare,
  ImagePlus,
  Moon,
  Newspaper,
  Package,
  Plus,
  Receipt,
  Search,
  Settings2,
  ShieldCheck,
  Headset,
  Sun,
  Trash2,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { useTheme } from "@/contexts/ThemeContext";
import {
  alertPermission,
  alertsEnabled,
  askForAlerts,
  setAlertsEnabled,
  showAlert,
  useDesktopAlerts,
} from "./desktopAlerts";
import { initials, relativeTime } from "./format";
import { Badge, Button, Input, Modal, StatusBadge, cls } from "./ui";

type NavPermission = "dashboard" | "people" | "research" | "news" | "messages" | "assistant" | "finance" | "crm" | "projects" | "monitor" | "catalog" | "team" | "employees" | "departments" | "tasks";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const NAV: { label: string; items: { href: string; label: string; icon: ReactNode; permission?: NavPermission }[] }[] = [
  {
    label: "Workspace",
    items: [
      { href: "/dashboard", label: "Overview", icon: <LayoutDashboard size={16} />, permission: "dashboard" },
      { href: "/research", label: "Research", icon: <BookOpen size={16} />, permission: "research" },
      { href: "/news", label: "AI news", icon: <Newspaper size={16} />, permission: "news" },
      { href: "/messages", label: "Messages", icon: <MessagesSquare size={16} />, permission: "messages" },
      { href: "/assistant", label: "Assistant", icon: <Headset size={16} />, permission: "assistant" },
    ],
  },
  {
    label: "Revenue",
    items: [
      { href: "/clients", label: "Clients", icon: <Users size={16} />, permission: "crm" },
      { href: "/projects", label: "Projects", icon: <FolderKanban size={16} />, permission: "projects" },
      { href: "/finance", label: "Finance", icon: <Landmark size={16} />, permission: "finance" },
    ],
  },
  {
    label: "Delivery",
    items: [
      { href: "/documents", label: "Invoices & quotes", icon: <FileText size={16} />, permission: "finance" },
      { href: "/services", label: "Services", icon: <Package size={16} /> },
      { href: "/reports", label: "Reports", icon: <Receipt size={16} />, permission: "finance" },
      { href: "/monitor", label: "Project monitor", icon: <Activity size={16} />, permission: "monitor" },
    ],
  },
  {
    label: "People & HR",
    items: [
      { href: "/people", label: "People", icon: <UsersRound size={16} />, permission: "people" },
      { href: "/departments", label: "Departments", icon: <Building2 size={16} />, permission: "departments" },
      { href: "/employees", label: "Employees", icon: <Users size={16} />, permission: "employees" },
      { href: "/tasks", label: "Tasks", icon: <ClipboardList size={16} />, permission: "tasks" },
      { href: "/hr-reports", label: "HR reports", icon: <BarChart3 size={16} />, permission: "tasks" },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/team", label: "Team", icon: <UsersRound size={16} />, permission: "team" },
      { href: "/integrations", label: "Integrations", icon: <Cable size={16} />, permission: "team" },
      { href: "/website", label: "Website activity", icon: <Activity size={16} />, permission: "team" },
      { href: "/admin", label: "Control room", icon: <ShieldCheck size={16} />, permission: "team" },
    ],
  },
];

const QUICK_ACTIONS = [
  { label: "New client", href: "/clients?new=1", icon: <Users size={15} /> },
  { label: "New project", href: "/projects?new=1", icon: <FolderKanban size={15} /> },
  { label: "Record income", href: "/finance?new=income", icon: <Landmark size={15} /> },
  { label: "Record expense", href: "/finance?new=expense", icon: <Receipt size={15} /> },
  { label: "New invoice", href: "/documents?new=invoice", icon: <FileText size={15} /> },
  { label: "New quotation", href: "/documents?new=quotation", icon: <Building2 size={15} /> },
];

export default function AppShell({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const utils = trpc.useUtils();
  const [location, setLocation] = useLocation();
  const session = trpc.business.session.useQuery(undefined, { enabled: Boolean(auth.user), retry: 1 });
  const notifications = trpc.business.notifications.list.useQuery(undefined, {
    enabled: Boolean(auth.user),
    // A visible tab checks at most every thirty minutes, and a hidden tab does not poll at all:
    // polls are a recurring bill on a serverless plan that charges per invocation and per
    // active-CPU second. Opening the bell asks for fresh rows straight away instead.
    refetchInterval: () =>
      typeof document !== "undefined" && document.visibilityState === "visible" ? 1_800_000 : false,
    refetchIntervalInBackground: false,
  });
  const markRead = trpc.business.notifications.markRead.useMutation({
    onSuccess: () => void notifications.refetch(),
  });
  const markAllRead = trpc.business.notifications.markAllRead.useMutation({
    onSuccess: () => void notifications.refetch(),
  });
  const pushSubscribe = trpc.business.push.subscribe.useMutation();
  const pushUnsubscribe = trpc.business.push.unsubscribe.useMutation();
  const updateWorkspace = trpc.business.workspace.update.useMutation({
    onSuccess: async () => {
      toast.success("Workspace updated");
      await session.refetch();
    },
    onError: error => toast.error(error.message),
  });

  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Navigation groups work as an accordion: the section you are in is the one that is open.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const active = NAV.find(entry => entry.items.some(item => location === item.href || location.startsWith(`${item.href}/`)));
    return active ? { [active.label]: true } : { Workspace: true };
  });
  const [query, setQuery] = useState("");
  const [logoBusy, setLogoBusy] = useState(false);
  const deferredQuery = useDeferredValue(query);
  const search = trpc.business.search.useQuery(
    { q: deferredQuery.trim() },
    { enabled: paletteOpen && deferredQuery.trim().length > 1, retry: 1 }
  );
  const { theme, toggleTheme } = useTheme();

  const closeAll = () => {
    setNotifOpen(false);
    setQuickOpen(false);
    setProfileOpen(false);
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(open => !open);
        setQuery("");
      }
      if (event.key === "Escape") {
        setPaletteOpen(false);
        closeAll();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    closeAll();
    setMenuOpen(false);
  }, [location]);

  // Opening a page expands its section and folds the others away, so the menu stays short.
  useEffect(() => {
    const group = NAV.find(entry => entry.items.some(item => location === item.href || location.startsWith(`${item.href}/`)));
    if (!group) return;
    setOpenGroups(current => (current[group.label] ? current : { [group.label]: true }));
  }, [location]);

  const permissions = session.data?.permissions;
  const visibleNav = useMemo(
    () =>
      NAV.map(group => ({
        ...group,
        items: group.items.filter(item => !item.permission || permissions?.[item.permission]),
      })).filter(group => group.items.length > 0),
    [permissions]
  );

  const unread = notifications.data?.unread ?? 0;

  /* Messages raise their own inbox rows only for the person they are addressed to, so the sidebar
     link counts unread messages from the same poll the Messages page uses. */
  const messagesOverview = trpc.messages.overview.useQuery(undefined, {
    enabled: Boolean(permissions?.messages),
    refetchInterval: () =>
      typeof document !== "undefined" && document.visibilityState === "visible" ? 1_800_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const unreadMessages = messagesOverview.data
    ? messagesOverview.data.broadcast.unread +
      messagesOverview.data.contacts.reduce((total, contact) => total + contact.unread, 0)
    : 0;

  const meId = session.data?.user.id ?? null;
  const [alertsOn, setAlertsOn] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [alertState, setAlertState] = useState<NotificationPermission | "unsupported">(() => alertPermission());

  // iPhones only allow web notifications once AgentPlus is added to the Home Screen.
  const iosNeedsInstall =
    typeof navigator !== "undefined" &&
    /iphone|ipad|ipod/i.test(navigator.userAgent) &&
    !window.matchMedia("(display-mode: standalone)").matches &&
    !(navigator as unknown as { standalone?: boolean }).standalone;

  useEffect(() => {
    setAlertState(alertPermission());
  }, []);

  // A phone only labels alerts as AgentPlus instead of Chrome once the app is installed,
  // so keep the browser's install prompt around and offer it from the alerts panel.
  useEffect(() => {
    const capture = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const installed = () => setInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  useEffect(() => {
    setAlertsOn(Boolean(meId) && alertsEnabled(meId as number) && alertPermission() === "granted");
  }, [meId]);

  // Keep a web push subscription in sync with the alerts toggle so a phone can be reached
  // even when the app (and its tab) is fully closed.
  useEffect(() => {
    if (!alertsOn || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
    let cancelled = false;
    (async () => {
      try {
        const registration = await navigator.serviceWorker.ready;
        const { publicKey } = await utils.business.push.vapidPublicKey.fetch();
        if (!publicKey || cancelled) return;
        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
          });
        }
        const json = subscription.toJSON();
        if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
          await pushSubscribe.mutateAsync({
            endpoint: json.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          });
        }
      } catch (error) {
        console.warn("[AgentPlus] push subscription failed", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [alertsOn, utils, pushSubscribe]);

  useDesktopAlerts(notifications.data?.rows, {
    enabled: alertsOn,
    userId: meId,
    onOpen: link => {
      if (link) setLocation(link);
    },
  });

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    setInstallPrompt(null);
    if (choice.outcome === "accepted") toast.success("AgentPlus installed — alerts will show as AgentPlus");
  };

  const toggleAlerts = async () => {
    if (!meId) return;
    if (alertsOn) {
      setAlertsEnabled(meId, false);
      setAlertsOn(false);
      // Drop the server row and the browser subscription: off has to mean no more pushes.
      void (async () => {
        try {
          const registration = await navigator.serviceWorker.ready;
          const subscription = await registration.pushManager.getSubscription();
          if (subscription) {
            await pushUnsubscribe.mutateAsync({ endpoint: subscription.endpoint });
            await subscription.unsubscribe();
          }
        } catch (error) {
          console.warn("[AgentPlus] push unsubscribe failed", error);
        }
      })();
      toast.success("Device alerts off");
      return;
    }
    const result = await askForAlerts();
    setAlertState(result);
    if (result !== "granted") {
      toast.error(
        result === "denied"
          ? "This browser blocked notifications for AgentPlus. Allow them in the site settings."
          : "Laptop alerts need notification permission"
      );
      return;
    }
    setAlertsEnabled(meId, true);
    setAlertsOn(true);
    toast.success("Device alerts on");
  };

  const go = (href: string) => {
    setPaletteOpen(false);
    setQuery("");
    setLocation(href);
  };

  const uploadLogo = async (file?: File) => {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) {
      toast.error("Choose a PNG, JPG or WebP image");
      return;
    }
    setLogoBusy(true);
    try {
      const dataUrl = await resizeImage(file, 320);
      updateWorkspace.mutate({ logoUrl: dataUrl });
    } catch {
      toast.error("That image could not be read");
    } finally {
      setLogoBusy(false);
    }
  };

  if (auth.loading) {
    return (
      <div className="bx-app">
        <div className="bx-loading" style={{ margin: "auto" }}>
          <Loader2 size={18} className="bx-spin" /> Loading your workspace
        </div>
      </div>
    );
  }
  if (!auth.user) return <Redirect to="/" />;
  if (session.isLoading) {
    return (
      <div className="bx-app">
        <div className="bx-loading" style={{ margin: "auto" }}>
          <Loader2 size={18} className="bx-spin" /> Preparing AgentPlus
        </div>
      </div>
    );
  }
  if (session.error || !session.data) {
    return (
      <div className="bx-app">
        <div className="bx-empty" style={{ margin: "auto" }}>
          <b>Workspace unavailable</b>
          <p>{session.error?.message ?? "Your session could not be loaded."}</p>
          <Button variant="primary" onClick={() => void session.refetch()}>Try again</Button>
        </div>
      </div>
    );
  }

  const { user, role, workspace } = session.data;
  const searchGroups = search.data
    ? [
        { label: "Clients", href: (id: number) => `/clients/${id}`, items: search.data.clients.map(c => ({ id: c.id, title: c.name, meta: c.company ?? c.code, icon: <Users size={15} /> })) },
        { label: "Projects", href: (id: number) => `/projects/${id}`, items: search.data.projects.map(p => ({ id: p.id, title: p.name, meta: p.code, icon: <FolderKanban size={15} /> })) },
        { label: "Documents", href: (id: number) => `/documents?doc=${id}`, items: search.data.documents.map(d => ({ id: d.id, title: d.number, meta: d.type, icon: <FileText size={15} /> })) },
        { label: "Transactions", href: () => `/finance`, items: search.data.transactions.map(t => ({ id: t.id, title: t.description ?? "Transaction", meta: `${t.kind} · ${t.occurredOn}`, icon: <Landmark size={15} /> })) },
        { label: "Services", href: () => `/services`, items: search.data.services.map(s => ({ id: s.id, title: s.name, meta: s.category, icon: <Package size={15} /> })) },
      ].filter(group => group.items.length > 0)
    : [];
  const hasResults = searchGroups.length > 0;

  return (
    <div className="bx-app">
      {menuOpen && <div className="bx-sidebar-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className={cls("bx-sidebar", menuOpen && "open")}>
        <div className="bx-brand">
          <div className="bx-logo has-image">
            <img src={workspace.logoUrl || "/agentplus-logo.jpeg"} alt={`${workspace.name || "AgentPlus"} logo`} />
          </div>
          <div className="bx-brand-copy">
            <b>AgentPlus</b>
            <small>BUSINESS OS</small>
          </div>
          <button className="bx-icon-btn bx-menu-btn" style={{ marginLeft: "auto" }} aria-label="Close menu" onClick={() => setMenuOpen(false)}>
            <X size={16} />
          </button>
        </div>

        <button className="bx-workspace" onClick={() => setSettingsOpen(true)}>
          <span>{(workspace.name || "A")[0].toUpperCase()}</span>
          <span>{workspace.name}</span>
          <ChevronDown size={13} />
        </button>

        <nav className="bx-nav" aria-label="Main navigation">
          {visibleNav.map(group => {
            const open = openGroups[group.label] ?? false;
            return (
              <div key={group.label} className="bx-nav-group">
                <button
                  type="button"
                  className="bx-nav-toggle"
                  aria-expanded={open}
                  aria-controls={`nav-${group.label}`}
                  onClick={() => setOpenGroups(current => ({ ...current, [group.label]: !open }))}
                >
                  <span>{group.label}</span>
                  <ChevronDown size={12} className={cls("bx-nav-chevron", open && "open")} />
                </button>
                {open && (
                  <div id={`nav-${group.label}`} className="bx-nav-items">
                    {group.items.map(item => {
                      const active = location === item.href || location.startsWith(`${item.href}/`);
                      return (
                        <Link key={item.href} href={item.href} className={cls("bx-nav-item", active && "active")} aria-current={active ? "page" : undefined}>
                          {item.icon}
                          <span>{item.label}</span>
                          {item.href === "/messages" && unreadMessages > 0 && (
                            <span
                              className="bx-nav-count hot"
                              title={`${unreadMessages} unread message${unreadMessages === 1 ? "" : "s"}`}
                            >
                              {unreadMessages > 9 ? "9+" : unreadMessages}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="bx-sidebar-foot">
          <div className="bx-side-user">
            <div className="bx-avatar">{initials(user.name)}</div>
            <div>
              <b>{user.name || "Team member"}</b>
              <small>{role.replace(/_/g, " ")}</small>
            </div>
            <button className="bx-icon-btn" aria-label="Sign out" title="Sign out" onClick={() => void auth.logout()}>
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      <div className="bx-main">
        <header className="bx-topbar">
          <button className="bx-icon-btn bx-menu-btn" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
            <Menu size={18} />
          </button>
          <button className="bx-search-trigger" onClick={() => { setPaletteOpen(true); setQuery(""); }}>
            <Search size={15} />
            <span>Search clients, projects, invoices…</span>
            <kbd>⌘K</kbd>
          </button>

          <div className="bx-topbar-right">
            <div className="bx-menu-wrap">
              <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => { setQuickOpen(open => !open); setNotifOpen(false); setProfileOpen(false); }}>
                New
              </Button>
              {quickOpen && (
                <div className="bx-dropdown">
                  <div className="bx-dropdown-label">Quick actions</div>
                  {QUICK_ACTIONS.map(action => (
                    <button key={action.href} className="bx-dropdown-item" onClick={() => { setQuickOpen(false); setLocation(action.href); }}>
                      {action.icon}
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="bx-menu-wrap">
              <button
                className="bx-icon-btn"
                aria-label="Notifications"
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  setQuickOpen(false);
                  setProfileOpen(false);
                  if (next) void notifications.refetch();
                }}
              >
                <Bell size={17} />
                {unread > 0 && <span className="bx-badge-count">{unread > 9 ? "9+" : unread}</span>}
              </button>
              {notifOpen && (
                <div className="bx-notif-panel">
                  <div className="bx-dropdown-head">
                    <b>Notifications</b>
                    {unread > 0 && <button onClick={() => markAllRead.mutate()}>Mark all read</button>}
                  </div>
                  <div className="bx-notif-list">
                    {(notifications.data?.rows ?? []).length === 0 && (
                      <div className="bx-empty" style={{ padding: "28px 18px" }}>
                        <b>You're all caught up</b>
                        <p>Payments, new clients and project updates land here.</p>
                      </div>
                    )}
                    {(notifications.data?.rows ?? []).map(item => (
                      <button
                        key={item.id}
                        className={cls("bx-notif", !item.readAt && "unread")}
                        onClick={() => {
                          if (!item.readAt) markRead.mutate({ id: item.id });
                          if (item.link) setLocation(item.link);
                          setNotifOpen(false);
                        }}
                      >
                        <span className="bx-notif-icon"><Bell size={13} /></span>
                        <div>
                          <b>{item.title}</b>
                          <p>{item.body}</p>
                          <small>{relativeTime(item.createdAt)}</small>
                        </div>
                      </button>
                    ))}
                  </div>
                  <div className="bx-notif-foot">
                    <div>
                      <b>Device alerts</b>
                      <small>
                        {iosNeedsInstall
                          ? "On iPhone, add AgentPlus to your Home Screen to install it and turn on notifications"
                          : alertState === "unsupported"
                            ? "This browser cannot show them"
                            : alertState === "denied"
                              ? "Blocked — allow notifications for this site in your browser"
                              : alertsOn
                                ? installPrompt
                                  ? "New activity reaches this device even when AgentPlus is closed · install AgentPlus so alerts are labelled AgentPlus, not Chrome"
                                  : "New activity reaches this device even when AgentPlus is closed"
                                : "Get a notification on this device when something new happens"}
                      </small>
                    </div>
                    {alertState !== "unsupported" && alertState !== "denied" && (
                      <Button size="sm" variant={alertsOn ? "ghost" : "outline"} onClick={() => void toggleAlerts()}>
                        {alertsOn ? "Turn off" : "Turn on"}
                      </Button>
                    )}
                    {installPrompt && (
                      <Button
                        size="sm"
                        variant="outline"
                        title="Install AgentPlus so alerts arrive as AgentPlus instead of Chrome"
                        onClick={() => void installApp()}
                      >
                        Install app
                      </Button>
                    )}
                    {alertsOn && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => showAlert("AgentPlus alerts are on", "New activity will pop up on this device.")}
                      >
                        Test
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button className="bx-icon-btn" aria-label="Toggle theme" title="Toggle theme" onClick={() => toggleTheme?.()}>
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>

            <div className="bx-topbar-divider" />

            <div className="bx-menu-wrap">
              <button className="bx-user-chip" onClick={() => { setProfileOpen(open => !open); setQuickOpen(false); setNotifOpen(false); }}>
                <div className="bx-avatar">{initials(user.name)}</div>
                <b>{user.name?.split(" ")[0] ?? "Account"}</b>
                <ChevronDown size={13} />
              </button>
              {profileOpen && (
                <div className="bx-dropdown">
                  <div style={{ padding: "8px 10px 10px" }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>{user.name}</div>
                    <div style={{ fontSize: 11, color: "var(--bx-faint)" }}>{user.email}</div>
                    <div style={{ marginTop: 6 }}><StatusBadge status={role} label={role.replace(/_/g, " ")} /></div>
                  </div>
                  <div className="bx-dropdown-sep" />
                  <button className="bx-dropdown-item" onClick={() => { setProfileOpen(false); setSettingsOpen(true); }}>
                    <Settings2 size={15} /> Workspace settings
                  </button>
                  <button className="bx-dropdown-item" onClick={() => toggleTheme?.()}>
                    {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />} {theme === "dark" ? "Light" : "Dark"} theme
                  </button>
                  <div className="bx-dropdown-sep" />
                  <button className="bx-dropdown-item" onClick={() => void auth.logout()}>
                    <LogOut size={15} /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="bx-content">{children}</main>
      </div>

      {paletteOpen && (
        <div className="bx-scrim" onMouseDown={event => event.target === event.currentTarget && setPaletteOpen(false)}>
          <div className="bx-palette" role="dialog" aria-label="Global search">
            <div className="bx-palette-input">
              <Search size={18} />
              <input
                autoFocus
                value={query}
                placeholder="Search clients, projects, transactions, invoices, services…"
                onChange={event => setQuery(event.target.value)}
              />
              {search.isFetching && <Loader2 size={15} className="bx-spin" />}
              <button className="bx-icon-btn" aria-label="Close search" onClick={() => setPaletteOpen(false)}><X size={16} /></button>
            </div>
            <div className="bx-palette-results">
              {query.trim().length < 2 && (
                <div style={{ padding: "10px 8px" }}>
                  <div className="bx-palette-group" style={{ padding: "0 0 8px" }}>Quick actions</div>
                  {QUICK_ACTIONS.slice(0, 4).map(action => (
                    <button key={action.href} className="bx-palette-item" onClick={() => go(action.href)}>
                      {action.icon}
                      <span>{action.label}</span>
                    </button>
                  ))}
                </div>
              )}
              {query.trim().length > 1 && !search.isFetching && !hasResults && (
                <div className="bx-empty" style={{ padding: "30px 18px" }}>
                  <b>No matches for “{query}”</b>
                  <p>Try a client name, project code, invoice number or amount reference.</p>
                </div>
              )}
              {searchGroups.map(group => (
                <div key={group.label}>
                  <div className="bx-palette-group">{group.label}</div>
                  {group.items.map(item => (
                    <button key={`${group.label}-${item.id}`} className="bx-palette-item" onClick={() => go(group.href(item.id))}>
                      {item.icon}
                      <span>{item.title}</span>
                      <small>{item.meta}</small>
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className="bx-palette-foot">
              <span><kbd>↵</kbd> open</span>
              <span><kbd>esc</kbd> close</span>
              <span style={{ marginLeft: "auto" }}>Search respects your role permissions</span>
            </div>
          </div>
        </div>
      )}

      {settingsOpen && (
        <Modal title="Workspace settings" subtitle="Your AgentPlus workspace and access" onClose={() => setSettingsOpen(false)}>
          <div className="bx-logo-edit">
            <div className="bx-logo-preview">
              {workspace.logoUrl ? <img src={workspace.logoUrl} alt={`${workspace.name} logo`} /> : <span>{(workspace.name || "A")[0].toUpperCase()}</span>}
            </div>
            <div className="bx-logo-copy">
              <b>Company logo</b>
              <p>Shown in the sidebar and on every invoice, quotation and receipt PDF.</p>
              {permissions?.team && (
                <div className="bx-logo-actions">
                  <label className="bx-btn bx-btn-sm bx-btn-outline">
                    {logoBusy ? <><Loader2 size={13} className="bx-spin" /> Uploading…</> : <><ImagePlus size={13} /> {workspace.logoUrl ? "Replace logo" : "Upload logo"}</>}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      onChange={event => { void uploadLogo(event.target.files?.[0]); event.target.value = ""; }}
                    />
                  </label>
                  {workspace.logoUrl && (
                    <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => updateWorkspace.mutate({ logoUrl: null })}>
                      Remove
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
          <dl className="bx-kv">
            <dt>Workspace</dt>
            <dd>{workspace.name}</dd>
            <dt>Website</dt>
            <dd>{workspace.websiteUrl || "Not set"}</dd>
            <dt>Signed in as</dt>
            <dd>{user.name} · {user.email}</dd>
            <dt>Your role</dt>
            <dd><StatusBadge status={role} label={role.replace(/_/g, " ")} /></dd>
            <dt>Currency</dt>
            <dd>USD</dd>
            <dt>Theme</dt>
            <dd><Badge tone="slate">{theme === "dark" ? "Dark" : "Light"}</Badge></dd>
          </dl>
          <p className="bx-muted">
            Roles are managed under Team. Financial figures, invoices and reports are only visible to owners, admins and finance managers.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            {permissions?.team && <Button onClick={() => { setSettingsOpen(false); setLocation("/team"); }}>Manage team</Button>}
            <Button variant="primary" onClick={() => setSettingsOpen(false)}>Done</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function Protected({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}

/** Shrinks an uploaded logo before it is stored, so the workspace row and PDFs stay light. */
async function resizeImage(file: File, max: number): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL("image/png");
}

/** Decodes a base64url VAPID public key into the bytes PushManager expects. */
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) output[i] = raw.charCodeAt(i);
  return output;
}
