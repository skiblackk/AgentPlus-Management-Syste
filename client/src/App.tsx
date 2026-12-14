import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Suspense, lazy, type ComponentType, type LazyExoticComponent } from "react";
import { Redirect, Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import AppShell from "./business/AppShell";
import "./business.css";

/**
 * The sign-in screen loads with the first file, because a visitor sees it before anything else.
 * Every workspace page is loaded only when it is opened. Before this split the browser fetched
 * one 930 kB file to show any page at all; now the dashboard arrives with a small shell and one
 * page file.
 */
const Admin = lazy(() => import("./business/pages/Admin"));
const Departments = lazy(() => import("./business/pages/Departments"));
const Employees = lazy(() => import("./business/pages/Employees"));
const Tasks = lazy(() => import("./business/pages/Tasks"));
const HRReports = lazy(() => import("./business/pages/HRReports"));
const Assistant = lazy(() => import("./business/pages/Assistant"));
const ClientDetail = lazy(() => import("./business/pages/ClientDetail"));
const Clients = lazy(() => import("./business/pages/Clients"));
const Dashboard = lazy(() => import("./business/pages/Dashboard"));
const Documents = lazy(() => import("./business/pages/Documents"));
const Finance = lazy(() => import("./business/pages/Finance"));
const People = lazy(() => import("./business/pages/People"));
const ProjectDetail = lazy(() => import("./business/pages/ProjectDetail"));
const Projects = lazy(() => import("./business/pages/Projects"));
const Monitor = lazy(() => import("./business/pages/Monitor"));
const MonitorDetail = lazy(() => import("./business/pages/MonitorDetail"));
const Reports = lazy(() => import("./business/pages/Reports"));
const Research = lazy(() => import("./business/pages/Research"));
const AiNews = lazy(() => import("./business/pages/AiNews"));
const Messages = lazy(() => import("./business/pages/Messages"));
const Services = lazy(() => import("./business/pages/Services"));
const Team = lazy(() => import("./business/pages/Team"));
const Integrations = lazy(() => import("./business/pages/Integrations"));
const Website = lazy(() => import("./business/pages/Website"));

type LazyPage = LazyExoticComponent<ComponentType>;

/** One table for the workspace: it renders the routes and it tells the router what belongs to the shell. */
const PAGES: { path: string; page: LazyPage }[] = [
  { path: "/dashboard", page: Dashboard },
  { path: "/people", page: People },
  { path: "/research", page: Research },
  { path: "/news", page: AiNews },
  { path: "/messages", page: Messages },
  { path: "/clients", page: Clients },
  { path: "/clients/:id", page: ClientDetail },
  { path: "/projects", page: Projects },
  { path: "/projects/:id", page: ProjectDetail },
  { path: "/monitor", page: Monitor },
  { path: "/monitor/:id", page: MonitorDetail },
  { path: "/departments", page: Departments },
  { path: "/employees", page: Employees },
  { path: "/tasks", page: Tasks },
  { path: "/hr-reports", page: HRReports },
  { path: "/finance", page: Finance },
  { path: "/documents", page: Documents },
  { path: "/services", page: Services },
  { path: "/reports", page: Reports },
  { path: "/team", page: Team },
  { path: "/integrations", page: Integrations },
  { path: "/website", page: Website },
  { path: "/assistant", page: Assistant },
  { path: "/admin", page: Admin },
];

/** "/clients/:id" belongs to "/clients", so a detail page keeps the shell too. */
const SHELL_PREFIXES = PAGES.map(entry => entry.path.replace(/\/:.*$/, ""));

function isShellPath(location: string) {
  return SHELL_PREFIXES.some(prefix => location === prefix || location.startsWith(`${prefix}/`));
}

/** Shown while a page file downloads. It sits inside the workspace, so the menu stays usable. */
function PageLoading() {
  return (
    <div className="bx-loading" style={{ margin: "auto" }}>
      Opening this page…
    </div>
  );
}

/**
 * The shell wraps the switch, not each page. React keeps one AppShell for every workspace
 * address, so moving between pages no longer rebuilds the sidebar and no longer repeats the
 * session and notification queries. Only the page area waits for its file.
 */
function Workspace() {
  return (
    <AppShell>
      <Suspense fallback={<PageLoading />}>
        <Switch>
          {PAGES.map(entry => (
            <Route key={entry.path} path={entry.path} component={entry.page} />
          ))}
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </AppShell>
  );
}

function Router() {
  const [location] = useLocation();
  if (isShellPath(location)) return <Workspace />;
  return (
    <Switch>
      <Route path="/" component={Home} />
      {/* The sign-in screen lives at the root; these paths are kept so a bookmark or a
          typed address lands on it instead of the not-found page. */}
      <Route path="/login" component={Home} />
      <Route path="/signin" component={Home} />
      <Route path="/invoices"><Redirect to="/documents" /></Route>
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable>
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
