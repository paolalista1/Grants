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
import {
  Search,
  Filter,
  ExternalLink,
  FileText,
  DollarSign,
  Calendar,
  Building2,
  X,
  CheckSquare,
  Loader2,
} from "lucide-react";
import { useState, useMemo } from "react";
import {
  FOCUS_AREAS,
  FUNDER_TYPES,
  getMatchCategory,
  getDeadlineUrgency,
  formatAmountRange,
  formatCurrency,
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
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Grants() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [minScore, setMinScore] = useState([50]);
  const [selectedAreas, setSelectedAreas] = useState<string[]>([]);
  const [funderType, setFunderType] = useState<string>("all");
  const [deadlineFilter, setDeadlineFilter] = useState<string>("all");
  const [selectedGrants, setSelectedGrants] = useState<Set<number>>(new Set());
  const [detailGrant, setDetailGrant] = useState<Grant | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [generatingApps, setGeneratingApps] = useState(false);
  const [genProgress, setGenProgress] = useState({ current: 0, total: 0 });

  const { data: grants, isLoading } = useQuery<Grant[]>({
    queryKey: ["/api/grants"],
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

  const filtered = useMemo(() => {
    if (!grants) return [];
    return grants.filter((g) => {
      if (search && !g.title.toLowerCase().includes(search.toLowerCase()) && !g.funder.toLowerCase().includes(search.toLowerCase())) return false;
      if (g.matchScore !== null && g.matchScore !== undefined && g.matchScore < minScore[0]) return false;
      if (selectedAreas.length > 0 && (!g.focusAreas || !g.focusAreas.some((a) => selectedAreas.includes(a)))) return false;
      if (funderType !== "all" && g.funderType !== funderType) return false;
      if (deadlineFilter !== "all" && g.deadline) {
        const daysLeft = Math.ceil((new Date(g.deadline).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
        if (deadlineFilter === "7" && daysLeft > 7) return false;
        if (deadlineFilter === "30" && daysLeft > 30) return false;
        if (deadlineFilter === "90" && daysLeft > 90) return false;
      }
      return true;
    });
  }, [grants, search, minScore, selectedAreas, funderType, deadlineFilter]);

  return (
    <div className="p-6 space-y-4 max-w-7xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-grants-title">Grants</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {filtered.length} grant{filtered.length !== 1 ? "s" : ""} found
          </p>
        </div>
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
      </div>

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
          {(selectedAreas.length > 0 || funderType !== "all" || deadlineFilter !== "all" || minScore[0] > 50) && (
            <Badge variant="secondary" className="ml-1.5 text-[10px]">
              Active
            </Badge>
          )}
        </Button>
      </div>

      {showFilters && (
        <Card>
          <CardContent className="p-4">
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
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
            {(selectedAreas.length > 0 || funderType !== "all" || deadlineFilter !== "all" || minScore[0] > 50) && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-3"
                onClick={() => {
                  setMinScore([50]);
                  setSelectedAreas([]);
                  setFunderType("all");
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
            <Search className="w-10 h-10 text-muted-foreground mb-3" />
            <p className="text-sm font-medium">No grants match your filters</p>
            <p className="text-xs text-muted-foreground mt-1">
              Try adjusting your search criteria
            </p>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!detailGrant} onOpenChange={() => setDetailGrant(null)}>
        <DialogContent className="max-w-lg">
          {detailGrant && (
            <>
              <DialogHeader>
                <DialogTitle>{detailGrant.title}</DialogTitle>
                <DialogDescription>{detailGrant.funder}</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="flex items-center gap-2 flex-wrap">
                  {detailGrant.matchScore != null && (
                    <Badge variant="secondary">
                      <span className={`inline-block w-2 h-2 rounded-full mr-1.5 ${getMatchCategory(detailGrant.matchScore).color}`} />
                      {detailGrant.matchScore}% — {getMatchCategory(detailGrant.matchScore).label}
                    </Badge>
                  )}
                  {detailGrant.funderType && <Badge variant="outline">{detailGrant.funderType}</Badge>}
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="flex items-center gap-2">
                    <DollarSign className="w-4 h-4 text-muted-foreground" />
                    <div>
                      <p className="text-xs text-muted-foreground">Amount</p>
                      <p className="text-sm font-medium">{formatAmountRange(detailGrant.amountMin, detailGrant.amountMax)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-muted-foreground" />
                    <div>
                      <p className="text-xs text-muted-foreground">Deadline</p>
                      <p className="text-sm font-medium">
                        {detailGrant.deadline ? new Date(detailGrant.deadline).toLocaleDateString() : "Rolling"}
                      </p>
                    </div>
                  </div>
                </div>

                {detailGrant.description && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">Description</p>
                    <p className="text-sm leading-relaxed">{detailGrant.description}</p>
                  </div>
                )}

                {detailGrant.eligibility && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">Eligibility</p>
                    <p className="text-sm leading-relaxed">{detailGrant.eligibility}</p>
                  </div>
                )}

                {detailGrant.focusAreas && detailGrant.focusAreas.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {detailGrant.focusAreas.map((a) => (
                      <Badge key={a} variant="outline" className="text-xs">{a}</Badge>
                    ))}
                  </div>
                )}
              </div>
              <DialogFooter className="gap-2">
                {detailGrant.url && (
                  <Button variant="outline" size="sm" onClick={() => window.open(detailGrant.url!, "_blank")} data-testid="button-open-grant-url">
                    <ExternalLink className="w-3 h-3 mr-1.5" />
                    View Source
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => {
                    generateMutation.mutate([detailGrant.id]);
                    setDetailGrant(null);
                  }}
                  disabled={generatingApps}
                  data-testid="button-generate-single"
                >
                  <FileText className="w-3 h-3 mr-1.5" />
                  Generate Application
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
