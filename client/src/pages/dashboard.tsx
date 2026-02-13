import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Search,
  Target,
  FileText,
  Award,
  ArrowRight,
  CalendarDays,
  TrendingUp,
  Building2,
} from "lucide-react";
import { useLocation } from "wouter";
import { getMatchCategory, getDeadlineUrgency, formatAmountRange } from "@/lib/constants";
import type { Grant, Application } from "@shared/schema";

interface DashboardStats {
  newGrantsThisWeek: number;
  perfectMatches: number;
  applicationsInProgress: number;
  submitted: number;
  totalAwarded: number;
  totalRequested: number;
}

function StatCard({
  title,
  value,
  icon: Icon,
  subtitle,
}: {
  title: string;
  value: string | number;
  icon: React.ElementType;
  subtitle?: string;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        <Icon className="w-4 h-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        {subtitle && <p className="text-xs text-muted-foreground mt-1">{subtitle}</p>}
      </CardContent>
    </Card>
  );
}

function GrantRow({ grant }: { grant: Grant }) {
  const [, setLocation] = useLocation();
  const match = getMatchCategory(grant.matchScore);
  const urgency = getDeadlineUrgency(grant.deadline);

  return (
    <div
      className="flex items-center justify-between gap-4 py-3 hover-elevate rounded-md px-3 cursor-pointer"
      onClick={() => setLocation(`/grants`)}
      data-testid={`grant-row-${grant.id}`}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm font-medium truncate">{grant.title}</p>
          {grant.matchScore && (
            <Badge variant="secondary" className="text-xs shrink-0">
              <span className={`inline-block w-2 h-2 rounded-full mr-1 ${match.color}`} />
              {grant.matchScore}%
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground mt-0.5">{grant.funder}</p>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <span className="text-xs text-muted-foreground">
          {formatAmountRange(grant.amountMin, grant.amountMax)}
        </span>
        {urgency && (
          <span className={`text-xs font-medium ${urgency.color}`}>{urgency.label}</span>
        )}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [, setLocation] = useLocation();

  const { data: stats, isLoading: statsLoading } = useQuery<DashboardStats>({
    queryKey: ["/api/dashboard/stats"],
  });

  const { data: topGrants, isLoading: grantsLoading } = useQuery<Grant[]>({
    queryKey: ["/api/grants", "?limit=8&minScore=60"],
  });

  const { data: recentApps, isLoading: appsLoading } = useQuery<Application[]>({
    queryKey: ["/api/applications", "?limit=5"],
  });

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-dashboard-title">Dashboard</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Your grant discovery overview
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {statsLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <CardHeader className="pb-2">
                <Skeleton className="h-4 w-24" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-8 w-16" />
              </CardContent>
            </Card>
          ))
        ) : (
          <>
            <StatCard
              title="New This Week"
              value={stats?.newGrantsThisWeek ?? 0}
              icon={Search}
              subtitle="Grants discovered"
            />
            <StatCard
              title="Perfect Matches"
              value={stats?.perfectMatches ?? 0}
              icon={Target}
              subtitle="Score 90+"
            />
            <StatCard
              title="In Progress"
              value={stats?.applicationsInProgress ?? 0}
              icon={FileText}
              subtitle="Applications being drafted"
            />
            <StatCard
              title="Submitted"
              value={stats?.submitted ?? 0}
              icon={Award}
              subtitle="Awaiting decisions"
            />
          </>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-base">Top Grant Matches</CardTitle>
              <p className="text-xs text-muted-foreground mt-1">
                Highest scoring opportunities
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setLocation("/grants")}
              data-testid="button-view-all-grants"
            >
              View All
              <ArrowRight className="w-3 h-3 ml-1" />
            </Button>
          </CardHeader>
          <CardContent>
            {grantsLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-4 py-3">
                    <Skeleton className="h-4 flex-1" />
                    <Skeleton className="h-4 w-20" />
                  </div>
                ))}
              </div>
            ) : topGrants && topGrants.length > 0 ? (
              <div className="divide-y divide-border">
                {topGrants.slice(0, 6).map((grant) => (
                  <GrantRow key={grant.id} grant={grant} />
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Search className="w-10 h-10 text-muted-foreground mb-3" />
                <p className="text-sm text-muted-foreground">No grants found yet</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Set up your profile to start matching
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={() => setLocation("/profile")}
                  data-testid="button-setup-profile"
                >
                  Setup Profile
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
              <CardTitle className="text-base">Upcoming Deadlines</CardTitle>
              <CalendarDays className="w-4 h-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {grantsLoading ? (
                <div className="space-y-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} className="h-10" />
                  ))}
                </div>
              ) : topGrants && topGrants.filter(g => g.deadline).length > 0 ? (
                <div className="space-y-3">
                  {topGrants
                    .filter((g) => g.deadline)
                    .sort((a, b) => new Date(a.deadline!).getTime() - new Date(b.deadline!).getTime())
                    .slice(0, 5)
                    .map((grant) => {
                      const urgency = getDeadlineUrgency(grant.deadline);
                      return (
                        <div key={grant.id} className="flex items-center justify-between gap-2">
                          <p className="text-sm truncate flex-1">{grant.title}</p>
                          {urgency && (
                            <span className={`text-xs font-medium shrink-0 ${urgency.color}`}>
                              {urgency.label}
                            </span>
                          )}
                        </div>
                      );
                    })}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No upcoming deadlines
                </p>
              )}
              <Button
                variant="outline"
                size="sm"
                className="w-full mt-4"
                onClick={() => setLocation("/calendar")}
                data-testid="button-view-calendar"
              >
                View Calendar
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
              <CardTitle className="text-base">Quick Actions</CardTitle>
              <TrendingUp className="w-4 h-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="space-y-2">
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start"
                onClick={() => setLocation("/grants")}
                data-testid="button-browse-grants"
              >
                <Search className="w-3 h-3 mr-2" />
                Browse Grants
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start"
                onClick={() => setLocation("/applications")}
                data-testid="button-view-applications"
              >
                <FileText className="w-3 h-3 mr-2" />
                View Applications
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start"
                onClick={() => setLocation("/profile")}
                data-testid="button-edit-profile"
              >
                <Building2 className="w-3 h-3 mr-2" />
                Edit Profile
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
