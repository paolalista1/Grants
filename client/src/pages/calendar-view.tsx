import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import listPlugin from "@fullcalendar/list";
import interactionPlugin from "@fullcalendar/interaction";
import { useState, useMemo } from "react";
import { useLocation } from "wouter";
import { getMatchCategory, formatAmountRange, getDeadlineUrgency } from "@/lib/constants";
import type { Grant } from "@shared/schema";
import { ExternalLink, DollarSign, Calendar, Building2 } from "lucide-react";

function getCalendarColor(score: number | null | undefined) {
  if (!score) return "#6b7280";
  if (score >= 90) return "#059669";
  if (score >= 75) return "#2563eb";
  if (score >= 60) return "#d97706";
  if (score >= 50) return "#ea580c";
  return "#6b7280";
}

function getDeadlineBorderColor(deadline: string | Date | null | undefined) {
  if (!deadline) return undefined;
  const d = new Date(deadline);
  const now = new Date();
  const daysLeft = Math.ceil((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (daysLeft < 0) return "#9ca3af";
  if (daysLeft <= 7) return "#dc2626";
  if (daysLeft <= 30) return "#f59e0b";
  return undefined;
}

export default function CalendarView() {
  const [, setLocation] = useLocation();
  const [selectedGrant, setSelectedGrant] = useState<Grant | null>(null);

  const { data: grants, isLoading } = useQuery<Grant[]>({
    queryKey: ["/api/grants"],
  });

  const events = useMemo(() => {
    if (!grants) return [];
    return grants
      .filter((g) => g.deadline)
      .map((g) => ({
        id: String(g.id),
        title: g.title,
        date: new Date(g.deadline!).toISOString().split("T")[0],
        backgroundColor: getCalendarColor(g.matchScore),
        borderColor: getDeadlineBorderColor(g.deadline) || getCalendarColor(g.matchScore),
        extendedProps: { grant: g },
      }));
  }, [grants]);

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-calendar-title">
          Grant Calendar
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          Track all grant deadlines at a glance
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <span className="inline-block w-3 h-3 rounded-full bg-emerald-600" />
          <span className="text-xs text-muted-foreground">Perfect (90+)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block w-3 h-3 rounded-full bg-blue-600" />
          <span className="text-xs text-muted-foreground">Strong (75-89)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block w-3 h-3 rounded-full bg-amber-500" />
          <span className="text-xs text-muted-foreground">Worth It (60-74)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block w-3 h-3 rounded-full bg-orange-500" />
          <span className="text-xs text-muted-foreground">Long Shot (50-59)</span>
        </div>
      </div>

      <Card>
        <CardContent className="p-4">
          {isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-[500px] w-full" />
            </div>
          ) : (
            <FullCalendar
              plugins={[dayGridPlugin, listPlugin, interactionPlugin]}
              initialView="dayGridMonth"
              headerToolbar={{
                left: "prev,next today",
                center: "title",
                right: "dayGridMonth,listMonth",
              }}
              events={events}
              eventClick={(info) => {
                const grant = info.event.extendedProps.grant as Grant;
                setSelectedGrant(grant);
              }}
              height="auto"
              eventDisplay="block"
              dayMaxEvents={3}
              eventContent={(arg) => (
                <div className="px-1.5 py-0.5 text-xs font-medium text-white truncate cursor-pointer">
                  {arg.event.title}
                </div>
              )}
            />
          )}
        </CardContent>
      </Card>

      <Dialog open={!!selectedGrant} onOpenChange={() => setSelectedGrant(null)}>
        <DialogContent className="max-w-lg">
          {selectedGrant && (
            <>
              <DialogHeader>
                <DialogTitle data-testid="text-grant-detail-title">
                  {selectedGrant.title}
                </DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div className="flex items-center gap-2 flex-wrap">
                  {selectedGrant.matchScore && (
                    <Badge variant="secondary">
                      <span
                        className={`inline-block w-2 h-2 rounded-full mr-1.5 ${getMatchCategory(selectedGrant.matchScore).color}`}
                      />
                      {selectedGrant.matchScore}% Match
                    </Badge>
                  )}
                  {selectedGrant.funderType && (
                    <Badge variant="outline">{selectedGrant.funderType}</Badge>
                  )}
                  {selectedGrant.focusAreas?.map((area) => (
                    <Badge key={area} variant="outline" className="text-xs">
                      {area}
                    </Badge>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-muted-foreground" />
                    <div>
                      <p className="text-xs text-muted-foreground">Funder</p>
                      <p className="text-sm font-medium">{selectedGrant.funder}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <DollarSign className="w-4 h-4 text-muted-foreground" />
                    <div>
                      <p className="text-xs text-muted-foreground">Amount</p>
                      <p className="text-sm font-medium">
                        {formatAmountRange(selectedGrant.amountMin, selectedGrant.amountMax)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-muted-foreground" />
                    <div>
                      <p className="text-xs text-muted-foreground">Deadline</p>
                      <p className="text-sm font-medium">
                        {selectedGrant.deadline
                          ? new Date(selectedGrant.deadline).toLocaleDateString()
                          : "Rolling"}
                      </p>
                    </div>
                  </div>
                </div>

                {selectedGrant.description && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">Description</p>
                    <p className="text-sm leading-relaxed">{selectedGrant.description}</p>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2">
                  {selectedGrant.url && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => window.open(selectedGrant.url!, "_blank")}
                      data-testid="button-view-grant-url"
                    >
                      <ExternalLink className="w-3 h-3 mr-1.5" />
                      View Grant
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() => {
                      setSelectedGrant(null);
                      setLocation(`/grants`);
                    }}
                    data-testid="button-generate-app"
                  >
                    Generate Application
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
