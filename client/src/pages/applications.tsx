import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import {
  FileText,
  Download,
  CheckCircle2,
  Clock,
  Send,
  Award,
  XCircle,
  DollarSign,
  Pencil,
} from "lucide-react";
import { useState } from "react";
import { formatCurrency } from "@/lib/constants";
import type { Application, Grant } from "@shared/schema";

type AppWithGrant = Application & { grant?: Grant };

const statusConfig: Record<string, { label: string; icon: React.ElementType; color: string }> = {
  drafting: { label: "Drafting", icon: Pencil, color: "text-amber-600 dark:text-amber-400" },
  ready: { label: "Ready", icon: CheckCircle2, color: "text-blue-600 dark:text-blue-400" },
  submitted: { label: "Submitted", icon: Send, color: "text-emerald-600 dark:text-emerald-400" },
  awarded: { label: "Awarded", icon: Award, color: "text-emerald-700 dark:text-emerald-300" },
  rejected: { label: "Rejected", icon: XCircle, color: "text-red-600 dark:text-red-400" },
};

function AppCard({ app, onClick }: { app: AppWithGrant; onClick: () => void }) {
  const config = statusConfig[app.status || "drafting"] || statusConfig.drafting;
  const Icon = config.icon;

  return (
    <Card className="hover-elevate cursor-pointer" onClick={onClick} data-testid={`card-app-${app.id}`}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold truncate">
              {app.grant?.title || `Application #${app.id}`}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {app.grant?.funder || "Unknown Funder"}
            </p>
          </div>
          <Badge variant="outline" className="shrink-0">
            <Icon className={`w-3 h-3 mr-1 ${config.color}`} />
            {config.label}
          </Badge>
        </div>
        <div className="flex items-center gap-3 mt-3 flex-wrap">
          {app.recommendedAmount && (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <DollarSign className="w-3 h-3" />
              {formatCurrency(app.recommendedAmount)}
            </div>
          )}
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="w-3 h-3" />
            {new Date(app.createdAt).toLocaleDateString()}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Applications() {
  const { toast } = useToast();
  const [selectedApp, setSelectedApp] = useState<AppWithGrant | null>(null);
  const [editedResponses, setEditedResponses] = useState<Record<string, string>>({});
  const [tab, setTab] = useState("all");

  const { data: apps, isLoading } = useQuery<AppWithGrant[]>({
    queryKey: ["/api/applications"],
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Partial<Application> }) => {
      await apiRequest("PATCH", `/api/applications/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/applications"] });
      toast({ title: "Application updated" });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const downloadMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/applications/${id}/download`);
      if (!res.ok) throw new Error("Download failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `application-${id}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const filtered = apps?.filter((a) => {
    if (tab === "all") return true;
    return a.status === tab;
  }) ?? [];

  const counts = {
    all: apps?.length ?? 0,
    drafting: apps?.filter((a) => a.status === "drafting").length ?? 0,
    ready: apps?.filter((a) => a.status === "ready").length ?? 0,
    submitted: apps?.filter((a) => a.status === "submitted").length ?? 0,
  };

  return (
    <div className="p-6 space-y-4 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-applications-title">
          Applications
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          Review, edit, and track your grant applications
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList data-testid="tabs-app-status">
          <TabsTrigger value="all">All ({counts.all})</TabsTrigger>
          <TabsTrigger value="drafting">Drafts ({counts.drafting})</TabsTrigger>
          <TabsTrigger value="ready">Ready ({counts.ready})</TabsTrigger>
          <TabsTrigger value="submitted">Submitted ({counts.submitted})</TabsTrigger>
        </TabsList>
      </Tabs>

      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-4 space-y-3">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filtered.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((app) => (
            <AppCard
              key={app.id}
              app={app}
              onClick={() => {
                setSelectedApp(app);
                setEditedResponses(
                  (app.generatedResponses as Record<string, string>) || {}
                );
              }}
            />
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <FileText className="w-10 h-10 text-muted-foreground mb-3" />
            <p className="text-sm font-medium">No applications yet</p>
            <p className="text-xs text-muted-foreground mt-1">
              Select grants and click "Generate Application" to get started
            </p>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!selectedApp} onOpenChange={() => setSelectedApp(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
          {selectedApp && (
            <>
              <DialogHeader>
                <DialogTitle>{selectedApp.grant?.title || `Application #${selectedApp.id}`}</DialogTitle>
                <DialogDescription>{selectedApp.grant?.funder}</DialogDescription>
              </DialogHeader>

              {selectedApp.recommendedAmount && (
                <div className="flex items-center gap-4 p-3 rounded-md bg-muted">
                  <div>
                    <p className="text-xs text-muted-foreground">Recommended Amount</p>
                    <p className="text-lg font-bold">{formatCurrency(selectedApp.recommendedAmount)}</p>
                  </div>
                  {selectedApp.amountJustification && (
                    <>
                      <Separator orientation="vertical" className="h-10" />
                      <p className="text-xs text-muted-foreground flex-1">{selectedApp.amountJustification}</p>
                    </>
                  )}
                </div>
              )}

              <ScrollArea className="flex-1 -mx-6 px-6">
                <div className="space-y-4 pb-4">
                  {editedResponses && Object.entries(editedResponses).map(([question, answer]) => (
                    <div key={question}>
                      <label className="text-sm font-medium block mb-1.5">{question}</label>
                      <Textarea
                        value={answer}
                        onChange={(e) =>
                          setEditedResponses((prev) => ({
                            ...prev,
                            [question]: e.target.value,
                          }))
                        }
                        className="min-h-[120px] text-sm"
                        data-testid={`textarea-response-${question.slice(0, 20)}`}
                      />
                    </div>
                  ))}

                  {selectedApp.budgetTable && selectedApp.budgetTable.length > 0 && (
                    <div>
                      <h3 className="text-sm font-medium mb-2">Budget</h3>
                      <div className="rounded-md border">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b bg-muted">
                              <th className="text-left p-2 font-medium">Line Item</th>
                              <th className="text-right p-2 font-medium">Amount</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedApp.budgetTable.map((item, i) => (
                              <tr key={i} className="border-b last:border-0">
                                <td className="p-2">{item.lineItem}</td>
                                <td className="p-2 text-right">{formatCurrency(item.amount)}</td>
                              </tr>
                            ))}
                            <tr className="bg-muted font-medium">
                              <td className="p-2">Total</td>
                              <td className="p-2 text-right">
                                {formatCurrency(
                                  selectedApp.budgetTable.reduce((s, i) => s + i.amount, 0)
                                )}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </ScrollArea>

              <DialogFooter className="gap-2 flex-wrap">
                <Select
                  value={selectedApp.status || "drafting"}
                  onValueChange={(val) => {
                    updateMutation.mutate({ id: selectedApp.id, data: { status: val } });
                    setSelectedApp({ ...selectedApp, status: val });
                  }}
                >
                  <SelectTrigger className="w-36" data-testid="select-app-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="drafting">Drafting</SelectItem>
                    <SelectItem value="ready">Ready</SelectItem>
                    <SelectItem value="submitted">Submitted</SelectItem>
                    <SelectItem value="awarded">Awarded</SelectItem>
                    <SelectItem value="rejected">Rejected</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => downloadMutation.mutate(selectedApp.id)}
                  data-testid="button-download-app"
                >
                  <Download className="w-3 h-3 mr-1.5" />
                  Download
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    updateMutation.mutate({
                      id: selectedApp.id,
                      data: { generatedResponses: editedResponses },
                    });
                    setSelectedApp(null);
                  }}
                  data-testid="button-save-app"
                >
                  <CheckCircle2 className="w-3 h-3 mr-1.5" />
                  Save Changes
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
