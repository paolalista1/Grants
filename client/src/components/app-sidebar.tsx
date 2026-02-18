import { useLocation } from "wouter";
import {
  LayoutDashboard,
  CalendarDays,
  Search,
  FileText,
  Building2,
  Upload,
  BarChart3,
  BookOpen,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
} from "@/components/ui/sidebar";

const mainNav = [
  { title: "Dashboard", url: "/", icon: LayoutDashboard },
  { title: "Calendar", url: "/calendar", icon: CalendarDays },
  { title: "Grants", url: "/grants", icon: Search },
  { title: "Applications", url: "/applications", icon: FileText },
  { title: "Answer Library", url: "/answer-library", icon: BookOpen },
];

const setupNav = [
  { title: "Profile", url: "/profile", icon: Building2 },
  { title: "Documents", url: "/documents", icon: Upload },
];

export function AppSidebar() {
  const [location, setLocation] = useLocation();

  return (
    <Sidebar>
      <SidebarHeader className="p-4">
        <div className="flex items-center gap-2">
          <div className="flex items-center justify-center w-8 h-8 rounded-md bg-primary">
            <BarChart3 className="w-4 h-4 text-primary-foreground" />
          </div>
          <div>
            <h2 className="text-sm font-semibold leading-none">GrantFlow</h2>
            <p className="text-xs text-muted-foreground mt-0.5">Grant Discovery</p>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Main</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {mainNav.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton
                    onClick={() => setLocation(item.url)}
                    data-active={location === item.url}
                    data-testid={`nav-${item.title.toLowerCase()}`}
                    className="data-[active=true]:bg-sidebar-accent"
                  >
                    <item.icon className="w-4 h-4" />
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Setup</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {setupNav.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton
                    onClick={() => setLocation(item.url)}
                    data-active={location === item.url}
                    data-testid={`nav-${item.title.toLowerCase()}`}
                    className="data-[active=true]:bg-sidebar-accent"
                  >
                    <item.icon className="w-4 h-4" />
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-4">
        <p className="text-xs text-muted-foreground">
          Auto-discovery runs daily at 2 AM
        </p>
      </SidebarFooter>
    </Sidebar>
  );
}
