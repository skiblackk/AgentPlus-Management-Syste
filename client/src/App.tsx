import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Redirect, Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import AppShell from "./business/AppShell";
import Admin from "./business/pages/Admin";
import Departments from "./business/pages/Departments";
import Employees from "./business/pages/Employees";
import Tasks from "./business/pages/Tasks";
import HRReports from "./business/pages/HRReports";
import Assistant from "./business/pages/Assistant";
import ClientDetail from "./business/pages/ClientDetail";
import Clients from "./business/pages/Clients";
import Dashboard from "./business/pages/Dashboard";
import Documents from "./business/pages/Documents";
import Finance from "./business/pages/Finance";
import People from "./business/pages/People";
import ProjectDetail from "./business/pages/ProjectDetail";
import Projects from "./business/pages/Projects";
import Monitor from "./business/pages/Monitor";
import MonitorDetail from "./business/pages/MonitorDetail";
import Reports from "./business/pages/Reports";
import Research from "./business/pages/Research";
import AiNews from "./business/pages/AiNews";
import Messages from "./business/pages/Messages";
import Services from "./business/pages/Services";
import Team from "./business/pages/Team";
import Integrations from "./business/pages/Integrations";
import Website from "./business/pages/Website";
import "./business.css";

function Shell({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}

function Router() {
  return (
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
