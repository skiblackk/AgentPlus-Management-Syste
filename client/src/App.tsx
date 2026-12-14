import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Suspense, lazy } from "react";
import { Redirect, Route, Switch } from "wouter";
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

function Shell({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}

/** Shown while a page file downloads. It sits inside the workspace, so the menu stays usable. */
function PageLoading() {
  return (
    <div className="bx-loading" style={{ margin: "auto" }}>
      Opening this page…
    </div>
  );
}

function Router() {
  return (
    <Suspense fallback={<PageLoading />}>
      <Switch>
        <Route path="/" component={Home} />
        {/* The sign-in screen lives at the root; these paths are kept so a bookmark or a
            typed address lands on it instead of the not-found page. */}
        <Route path="/login" component={Home} />
        <Route path="/signin" component={Home} />
        <Route path="/dashboard"><Shell><Dashboard /></Shell></Route>
        <Route path="/people"><Shell><People /></Shell></Route>
        <Route path="/research"><Shell><Research /></Shell></Route>
        <Route path="/news"><Shell><AiNews /></Shell></Route>
        <Route path="/messages"><Shell><Messages /></Shell></Route>
        <Route path="/clients"><Shell><Clients /></Shell></Route>
        <Route path="/clients/:id"><Shell><ClientDetail /></Shell></Route>
        <Route path="/projects"><Shell><Projects /></Shell></Route>
        <Route path="/projects/:id"><Shell><ProjectDetail /></Shell></Route>
        <Route path="/monitor"><Shell><Monitor /></Shell></Route>
        <Route path="/monitor/:id"><Shell><MonitorDetail /></Shell></Route>
        <Route path="/departments"><Shell><Departments /></Shell></Route>
        <Route path="/employees"><Shell><Employees /></Shell></Route>
        <Route path="/tasks"><Shell><Tasks /></Shell></Route>
        <Route path="/hr-reports"><Shell><HRReports /></Shell></Route>
        <Route path="/finance"><Shell><Finance /></Shell></Route>
        <Route path="/documents"><Shell><Documents /></Shell></Route>
        <Route path="/invoices"><Redirect to="/documents" /></Route>
        <Route path="/services"><Shell><Services /></Shell></Route>
        <Route path="/reports"><Shell><Reports /></Shell></Route>
        <Route path="/team"><Shell><Team /></Shell></Route>
        <Route path="/integrations"><Shell><Integrations /></Shell></Route>
        <Route path="/website"><Shell><Website /></Shell></Route>
        <Route path="/assistant"><Shell><Assistant /></Shell></Route>
        <Route path="/admin"><Shell><Admin /></Shell></Route>
        <Route path="/404" component={NotFound} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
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
