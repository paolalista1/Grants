import { Switch, Route, Redirect } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notification-bell";
import { ThemeProvider } from "@/lib/theme-provider";
import { Skeleton } from "@/components/ui/skeleton";
import Dashboard from "@/pages/dashboard";
import CalendarView from "@/pages/calendar-view";
import Grants from "@/pages/grants";
import Applications from "@/pages/applications";
import Profile from "@/pages/profile";
import Documents from "@/pages/documents";
import AnswerLibrary from "@/pages/answer-library";
import Onboarding from "@/pages/onboarding";
import NotFound from "@/pages/not-found";
import type { Nonprofit } from "@shared/schema";

function OnboardingRouter() {
  return (
    <Switch>
      <Route path="/onboarding" component={Onboarding} />
      <Route path="/profile" component={Profile} />
      <Route>
        <Redirect to="/onboarding" />
      </Route>
    </Switch>
  );
}

function AppRouter() {
  return (
    <Switch>
      <Route path="/" component={Dashboard} />
      <Route path="/calendar" component={CalendarView} />
      <Route path="/grants" component={Grants} />
      <Route path="/applications" component={Applications} />
      <Route path="/profile" component={Profile} />
      <Route path="/documents" component={Documents} />
      <Route path="/answer-library" component={AnswerLibrary} />
      <Route path="/onboarding" component={Onboarding} />
      <Route component={NotFound} />
    </Switch>
  );
}

function MainLayout() {
  const { data: nonprofit, isLoading, isError } = useQuery<Nonprofit>({
    queryKey: ["/api/nonprofit"],
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="space-y-3 w-64">
          <Skeleton className="h-8 w-48 mx-auto" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4 mx-auto" />
        </div>
      </div>
    );
  }

  const hasProfile = !isError && !!nonprofit?.profileComplete;

  if (!hasProfile) {
    return <OnboardingRouter />;
  }

  const style = {
    "--sidebar-width": "15rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider style={style as React.CSSProperties}>
      <div className="flex h-screen w-full">
        <AppSidebar />
        <div className="flex flex-col flex-1 min-w-0">
          <header className="flex items-center justify-between gap-2 p-2 border-b sticky top-0 z-50 bg-background">
            <SidebarTrigger data-testid="button-sidebar-toggle" />
            <div className="flex items-center gap-1">
              <NotificationBell />
              <ThemeToggle />
            </div>
          </header>
          <main className="flex-1 overflow-auto">
            <AppRouter />
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <MainLayout />
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
