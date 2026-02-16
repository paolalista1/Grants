import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Search,
  Filter,
  ExternalLink,
  FileText,
  DollarSign,
  Calendar,
  X,
  Loader2,
  Globe,
  RefreshCw,
  Sparkles,
  Info,
  ThumbsUp,
  ThumbsDown,
  Target,
  Tag,
  MapPin,
  TrendingUp,
  BarChart3,
  Eye,
  EyeOff,
  Plus,
  Link,
  Bot,
} from "lucide-react";
import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import {
  FOCUS_AREAS,
  FUNDER_TYPES,
  getMatchCategory,
  getDeadlineUrgency,
  formatAmountRange,
} from "@/lib/constants";
import type { Grant } from "@shared/schema";

function GrantCard({
  grant,
  selected,
  onSelect,
  onView,
}: {
  grant: Grant;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onView: () => void;
}) {
  const match = getMatchCategory(grant.matchScore);
  const urgency = getDeadlineUrgency(grant.deadline);

  return (
    <Card
      className="hover-elevate cursor-pointer transition-all"
      data-testid={`card-grant-${grant.id}`}
    >
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          <Checkbox
            checked={selected}
            onCheckedChange={onSelect}
            className="mt-1 shrink-0"
            data-testid={`checkbox-grant-${grant.id}`}
          />
          <div className="flex-1 min-w-0" onClick={onView}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-semibold leading-tight">{grant.title}</h3>
                <p className="text-xs text-muted-foreground mt-1">{grant.funder}</p>
              </div>
              {grant.matchScore !== null && grant.matchScore !== undefined && (
                <div className="flex flex-col items-center shrink-0">
                  <span className={`text-xl font-bold ${match.textColor}`}>
                    {grant.matchScore}
                  </span>
                  <span className="text-[10px] text-muted-foreground">match</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 mt-3 flex-wrap">
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <DollarSign className="w-3 h-3" />
                {formatAmountRange(grant.amountMin, grant.amountMax)}
              </div>
              {grant.deadline && (
                <div className={`flex items-center gap-1 text-xs font-medium ${urgency?.color || ""}`}>
                  <Calendar className="w-3 h-3" />
                  {urgency?.label}
                </div>
              )}
              {grant.funderType && (
                <Badge variant="outline" className="text-[10px]">
                  {grant.funderType}
                </Badge>
              )}
              {grant.source && grant.source !== "manual" && (
                <Badge variant="secondary" className="text-[10px]">
                  {grant.source === "grants.gov" ? "Grants.gov" : grant.source === "web" ? "Private/Corporate" : grant.source}
                </Badge>
              )}
            </div>

            {grant.focusAreas && grant.focusAreas.length > 0 && (
              <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                {grant.focusAreas.slice(0, 3).map((area) => (
                  <Badge key={area} variant="secondary" className="text-[10px]">
                    {area}
                  </Badge>
                ))}
                {grant.focusAreas.length > 3 && (
                  <span className="text-[10px] text-muted-foreground">
                    +{grant.focusAreas.length - 3}
                  </span>
                )}
              </div>
            )}

            {grant.matchRationale && (
              <p className="text-[11px] text-muted-foreground mt-2 line-clamp-2 italic">
                {grant.matchRationale}
              </p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function formatKeywordReason(matchedKeywords?: string[]): string | undefined {
  if (!matchedKeywords || matchedKeywords.length === 0) return undefined;
  const primary = matchedKeywords.filter(k => k.startsWith("[PRIMARY]")).map(k => k.replace("[PRIMARY] ", ""));
  const secondary = matchedKeywords.filter(k => k.startsWith("[SECONDARY]")).map(k => k.replace("[SECONDARY] ", ""));
  const tertiary = matchedKeywords.filter(k => k.startsWith("[TERTIARY]")).map(k => k.replace("[TERTIARY] ", ""));
  const other = matchedKeywords.filter(k => !k.startsWith("["));

  const parts: string[] = [];
  if (primary.length > 0) parts.push(`Primary: ${primary.slice(0, 3).join(", ")}${primary.length > 3 ? ` +${primary.length - 3}` : ""}`);
  if (secondary.length > 0) parts.push(`Secondary: ${secondary.slice(0, 3).join(", ")}${secondary.length > 3 ? ` +${secondary.length - 3}` : ""}`);
  if (tertiary.length > 0) parts.push(`Tertiary: ${tertiary.slice(0, 2).join(", ")}${tertiary.length > 2 ? ` +${tertiary.length - 2}` : ""}`);
  if (other.length > 0) parts.push(`Matched: ${other.slice(0, 4).join(", ")}${other.length > 4 ? ` +${other.length - 4}` : ""}`);

  return parts.length > 0 ? parts.join(" | ") : `Matched: ${matchedKeywords.slice(0, 6).join(", ")}`;
}

function ScoreBar({ label, score, maxScore, icon: Icon, reason }: { label: string; score: number; maxScore: number; icon: any; reason?: string }) {
  const pct = maxScore > 0 ? (score / maxScore) * 100 : 0;
  return (
    <div className="space-y-1" data-testid={`score-bar-${label.toLowerCase().replace(/\s/g, "-")}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Icon className="w-3 h-3 text-muted-foreground" />
          <span className="text-xs font-medium">{label}</span>
        </div>
        <span className="text-xs text-muted-foreground">{score}/{maxScore}</span>
      </div>
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${pct >= 75 ? "bg-green-600 dark:bg-green-500" : pct >= 50 ? "bg-yellow-600 dark:bg-yellow-500" : pct >= 25 ? "bg-orange-600 dark:bg-orange-500" : "bg-red-500 dark:bg-red-400"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {reason && (
        <p className="text-[10px] text-muted-foreground leading-tight">{reason}</p>
      )}
    </div>
  );
}

function GrantDetailContent({ grant, onGenerate, generatingApps }: { grant: Grant; onGenerate: () => void; generatingApps: boolean }) {
  const { toast } = useToast();
  const match = getMatchCategory(grant.matchScore);
  const breakdown = grant.scoreBreakdown as any;

  const feedbackMutation = useMutation({
    mutationFn: async ({ isGoodMatch }: { isGoodMatch: boolean }) => {
      const res = await apiRequest("POST", `/api/grants/${grant.id}/feedback`, { isGoodMatch });
      return res.json();
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/grants", grant.id, "feedback"] });
      toast({
        title: variables.isGoodMatch ? "Marked as good match" : "Marked as poor match",
        description: "Thanks for the feedback! This helps improve future matching.",
      });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{grant.title}</DialogTitle>
        <DialogDescription>{grant.funder}</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {grant.matchScore != null && (
              <Badge variant="secondary">
                <span className={`inline-block w-2 h-2 rounded-full mr-1.5 ${match.color}`} />
                {grant.matchScore}% — {match.label}
              </Badge>
            )}
            {grant.funderType && <Badge variant="outline">{grant.funderType}</Badge>}
            {grant.source && grant.source !== "manual" && (
              <Badge variant="outline" className="text-xs">
                {grant.source === "grants.gov" ? "Grants.gov" : grant.source === "web" ? "Private/Corporate" : grant.source}
              </Badge>
            )}
            {grant.opportunityNumber && (
              <span className="text-xs text-muted-foreground">
                #{grant.opportunityNumber}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => feedbackMutation.mutate({ isGoodMatch: true })}
                  disabled={feedbackMutation.isPending}
                  data-testid="button-feedback-good"
                >
                  <ThumbsUp className="w-4 h-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Good match</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => feedbackMutation.mutate({ isGoodMatch: false })}
                  disabled={feedbackMutation.isPending}
                  data-testid="button-feedback-bad"
                >
                  <ThumbsDown className="w-4 h-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Poor match</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {breakdown && (
          <div className="border rounded-md p-3 space-y-3" data-testid="score-breakdown-section">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5 text-primary" />
                <p className="text-xs font-medium">Score Breakdown</p>
              </div>
              {breakdown.specificityLevel && (
                <Badge variant="outline" className="text-[10px]" data-testid="badge-specificity-level">
                  {breakdown.specificityLevel} org
                </Badge>
              )}
            </div>
            {breakdown.primaryGated && (
              <div className="bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-800 rounded-md p-2" data-testid="primary-gated-notice">
                <p className="text-[10px] text-orange-700 dark:text-orange-400 leading-tight">
                  Score capped — no primary keyword match found for this {breakdown.specificityLevel || "specialized"} organization
                </p>
              </div>
            )}
            <ScoreBar label="Mission Alignment" score={breakdown.mission ?? 0} maxScore={40} icon={Target} reason={breakdown.missionReason} />
            <ScoreBar label="Keyword Match" score={breakdown.keywords ?? 0} maxScore={20} icon={Tag} reason={formatKeywordReason(breakdown.matchedKeywords)} />
            <ScoreBar label="Geographic Fit" score={breakdown.geography ?? 0} maxScore={15} icon={MapPin} reason={breakdown.geoReason} />
            <ScoreBar label="Funding Fit" score={breakdown.fundingFit ?? 0} maxScore={15} icon={DollarSign} reason={breakdown.fundingReason} />
            <ScoreBar label="Success Probability" score={breakdown.successProbability ?? 0} maxScore={10} icon={TrendingUp} reason={breakdown.probabilityReason} />
          </div>
        )}

        {(grant.matchRationale || breakdown) && (
          <div className="border rounded-md p-3 space-y-1">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-primary" />
              <p className="text-xs font-medium">Why This Matched</p>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed" data-testid="text-match-rationale">
              {grant.matchRationale || (breakdown ? [
                breakdown.missionReason,
                breakdown.geoReason,
                breakdown.fundingReason,
              ].filter(Boolean).join(" ") || "Score breakdown available above." : "")}
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4">
          <div className="flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-muted-foreground" />
            <div>
              <p className="text-xs text-muted-foreground">Amount</p>
              <p className="text-sm font-medium">{formatAmountRange(grant.amountMin, grant.amountMax)}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-muted-foreground" />
            <div>
              <p className="text-xs text-muted-foreground">Deadline</p>
              <p className="text-sm font-medium">
                {grant.deadline ? new Date(grant.deadline).toLocaleDateString() : "Rolling"}
              </p>
            </div>
          </div>
        </div>

        {grant.description && (
          <div>
            <p className="text-xs text-muted-foreground mb-1">Description</p>
            <p className="text-sm leading-relaxed">{grant.description}</p>
          </div>
        )}

        {grant.eligibility && (
          <div>
            <p className="text-xs text-muted-foreground mb-1">Eligibility</p>
            <p className="text-sm leading-relaxed">{grant.eligibility}</p>
          </div>
        )}

        {grant.focusAreas && grant.focusAreas.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {grant.focusAreas.map((a) => (
              <Badge key={a} variant="outline" className="text-xs">{a}</Badge>
            ))}
          </div>
        )}
      </div>
      <DialogFooter className="gap-2">
        {(grant.applicationUrl || grant.url) && (
          <Button variant="outline" size="sm" onClick={() => window.open((grant as any).applicationUrl || grant.url!, "_blank")} data-testid="button-open-grant-url">
            <ExternalLink className="w-3 h-3 mr-1.5" />
            {grant.source === "grants.gov" ? "View on Grants.gov" : grant.source === "web" ? "View Grant Page" : "View Source"}
          </Button>
        )}
        <Button
          size="sm"
          onClick={onGenerate}
          disabled={generatingApps}
          data-testid="button-generate-single"
        >
          <FileText className="w-3 h-3 mr-1.5" />
          Generate Application
        </Button>
      </DialogFooter>
    </>
  );
}

interface DiscoveryResult {
  message: string;
  totalFound: number;
  searchQueries?: string[];
  sourcesUsed?: string[];
  scoreDistribution?: { perfect: number; strong: number; worth: number; longshot: number };
}

interface DiscoveryProgress {
  current: number;
  total: number;
  message: string;
  phase?: string;
}

export default function Grants() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [minScore, setMinScore] = useState([0]);
  const [selectedAreas, setSelectedAreas] = useState<string[]>([]);
  const [funderType, setFunderType] = useState<string>("all");
  const [sourceType, setSourceType] = useState<string>("all");
  const [deadlineFilter, setDeadlineFilter] = useState<string>("all");
  const [selectedGrants, setSelectedGrants] = useState<Set<number>>(new Set());
  const [detailGrant, setDetailGrant] = useState<Grant | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [generatingApps, setGeneratingApps] = useState(false);
  const [genProgress, setGenProgress] = useState({ current: 0, total: 0 });
  const [discoveryResult, setDiscoveryResult] = useState<DiscoveryResult | null>(null);
  const [showLowScores, setShowLowScores] = useState(false);
  const [showAddSource, setShowAddSource] = useState(false);
  const [addSourceUrl, setAddSourceUrl] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [discoveryProgress, setDiscoveryProgress] = useState<DiscoveryProgress>({ current: 0, total: 0, message: "" });
  const [liveGrants, setLiveGrants] = useState<Grant[]>([]);
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };
  }, []);

  const { data: grants, isLoading } = useQuery<Grant[]>({
    queryKey: ["/api/grants"],
  });

  const { data: grantSources } = useQuery<Array<{ id: number; name: string; url: string; category: string; enabled: boolean }>>({
    queryKey: ["/api/grant-sources"],
  });

  const { data: discoveryStatus } = useQuery<{ status: string; lastRun: string | null; grantsFound: number | null }>({
    queryKey: ["/api/discovery/status"],
    refetchInterval: discovering ? 5000 : 30000,
  });

  const startDiscovery = useCallback(() => {
    if (discovering) return;
    setDiscovering(true);
    setLiveGrants([]);
    setDiscoveryResult(null);
    setDiscoveryProgress({ current: 0, total: 0, message: "Connecting to AI Research Agent..." });

    const eventSource = new EventSource("/api/grants/discover-stream");
    eventSourceRef.current = eventSource;

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        switch (data.type) {
          case "status":
            setDiscoveryProgress(prev => ({ ...prev, message: data.message, phase: data.phase }));
            break;
          case "strategy":
            setDiscoveryProgress({ current: 0, total: data.queries, message: data.message });
            break;
          case "progress":
            setDiscoveryProgress({
              current: data.current || 0,
              total: data.total || 0,
              message: data.message,
              phase: data.phase,
            });
            break;
          case "grant_found":
            if (data.grant) {
              setLiveGrants(prev => [data.grant, ...prev]);
            }
            break;
          case "grant_updated":
            if (data.grant) {
              setLiveGrants(prev =>
                prev.map(g => g.id === data.grant.id ? data.grant : g)
              );
            }
            break;
          case "complete":
            setDiscovering(false);
            eventSourceRef.current = null;
            setDiscoveryResult({
              message: data.message,
              totalFound: data.totalFound,
              searchQueries: data.searchQueries,
              sourcesUsed: data.sourcesUsed,
              scoreDistribution: data.scoreDistribution,
            });
            queryClient.invalidateQueries({ queryKey: ["/api/grants"] });
            queryClient.invalidateQueries({ queryKey: ["/api/dashboard/stats"] });
            queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
            queryClient.invalidateQueries({ queryKey: ["/api/discovery/status"] });
            const dist = data.scoreDistribution;
            if (dist) {
              const topMatches = dist.perfect + dist.strong + dist.worth;
              toast({
                title: "Grant Discovery Complete",
                description: topMatches > 0
                  ? `Found ${data.totalFound} new grants: ${dist.perfect} excellent, ${dist.strong} strong, ${dist.worth} worth reviewing`
                  : `Found ${data.totalFound} grants. Consider updating your profile to improve match quality.`,
              });
            }
            eventSource.close();
            break;
          case "error":
            setDiscovering(false);
            eventSourceRef.current = null;
            toast({ title: "Discovery Error", description: data.message, variant: "destructive" });
            eventSource.close();
            break;
        }
      } catch {
      }
    };

    eventSource.onerror = () => {
      setDiscovering(false);
      eventSourceRef.current = null;
      eventSource.close();
    };
  }, [discovering, toast]);

  const rescoreMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/grants/rescore");
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/grants"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/stats"] });
      toast({
        title: "Scores Updated",
        description: `Re-scored ${data.updated} grants against your current profile`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Re-score Error", description: err.message, variant: "destructive" });
    },
  });

  const ingestSourceMutation = useMutation({
    mutationFn: async (url: string) => {
      const res = await apiRequest("POST", "/api/grant-sources/ingest", { url });
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/grants"] });
      queryClient.invalidateQueries({ queryKey: ["/api/grant-sources"] });
      setShowAddSource(false);
      setAddSourceUrl("");
      const grantsFound = data.grantsFound || 0;
      toast({
        title: "Source Added",
        description: grantsFound > 0
          ? `Added "${data.source?.name || "New Source"}" and found ${grantsFound} grant${grantsFound !== 1 ? "s" : ""}. Future discoveries will include this source.`
          : `Added "${data.source?.name || "New Source"}". Future discoveries will include this source.`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Error analyzing source", description: err.message, variant: "destructive" });
    },
  });

  const generateMutation = useMutation({
    mutationFn: async (grantIds: number[]) => {
      setGeneratingApps(true);
      setGenProgress({ current: 0, total: grantIds.length });
      for (let i = 0; i < grantIds.length; i++) {
        setGenProgress({ current: i + 1, total: grantIds.length });
        await apiRequest("POST", `/api/applications/generate`, { grantId: grantIds[i] });
      }
      setGeneratingApps(false);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/applications"] });
      setSelectedGrants(new Set());
      toast({ title: "Applications generated", description: "Check the Applications tab to review" });
    },
    onError: (err: Error) => {
      setGeneratingApps(false);
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const hiddenLowScoreCount = useMemo(() => {
    if (!grants) return 0;
    return grants.filter(g => g.matchScore !== null && g.matchScore !== undefined && g.matchScore < 25).length;
  }, [grants]);

  const filtered = useMemo(() => {
    if (!grants) return [];
    return grants.filter((g) => {
      if (search && !g.title.toLowerCase().includes(search.toLowerCase()) && !g.funder.toLowerCase().includes(search.toLowerCase())) return false;
      if (g.matchScore !== null && g.matchScore !== undefined && g.matchScore < minScore[0]) return false;
      if (!showLowScores && g.matchScore !== null && g.matchScore !== undefined && g.matchScore < 25) return false;
      if (selectedAreas.length > 0 && (!g.focusAreas || !g.focusAreas.some((a) => selectedAreas.includes(a)))) return false;
      if (funderType !== "all" && g.funderType !== funderType) return false;
      if (sourceType !== "all") {
        if (sourceType === "government" && g.source !== "grants.gov") return false;
        if (sourceType === "foundation" && g.funderType !== "Foundation") return false;
        if (sourceType === "corporate" && g.funderType !== "Private/Corporate") return false;
        if (sourceType === "community" && g.funderType !== "Community") return false;
      }
      if (deadlineFilter !== "all" && g.deadline) {
        const daysLeft = Math.ceil((new Date(g.deadline).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
        if (deadlineFilter === "7" && daysLeft > 7) return false;
        if (deadlineFilter === "30" && daysLeft > 30) return false;
        if (deadlineFilter === "90" && daysLeft > 90) return false;
      }
      return true;
    });
  }, [grants, search, minScore, selectedAreas, funderType, sourceType, deadlineFilter, showLowScores]);

  return (
    <div className="p-6 space-y-4 max-w-7xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-grants-title">Grants</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {filtered.length} grant{filtered.length !== 1 ? "s" : ""} shown
            {!showLowScores && hiddenLowScoreCount > 0 && (
              <span className="text-muted-foreground"> ({hiddenLowScoreCount} low-relevance hidden)</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {selectedGrants.size > 0 && (
            <Button
              onClick={() => generateMutation.mutate(Array.from(selectedGrants))}
              disabled={generatingApps}
              data-testid="button-generate-apps"
            >
              {generatingApps ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <FileText className="w-4 h-4 mr-2" />
              )}
              Generate {selectedGrants.size} Application{selectedGrants.size > 1 ? "s" : ""}
            </Button>
          )}
          {grants && grants.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => rescoreMutation.mutate()}
              disabled={rescoreMutation.isPending}
              data-testid="button-rescore"
            >
              {rescoreMutation.isPending ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              )}
              Re-score
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => setShowAddSource(true)}
            data-testid="button-add-source"
          >
            <Plus className="w-4 h-4 mr-2" />
            Add Source
          </Button>
          <Button
            onClick={startDiscovery}
            disabled={discovering}
            data-testid="button-discover-grants"
          >
            {discovering ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Bot className="w-4 h-4 mr-2" />
            )}
            {discovering ? "AI Agent Researching..." : "AI Grant Discovery"}
          </Button>
        </div>
      </div>

      {grantSources && grantSources.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap" data-testid="text-source-counts">
          <Globe className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <span className="text-xs text-muted-foreground">
            {grantSources.length} grant sources:
          </span>
          {(() => {
            const counts: Record<string, number> = {};
            for (const s of grantSources) {
              counts[s.category] = (counts[s.category] || 0) + 1;
            }
            return Object.entries(counts).map(([cat, count]) => (
              <Badge key={cat} variant="secondary" className="text-xs">
                {cat}: {count}
              </Badge>
            ));
          })()}
        </div>
      )}

      {discovering && (
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-3">
              <Loader2 className="w-5 h-5 animate-spin text-primary" />
              <div className="flex-1">
                <p className="text-sm font-medium" data-testid="text-discovery-status">
                  {discoveryProgress.message || "AI Research Agent is searching the web..."}
                </p>
                {discoveryProgress.total > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>Search {discoveryProgress.current} of {discoveryProgress.total}</span>
                      <span>{Math.round((discoveryProgress.current / discoveryProgress.total) * 100)}%</span>
                    </div>
                    <Progress value={(discoveryProgress.current / discoveryProgress.total) * 100} />
                  </div>
                )}
              </div>
            </div>
            {liveGrants.length > 0 && (
              <div className="border-t pt-3 space-y-2">
                <p className="text-xs font-medium text-muted-foreground" data-testid="text-live-grants-count">
                  {liveGrants.length} grant{liveGrants.length !== 1 ? "s" : ""} found so far
                </p>
                <div className="max-h-48 overflow-y-auto space-y-2">
                  {liveGrants.slice(0, 10).map((g: any) => {
                    const match = getMatchCategory(g.matchScore);
                    return (
                      <div key={g.id} className="flex items-center justify-between gap-2 p-2 rounded-md bg-muted/50" data-testid={`live-grant-${g.id}`}>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium truncate">{g.title}</p>
                          <p className="text-[10px] text-muted-foreground truncate">{g.funder}</p>
                        </div>
                        {g.matchScore != null && (
                          <span className={`text-sm font-bold shrink-0 ${match.textColor}`}>
                            {g.matchScore}
                          </span>
                        )}
                      </div>
                    );
                  })}
                  {liveGrants.length > 10 && (
                    <p className="text-[10px] text-muted-foreground text-center">
                      +{liveGrants.length - 10} more...
                    </p>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {discoveryResult && !discovering && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-primary" />
                  <p className="text-sm font-medium" data-testid="text-discovery-results-title">Discovery Results</p>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setDiscoveryResult(null)}
                    data-testid="button-dismiss-results"
                  >
                    <X className="w-3 h-3" />
                  </Button>
                </div>
                {discoveryResult.scoreDistribution && (
                <div className="flex items-center gap-3 flex-wrap" data-testid="text-score-distribution">
                  {discoveryResult.scoreDistribution.perfect > 0 && (
                    <Badge variant="secondary" className="text-xs" data-testid="badge-perfect-matches">
                      {discoveryResult.scoreDistribution.perfect} excellent match{discoveryResult.scoreDistribution.perfect !== 1 ? "es" : ""}
                    </Badge>
                  )}
                  {discoveryResult.scoreDistribution.strong > 0 && (
                    <Badge variant="secondary" className="text-xs" data-testid="badge-strong-matches">
                      {discoveryResult.scoreDistribution.strong} strong match{discoveryResult.scoreDistribution.strong !== 1 ? "es" : ""}
                    </Badge>
                  )}
                  {discoveryResult.scoreDistribution.worth > 0 && (
                    <Badge variant="outline" className="text-xs" data-testid="badge-worth-matches">
                      {discoveryResult.scoreDistribution.worth} worth reviewing
                    </Badge>
                  )}
                  {discoveryResult.scoreDistribution.longshot > 0 && (
                    <span className="text-xs text-muted-foreground" data-testid="text-longshot-matches">
                      {discoveryResult.scoreDistribution.longshot} low match
                    </span>
                  )}
                </div>
                )}
                {discoveryResult.sourcesUsed && discoveryResult.sourcesUsed.length > 0 && (
                  <div className="mt-1">
                    <p className="text-[11px] text-muted-foreground" data-testid="text-sources-used">
                      Sources: {discoveryResult.sourcesUsed.slice(0, 8).join(", ")}{discoveryResult.sourcesUsed.length > 8 ? ` +${discoveryResult.sourcesUsed.length - 8} more` : ""}
                    </p>
                  </div>
                )}
                {discoveryResult.searchQueries && discoveryResult.searchQueries.length > 0 && (
                  <div className="mt-1">
                    <p className="text-[11px] text-muted-foreground" data-testid="text-search-queries">
                      Queries: {discoveryResult.searchQueries.slice(0, 5).join(" | ")}{discoveryResult.searchQueries.length > 5 ? ` +${discoveryResult.searchQueries.length - 5} more` : ""}
                    </p>
                  </div>
                )}
                {discoveryResult.scoreDistribution && discoveryResult.scoreDistribution.perfect + discoveryResult.scoreDistribution.strong + discoveryResult.scoreDistribution.worth === 0 && discoveryResult.totalFound > 0 && (
                  <p className="text-xs text-muted-foreground mt-1" data-testid="text-no-strong-matches">
                    No strong matches found. Try updating your profile with more specific focus areas, or adding programs and service area information to improve matching.
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {generatingApps && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <Loader2 className="w-4 h-4 animate-spin text-primary" />
              <div className="flex-1">
                <p className="text-sm font-medium">
                  Generating application {genProgress.current} of {genProgress.total}...
                </p>
                <Progress value={(genProgress.current / genProgress.total) * 100} className="mt-2" />
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex items-center gap-2">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search grants by title or funder..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
            data-testid="input-search-grants"
          />
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowFilters(!showFilters)}
          data-testid="button-toggle-filters"
        >
          <Filter className="w-3 h-3 mr-1.5" />
          Filters
          {(selectedAreas.length > 0 || funderType !== "all" || sourceType !== "all" || deadlineFilter !== "all" || minScore[0] > 0) && (
            <Badge variant="secondary" className="ml-1.5 text-[10px]">
              Active
            </Badge>
          )}
        </Button>
        {hiddenLowScoreCount > 0 && (
          <Button
            variant={showLowScores ? "secondary" : "outline"}
            size="sm"
            onClick={() => setShowLowScores(!showLowScores)}
            className="toggle-elevate"
            data-testid="button-toggle-low-scores"
          >
            {showLowScores ? <EyeOff className="w-3 h-3 mr-1.5" /> : <Eye className="w-3 h-3 mr-1.5" />}
            {showLowScores ? "Hide" : "Show"} Low Matches ({hiddenLowScoreCount})
          </Button>
        )}
      </div>

      {showFilters && (
        <Card>
          <CardContent className="p-4">
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-2 block">
                  Minimum Match Score: {minScore[0]}
                </label>
                <Slider
                  value={minScore}
                  onValueChange={setMinScore}
                  min={0}
                  max={100}
                  step={5}
                  data-testid="slider-min-score"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-2 block">
                  Source Type
                </label>
                <Select value={sourceType} onValueChange={setSourceType}>
                  <SelectTrigger data-testid="select-source-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Sources</SelectItem>
                    <SelectItem value="government">Government</SelectItem>
                    <SelectItem value="foundation">Foundations</SelectItem>
                    <SelectItem value="corporate">Corporate</SelectItem>
                    <SelectItem value="community">Community</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-2 block">
                  Funder Type
                </label>
                <Select value={funderType} onValueChange={setFunderType}>
                  <SelectTrigger data-testid="select-funder-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Types</SelectItem>
                    {FUNDER_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-2 block">
                  Deadline
                </label>
                <Select value={deadlineFilter} onValueChange={setDeadlineFilter}>
                  <SelectTrigger data-testid="select-deadline">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Deadlines</SelectItem>
                    <SelectItem value="7">Next 7 Days</SelectItem>
                    <SelectItem value="30">Next 30 Days</SelectItem>
                    <SelectItem value="90">Next 90 Days</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-2 block">
                  Focus Areas
                </label>
                <ScrollArea className="h-32">
                  <div className="space-y-1.5">
                    {FOCUS_AREAS.map((area) => (
                      <label key={area} className="flex items-center gap-2 text-sm cursor-pointer">
                        <Checkbox
                          checked={selectedAreas.includes(area)}
                          onCheckedChange={(checked) => {
                            setSelectedAreas((prev) =>
                              checked ? [...prev, area] : prev.filter((a) => a !== area)
                            );
                          }}
                        />
                        {area}
                      </label>
                    ))}
                  </div>
                </ScrollArea>
              </div>
            </div>
            {(selectedAreas.length > 0 || funderType !== "all" || sourceType !== "all" || deadlineFilter !== "all" || minScore[0] > 0) && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-3"
                onClick={() => {
                  setMinScore([0]);
                  setSelectedAreas([]);
                  setFunderType("all");
                  setSourceType("all");
                  setDeadlineFilter("all");
                }}
                data-testid="button-clear-filters"
              >
                <X className="w-3 h-3 mr-1" />
                Clear All Filters
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-4 space-y-3">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
                <div className="flex gap-2">
                  <Skeleton className="h-5 w-20" />
                  <Skeleton className="h-5 w-16" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filtered.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((grant) => (
            <GrantCard
              key={grant.id}
              grant={grant}
              selected={selectedGrants.has(grant.id)}
              onSelect={(checked) => {
                setSelectedGrants((prev) => {
                  const next = new Set(prev);
                  if (checked) next.add(grant.id);
                  else next.delete(grant.id);
                  return next;
                });
              }}
              onView={() => setDetailGrant(grant)}
            />
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            {grants && grants.length === 0 ? (
              <>
                <Bot className="w-10 h-10 text-muted-foreground mb-3" />
                <p className="text-sm font-medium">No grants discovered yet</p>
                <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                  Click "AI Grant Discovery" to launch an AI research agent that searches the entire web for grants matching your nonprofit's profile
                </p>
                <div className="flex items-center gap-2 mt-4">
                  <Button
                    onClick={startDiscovery}
                    disabled={discovering}
                    data-testid="button-discover-empty"
                  >
                    {discovering ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <Bot className="w-4 h-4 mr-2" />
                    )}
                    AI Grant Discovery
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setShowAddSource(true)}
                    data-testid="button-add-source-empty"
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    Add a Source
                  </Button>
                </div>
              </>
            ) : (
              <>
                <Search className="w-10 h-10 text-muted-foreground mb-3" />
                <p className="text-sm font-medium">No grants match your filters</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Try adjusting your search criteria
                </p>
              </>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={!!detailGrant} onOpenChange={() => setDetailGrant(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          {detailGrant && (
            <GrantDetailContent
              grant={detailGrant}
              onGenerate={() => {
                generateMutation.mutate([detailGrant.id]);
                setDetailGrant(null);
              }}
              generatingApps={generatingApps}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showAddSource} onOpenChange={setShowAddSource}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Grant Source</DialogTitle>
            <DialogDescription>
              Paste the URL of a grant, foundation, or funder you found. The system will analyze the page, extract grant information, and include this source in future discoveries.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Link className="w-4 h-4 text-muted-foreground shrink-0" />
              <Input
                placeholder="https://example.org/grants..."
                value={addSourceUrl}
                onChange={(e) => setAddSourceUrl(e.target.value)}
                data-testid="input-add-source-url"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Works with foundation websites, corporate giving pages, government grant listings, and specific grant program pages.
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { setShowAddSource(false); setAddSourceUrl(""); }}
              data-testid="button-cancel-add-source"
            >
              Cancel
            </Button>
            <Button
              onClick={() => ingestSourceMutation.mutate(addSourceUrl)}
              disabled={!addSourceUrl.trim() || ingestSourceMutation.isPending}
              data-testid="button-submit-add-source"
            >
              {ingestSourceMutation.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4 mr-2" />
              )}
              {ingestSourceMutation.isPending ? "Analyzing..." : "Analyze & Add"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
