import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  Sparkles,
  Scissors,
  Plus,
  Target,
  RefreshCw,
  Zap,
  Lightbulb,
  ChevronDown,
  ChevronUp,
  Loader2,
  Copy,
  ExternalLink,
  TrendingUp,
  MessageSquare,
  Check,
} from "lucide-react";
import { useState, useRef, useCallback, useEffect } from "react";
import { formatCurrency } from "@/lib/constants";
import type { Application, Grant } from "@shared/schema";

type AppWithGrant = Application & { grant?: Grant };

type ResponseMeta = {
  wordCount: number;
  wordLimit?: number;
  confidence: string;
  customizations: string[];
  suggestions: string[];
  sourceLibraryIds: number[];
};

type SuccessStats = Record<string, { applied: number; won: number; winRate: number }>;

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
  const responseCount = app.generatedResponses ? Object.keys(app.generatedResponses).length : 0;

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
            <FileText className="w-3 h-3" />
            {responseCount} response{responseCount !== 1 ? "s" : ""}
          </div>
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="w-3 h-3" />
            {new Date(app.createdAt).toLocaleDateString()}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function ResponseEditor({
  appId,
  question,
  answer,
  meta,
  onUpdate,
  originalResponses,
}: {
  appId: number;
  question: string;
  answer: string;
  meta?: ResponseMeta;
  onUpdate: (text: string) => void;
  originalResponses: Record<string, string>;
}) {
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(true);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [refining, setRefining] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [edited, setEdited] = useState(false);
  const baselineRef = useRef(originalResponses[question] || "");

  const wordCount = answer.split(/\s+/).filter(Boolean).length;

  const trackEditMutation = useMutation({
    mutationFn: async ({ original, edited: editedText }: { original: string; edited: string }) => {
      await apiRequest("POST", "/api/edits/track", {
        applicationId: appId,
        questionId: question,
        originalText: original,
        editedText,
      });
    },
  });

  const handleBlur = useCallback(() => {
    if (answer !== baselineRef.current && answer.trim() !== "") {
      setEdited(true);
      trackEditMutation.mutate({ original: baselineRef.current, edited: answer });
      baselineRef.current = answer;
    }
  }, [answer]);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(answer);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Failed to copy", variant: "destructive" });
    }
  };

  const refineMutation = useMutation({
    mutationFn: async (action: string) => {
      setRefining(action);
      const res = await apiRequest("POST", `/api/applications/${appId}/refine`, {
        question,
        action,
        currentText: answer,
      });
      return res.json();
    },
    onSuccess: (data: { refinedText: string; wordCount: number; action: string }) => {
      onUpdate(data.refinedText);
      baselineRef.current = data.refinedText;
      toast({ title: "Response refined", description: `${data.action.replace("_", " ")} applied` });
      setRefining(null);
    },
    onError: (err: Error) => {
      toast({ title: "Refinement failed", description: err.message, variant: "destructive" });
      setRefining(null);
    },
  });

  const confidenceColor = meta?.confidence === "high"
    ? "text-emerald-600 dark:text-emerald-400"
    : meta?.confidence === "low"
    ? "text-amber-600 dark:text-amber-400"
    : "text-muted-foreground";

  return (
    <div className="border rounded-md" data-testid={`response-editor-${question.slice(0, 15).replace(/\s/g, "-")}`}>
      <div
        className="flex items-center justify-between gap-2 p-3 cursor-pointer"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2 flex-1 min-w-0">
          {expanded ? <ChevronUp className="w-4 h-4 shrink-0 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" />}
          <h4 className="text-sm font-medium truncate">{question}</h4>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {edited && (
            <Badge variant="outline" className="text-[10px]">
              <Pencil className="w-2.5 h-2.5 mr-0.5" />
              Edited
            </Badge>
          )}
          <span className="text-xs text-muted-foreground">{wordCount} words</span>
          {meta?.confidence && (
            <Badge variant="outline" className="text-[10px]">
              <span className={confidenceColor}>{meta.confidence}</span>
            </Badge>
          )}
        </div>
      </div>

      {expanded && (
        <div className="px-3 pb-3 space-y-3">
          <Textarea
            value={answer}
            onChange={(e) => onUpdate(e.target.value)}
            onBlur={handleBlur}
            className="min-h-[160px] text-sm"
            data-testid={`textarea-response-${question.slice(0, 20)}`}
          />

          <div className="flex items-center gap-1 flex-wrap">
            <Button
              size="sm"
              variant="outline"
              onClick={handleCopy}
              data-testid={`button-copy-${question.slice(0, 10)}`}
            >
              {copied ? <Check className="w-3 h-3 mr-1" /> : <Copy className="w-3 h-3 mr-1" />}
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={(e) => { e.stopPropagation(); refineMutation.mutate("shorten"); }}
              disabled={!!refining}
              data-testid={`button-shorten-${question.slice(0, 10)}`}
            >
              {refining === "shorten" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Scissors className="w-3 h-3 mr-1" />}
              Shorten
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={(e) => { e.stopPropagation(); refineMutation.mutate("add_example"); }}
              disabled={!!refining}
              data-testid={`button-example-${question.slice(0, 10)}`}
            >
              {refining === "add_example" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Plus className="w-3 h-3 mr-1" />}
              Add Example
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={(e) => { e.stopPropagation(); refineMutation.mutate("make_specific"); }}
              disabled={!!refining}
              data-testid={`button-specific-${question.slice(0, 10)}`}
            >
              {refining === "make_specific" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Target className="w-3 h-3 mr-1" />}
              Make Specific
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={(e) => { e.stopPropagation(); refineMutation.mutate("strengthen"); }}
              disabled={!!refining}
              data-testid={`button-strengthen-${question.slice(0, 10)}`}
            >
              {refining === "strengthen" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Zap className="w-3 h-3 mr-1" />}
              Strengthen
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={(e) => { e.stopPropagation(); refineMutation.mutate("regenerate"); }}
              disabled={!!refining}
              data-testid={`button-regenerate-${question.slice(0, 10)}`}
            >
              {refining === "regenerate" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <RefreshCw className="w-3 h-3 mr-1" />}
              Regenerate
            </Button>
          </div>

          {meta?.customizations && meta.customizations.length > 0 && (
            <div className="text-xs space-y-1">
              <p className="font-medium flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                Customized for this funder:
              </p>
              <ul className="list-disc list-inside text-muted-foreground space-y-0.5">
                {meta.customizations.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}

          {meta?.suggestions && meta.suggestions.length > 0 && (
            <>
              <button
                onClick={(e) => { e.stopPropagation(); setShowSuggestions(!showSuggestions); }}
                className="text-xs flex items-center gap-1 text-muted-foreground"
                data-testid={`button-toggle-suggestions-${question.slice(0, 10)}`}
              >
                <Lightbulb className="w-3 h-3" />
                {meta.suggestions.length} AI suggestion{meta.suggestions.length !== 1 ? "s" : ""}
                {showSuggestions ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
              {showSuggestions && (
                <div className="text-xs space-y-1 p-2 rounded-md bg-muted/50">
                  {meta.suggestions.map((s, i) => (
                    <p key={i} className="text-muted-foreground">{s}</p>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function OutcomeFeedbackPanel({
  app,
  onOutcomeSubmit,
  isPending,
}: {
  app: AppWithGrant;
  onOutcomeSubmit: (outcome: string, feedback: string) => void;
  isPending: boolean;
}) {
  const [feedback, setFeedback] = useState("");
  const isDecided = app.outcome === "awarded" || app.outcome === "rejected";

  if (app.status !== "submitted" && app.status !== "awarded" && app.status !== "rejected") {
    return null;
  }

  return (
    <div className="border rounded-md p-3 space-y-3" data-testid="panel-outcome-feedback">
      <div className="flex items-center gap-2">
        <MessageSquare className="w-4 h-4 text-muted-foreground" />
        <h4 className="text-sm font-medium" data-testid="text-outcome-title">
          {isDecided ? "Outcome Recorded" : "Record Outcome"}
        </h4>
      </div>

      {!isDecided && (
        <>
          <p className="text-xs text-muted-foreground">
            When you hear back, record the outcome so the system can learn what works for future applications.
          </p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOutcomeSubmit("awarded", feedback)}
              disabled={isPending}
              data-testid="button-outcome-awarded"
            >
              <Award className="w-3 h-3 mr-1" />
              Awarded
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOutcomeSubmit("rejected", feedback)}
              disabled={isPending}
              data-testid="button-outcome-rejected"
            >
              <XCircle className="w-3 h-3 mr-1" />
              Rejected
            </Button>
          </div>
          <Textarea
            placeholder="What worked well? What could be improved? (Optional but helps the system learn)"
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            className="min-h-[80px] text-sm"
            data-testid="textarea-outcome-feedback"
          />
        </>
      )}

      {isDecided && (
        <div className="text-xs text-muted-foreground">
          <Badge variant={app.outcome === "awarded" ? "default" : "secondary"} className="mb-2" data-testid="badge-outcome-result">
            {app.outcome === "awarded" ? "Awarded" : "Rejected"}
          </Badge>
          <p>Outcome recorded. The system is learning from this result to improve future applications.</p>
        </div>
      )}
    </div>
  );
}

function SuccessInsightsBar({ stats }: { stats: SuccessStats }) {
  const entries = Object.entries(stats).filter(([_, s]) => s.applied > 0);
  if (entries.length === 0) return null;

  return (
    <div className="flex items-center gap-3 flex-wrap p-2 rounded-md bg-muted" data-testid="panel-success-insights">
      <div className="flex items-center gap-1 text-xs font-medium">
        <TrendingUp className="w-3.5 h-3.5" />
        Win Rates:
      </div>
      {entries.map(([type, s]) => (
        <Badge key={type} variant="outline" className="text-[10px]" data-testid={`badge-win-rate-${type}`}>
          {type}: {Math.round(s.winRate * 100)}% ({s.won}/{s.applied})
        </Badge>
      ))}
    </div>
  );
}

export default function Applications() {
  const { toast } = useToast();
  const [selectedApp, setSelectedApp] = useState<AppWithGrant | null>(null);
  const [editedResponses, setEditedResponses] = useState<Record<string, string>>({});
  const [originalResponses, setOriginalResponses] = useState<Record<string, string>>({});
  const [tab, setTab] = useState("all");

  const { data: apps, isLoading } = useQuery<AppWithGrant[]>({
    queryKey: ["/api/applications"],
  });

  const { data: insights } = useQuery<{ stats: SuccessStats }>({
    queryKey: ["/api/success-insights"],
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

  const outcomeMutation = useMutation({
    mutationFn: async ({ id, outcome, userFeedback }: { id: number; outcome: string; userFeedback: string }) => {
      await apiRequest("POST", `/api/applications/${id}/outcome`, { outcome, userFeedback });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/applications"] });
      queryClient.invalidateQueries({ queryKey: ["/api/success-insights"] });
      toast({ title: "Outcome recorded", description: "The system will learn from this result" });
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

  const responseMeta = selectedApp?.responseMeta as Record<string, ResponseMeta> | undefined;
  const funderPriorities = selectedApp?.funderPriorities as string[] | undefined;
  const successStats = insights?.stats || {};

  return (
    <div className="p-6 space-y-4 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-applications-title">
          Applications
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          Review, edit, and refine your AI-generated grant applications
        </p>
      </div>

      <SuccessInsightsBar stats={successStats} />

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
                const responses = (app.generatedResponses as Record<string, string>) || {};
                setSelectedApp(app);
                setEditedResponses({ ...responses });
                setOriginalResponses({ ...responses });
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
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-hidden flex flex-col">
          {selectedApp && (
            <>
              <DialogHeader>
                <DialogTitle>{selectedApp.grant?.title || `Application #${selectedApp.id}`}</DialogTitle>
                <DialogDescription>{selectedApp.grant?.funder}</DialogDescription>
              </DialogHeader>

              <div className="flex items-center gap-3 flex-wrap">
                {selectedApp.recommendedAmount && (
                  <div className="flex items-center gap-2 p-2 rounded-md bg-muted flex-1 min-w-0">
                    <div>
                      <p className="text-[10px] text-muted-foreground">Recommended</p>
                      <p className="text-sm font-bold">{formatCurrency(selectedApp.recommendedAmount)}</p>
                    </div>
                    {selectedApp.amountJustification && (
                      <>
                        <Separator orientation="vertical" className="h-8" />
                        <p className="text-[10px] text-muted-foreground flex-1">{selectedApp.amountJustification}</p>
                      </>
                    )}
                  </div>
                )}
                {funderPriorities && funderPriorities.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    {funderPriorities.slice(0, 4).map((p, i) => (
                      <Badge key={i} variant="secondary" className="text-[10px]" data-testid={`badge-funder-priority-${i}`}>
                        {p}
                      </Badge>
                    ))}
                  </div>
                )}
                {selectedApp.grant?.applicationUrl && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(selectedApp.grant!.applicationUrl!, "_blank")}
                    data-testid="button-open-grant-site"
                  >
                    <ExternalLink className="w-3 h-3 mr-1" />
                    Open Grant Application
                  </Button>
                )}
              </div>

              <ScrollArea className="flex-1 -mx-6 px-6">
                <div className="space-y-3 pb-4">
                  {editedResponses && Object.entries(editedResponses).map(([question, answer]) => (
                    <ResponseEditor
                      key={question}
                      appId={selectedApp.id}
                      question={question}
                      answer={answer}
                      meta={responseMeta?.[question]}
                      originalResponses={originalResponses}
                      onUpdate={(text) =>
                        setEditedResponses((prev) => ({
                          ...prev,
                          [question]: text,
                        }))
                      }
                    />
                  ))}

                  {selectedApp.budgetTable && selectedApp.budgetTable.length > 0 && (
                    <div className="border rounded-md p-3">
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

                  <OutcomeFeedbackPanel
                    app={selectedApp}
                    isPending={outcomeMutation.isPending}
                    onOutcomeSubmit={(outcome, feedback) => {
                      outcomeMutation.mutate({
                        id: selectedApp.id,
                        outcome,
                        userFeedback: feedback,
                      });
                      setSelectedApp({ ...selectedApp, outcome });
                    }}
                  />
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
                  onClick={() => downloadMutation.mutate(selectedApp.id)}
                  data-testid="button-download-app"
                >
                  <Download className="w-3 h-3 mr-1.5" />
                  Download
                </Button>
                <Button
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
