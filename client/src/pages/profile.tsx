import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import {
  Building2,
  Save,
  CheckCircle2,
  Target,
  MapPin,
  DollarSign,
  Plus,
  X,
  AlertTriangle,
  Sparkles,
  Upload,
  Globe,
  Instagram,
  Users,
  BarChart3,
  Search,
  Lightbulb,
  Loader2,
} from "lucide-react";
import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { FOCUS_AREAS } from "@/lib/constants";
import type { Nonprofit } from "@shared/schema";

const US_STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado",
  "Connecticut", "Delaware", "Florida", "Georgia", "Hawaii", "Idaho",
  "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana",
  "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota",
  "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada",
  "New Hampshire", "New Jersey", "New Mexico", "New York",
  "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon",
  "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota",
  "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington",
  "West Virginia", "Wisconsin", "Wyoming", "National",
];

function ConfidenceIndicator({ level }: { level?: string }) {
  if (!level) return null;
  if (level === "high") {
    return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
  }
  if (level === "medium") {
    return <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  }
  return <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />;
}

function FieldLabel({ label, confidence, missing }: { label: string; confidence?: string; missing?: boolean }) {
  return (
    <div className="flex items-center gap-1.5 mb-1.5">
      <label className="text-sm font-medium">{label}</label>
      {missing && (
        <Badge variant="destructive" className="text-[10px] py-0 px-1.5">
          Needs Input
        </Badge>
      )}
      {!missing && confidence && <ConfidenceIndicator level={confidence} />}
    </div>
  );
}

export default function Profile() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const { data: nonprofit, isLoading } = useQuery<Nonprofit>({
    queryKey: ["/api/nonprofit"],
    retry: false,
  });

  const confidence = (nonprofit?.fieldConfidence || {}) as Record<string, string>;

  const [form, setForm] = useState({
    name: "",
    ein: "",
    mission: "",
    founded: "",
    annualBudget: 0,
    serviceArea: [] as string[],
    grantMatchingTerms: [] as string[],
    preferredGrantMin: 5000,
    preferredGrantMax: 100000,
    excludeKeywords: [] as string[],
  });
  const [newTerm, setNewTerm] = useState("");
  const [newExclude, setNewExclude] = useState("");
  const [newServiceArea, setNewServiceArea] = useState("");
  const [showAllStates, setShowAllStates] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [instagramUrl, setInstagramUrl] = useState("");
  const [rescraping, setRescraping] = useState(false);
  const [suggestedKeywords, setSuggestedKeywords] = useState<Array<{term: string; reason: string; relevance: string}>>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  useEffect(() => {
    if (nonprofit) {
      setForm({
        name: nonprofit.name || "",
        ein: nonprofit.ein || "",
        mission: nonprofit.mission || "",
        founded: nonprofit.founded || "",
        annualBudget: nonprofit.annualBudget || 0,
        serviceArea: nonprofit.serviceArea || [],
        grantMatchingTerms: nonprofit.grantMatchingTerms || [],
        preferredGrantMin: nonprofit.preferredGrantMin || 5000,
        preferredGrantMax: nonprofit.preferredGrantMax || 100000,
        excludeKeywords: nonprofit.excludeKeywords || [],
      });
      setWebsiteUrl(nonprofit.websiteUrl || "");
      setInstagramUrl(nonprofit.instagramUrl || "");
    }
  }, [nonprofit]);

  const saveMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      const payload = { ...data, websiteUrl: websiteUrl.trim() || undefined, instagramUrl: instagramUrl.trim() || undefined };
      if (nonprofit) {
        await apiRequest("PATCH", `/api/nonprofit/${nonprofit.id}`, payload);
      } else {
        await apiRequest("POST", "/api/nonprofit", payload);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/nonprofit"] });
      toast({ title: "Profile saved", description: "Your nonprofit profile has been updated" });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const [scrapeIgOnly, setScrapeIgOnly] = useState(false);
  const [scrapeWebOnly, setScrapeWebOnly] = useState(false);

  const scrapeWebsiteOnly = async () => {
    if (!websiteUrl.trim()) {
      toast({ title: "No Website", description: "Enter a website URL to scrape.", variant: "destructive" });
      return;
    }
    setScrapeWebOnly(true);
    try {
      const res = await fetch("/api/scrape/website", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: websiteUrl.trim() }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || "Website scrape failed");
      }
      queryClient.invalidateQueries({ queryKey: ["/api/nonprofit"] });
      toast({ title: "Website updated", description: "Latest website content has been scraped and saved." });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setScrapeWebOnly(false);
    }
  };

  const scrapeInstagramOnly = async () => {
    if (!instagramUrl.trim()) {
      toast({ title: "No Instagram", description: "Enter an Instagram URL or handle to scrape.", variant: "destructive" });
      return;
    }
    setScrapeIgOnly(true);
    try {
      const res = await fetch("/api/scrape/instagram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: instagramUrl.trim() }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || "Instagram scrape failed");
      }
      queryClient.invalidateQueries({ queryKey: ["/api/nonprofit"] });
      toast({ title: "Instagram updated", description: "Latest Instagram posts and profile data have been refreshed." });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setScrapeIgOnly(false);
    }
  };

  const rescrapeAndExtract = async () => {
    if (!websiteUrl.trim() && !instagramUrl.trim()) {
      toast({ title: "No sources", description: "Enter a website URL or Instagram link to scrape.", variant: "destructive" });
      return;
    }
    setRescraping(true);
    try {
      let websiteText = "";
      let igText = "";

      if (websiteUrl.trim()) {
        const res = await fetch("/api/scrape/website", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: websiteUrl.trim() }),
        });
        if (res.ok) {
          const data = await res.json();
          websiteText = data.text || "";
        }
      }

      if (instagramUrl.trim()) {
        const res = await fetch("/api/scrape/instagram", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: instagramUrl.trim() }),
        });
        if (res.ok) {
          const data = await res.json();
          igText = data.text || "";
        }
      }

      const res = await fetch("/api/documents/extract-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          websiteText,
          instagramText: igText,
          websiteUrl: websiteUrl.trim() || undefined,
          instagramUrl: instagramUrl.trim() || undefined,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || "Re-extraction failed");
      }

      queryClient.invalidateQueries({ queryKey: ["/api/nonprofit"] });
      toast({ title: "Profile updated", description: "AI re-extracted your profile from all available sources (documents + website + Instagram)." });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setRescraping(false);
    }
  };

  const hasConfidence = Object.keys(confidence).length > 0;
  const missingFields = hasConfidence
    ? Object.entries({
        name: form.name,
        ein: form.ein,
        mission: form.mission,
        founded: form.founded,
      }).filter(([_, v]) => !v).map(([k]) => k)
    : [];

  if (isLoading) {
    return (
      <div className="p-6 space-y-6 max-w-4xl mx-auto">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const programs = (nonprofit?.programs || []) as Array<{ name: string; description: string }>;
  const personnel = (nonprofit?.personnel || []) as Array<{ name: string; title: string }>;
  const outcomes = (nonprofit?.outcomes || []) as Array<{ metric: string; value: string }>;
  const narrativeBlocks = (nonprofit?.narrativeBlocks || {}) as Record<string, string>;

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-profile-title">
            {hasConfidence ? "Review Your Profile" : "Nonprofit Profile"}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            {hasConfidence
              ? "AI extracted this information from your uploads and links. Review, tweak anything that's off, and confirm."
              : nonprofit?.profileComplete
                ? "Your profile is set up and ready for matching"
                : "Complete your profile to start discovering matching grants"}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {nonprofit?.profileComplete && (
            <Badge variant="secondary">
              <CheckCircle2 className="w-3 h-3 mr-1" />
              Profile Complete
            </Badge>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLocation("/onboarding")}
            data-testid="button-re-upload"
          >
            <Upload className="w-3 h-3 mr-1.5" />
            Re-upload Sources
          </Button>
        </div>
      </div>

      {hasConfidence && (
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="flex items-start gap-3 p-4">
            <Sparkles className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-medium">AI-Built Profile</p>
              <p className="text-xs text-muted-foreground">
                Fields marked with <CheckCircle2 className="w-3 h-3 text-emerald-500 inline mx-0.5" /> are high confidence.
                Fields with <AlertTriangle className="w-3 h-3 text-amber-500 inline mx-0.5" /> may need review.
                {missingFields.length > 0 && (
                  <> Fields marked <Badge variant="destructive" className="text-[10px] py-0 px-1.5 mx-0.5">Needs Input</Badge> couldn't be found — please fill them in.</>
                )}
              </p>
              <div className="flex items-center gap-3 mt-2 flex-wrap">
                {nonprofit?.websiteUrl && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Globe className="w-3 h-3" /> {nonprofit.websiteUrl}
                  </span>
                )}
                {nonprofit?.instagramUrl && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Instagram className="w-3 h-3" /> {nonprofit.instagramUrl}
                  </span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 1: Organization Details */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Building2 className="w-4 h-4" />
            Organization Details
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FieldLabel label="Organization Name" confidence={confidence.name} missing={!form.name} />
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Your nonprofit name"
                data-testid="input-org-name"
              />
            </div>
            <div>
              <FieldLabel label="EIN" confidence={confidence.ein} missing={!form.ein} />
              <Input
                value={form.ein}
                onChange={(e) => setForm({ ...form, ein: e.target.value })}
                placeholder="XX-XXXXXXX"
                data-testid="input-ein"
              />
            </div>
            <div>
              <FieldLabel label="Year Founded" confidence={confidence.founded} />
              <Input
                value={form.founded}
                onChange={(e) => setForm({ ...form, founded: e.target.value })}
                placeholder="2010"
                data-testid="input-founded"
              />
            </div>
            <div>
              <FieldLabel label="Annual Budget" confidence={confidence.annualBudget} />
              <Input
                type="number"
                value={form.annualBudget || ""}
                onChange={(e) => setForm({ ...form, annualBudget: parseInt(e.target.value) || 0 })}
                placeholder="500000"
                data-testid="input-budget"
              />
            </div>
          </div>
          <div>
            <FieldLabel label="Mission Statement" confidence={confidence.mission} missing={!form.mission} />
            <Textarea
              value={form.mission}
              onChange={(e) => setForm({ ...form, mission: e.target.value })}
              placeholder="Describe your organization's mission..."
              className="min-h-[100px]"
              data-testid="input-mission"
            />
          </div>
        </CardContent>
      </Card>

      {/* 2: Grant-Matching Terms */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Search className="w-4 h-4" />
            Grant-Matching Terms
            <ConfidenceIndicator level={confidence.grantMatchingTerms} />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Focus areas, keywords, program names, legislation, and other terms used to match your organization with relevant grants. Add or remove as needed.
          </p>
          {form.grantMatchingTerms.filter((t) => !FOCUS_AREAS.includes(t as any)).length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground font-medium">Extracted from your documents</p>
              <div className="flex flex-wrap gap-1.5">
                {form.grantMatchingTerms
                  .filter((t) => !FOCUS_AREAS.includes(t as any))
                  .map((term, i) => (
                    <Badge key={i} variant="secondary" className="gap-1" data-testid={`badge-matching-term-${i}`}>
                      {term}
                      <button
                        onClick={() =>
                          setForm({
                            ...form,
                            grantMatchingTerms: form.grantMatchingTerms.filter((t) => t !== term),
                          })
                        }
                        className="ml-1"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </Badge>
                  ))}
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input
              value={newTerm}
              onChange={(e) => setNewTerm(e.target.value)}
              placeholder="Add term (e.g. boating safety, Lucy's Law, STEM education)..."
              onKeyDown={(e) => {
                if (e.key === "Enter" && newTerm.trim()) {
                  setForm({ ...form, grantMatchingTerms: [...form.grantMatchingTerms, newTerm.trim()] });
                  setNewTerm("");
                }
              }}
              data-testid="input-matching-term"
            />
            <Button
              size="icon"
              variant="outline"
              onClick={() => {
                if (newTerm.trim()) {
                  setForm({ ...form, grantMatchingTerms: [...form.grantMatchingTerms, newTerm.trim()] });
                  setNewTerm("");
                }
              }}
              data-testid="button-add-term"
            >
              <Plus className="w-4 h-4" />
            </Button>
          </div>
          <div>
            <p className="text-xs text-muted-foreground font-medium mb-2">Common categories</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {FOCUS_AREAS.map((area) => (
                <label key={area} className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox
                    checked={form.grantMatchingTerms.includes(area)}
                    onCheckedChange={(checked) => {
                      setForm({
                        ...form,
                        grantMatchingTerms: checked
                          ? [...form.grantMatchingTerms, area]
                          : form.grantMatchingTerms.filter((t) => t !== area),
                      });
                    }}
                  />
                  {area}
                </label>
              ))}
            </div>
          </div>

          <div className="border-t pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Lightbulb className="w-4 h-4 text-amber-500" />
                <p className="text-sm font-medium">Suggested Additions</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={loadingSuggestions || !nonprofit}
                onClick={async () => {
                  setLoadingSuggestions(true);
                  try {
                    const res = await fetch("/api/nonprofit/suggest-keywords", { method: "POST" });
                    if (!res.ok) throw new Error("Failed to get suggestions");
                    const data = await res.json();
                    setSuggestedKeywords(data.suggestions || []);
                  } catch (err: any) {
                    toast({ title: "Error", description: err.message, variant: "destructive" });
                  } finally {
                    setLoadingSuggestions(false);
                  }
                }}
                data-testid="button-suggest-keywords"
              >
                {loadingSuggestions ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                )}
                {loadingSuggestions ? "Analyzing..." : "Get AI Suggestions"}
              </Button>
            </div>
            {suggestedKeywords.length === 0 && !loadingSuggestions && (
              <p className="text-xs text-muted-foreground">
                AI will analyze your profile and suggest related keywords you might be missing — like adjacent industries, broader funding categories, and grant-specific language.
              </p>
            )}
            {suggestedKeywords.length > 0 && (
              <div className="space-y-2">
                {(["high", "medium", "low"] as const).map((level) => {
                  const items = suggestedKeywords.filter((s) => s.relevance === level && !form.grantMatchingTerms.includes(s.term));
                  if (items.length === 0) return null;
                  return (
                    <div key={level} className="space-y-1.5">
                      <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                        {level === "high" ? "Highly Relevant" : level === "medium" ? "Related Areas" : "Worth Exploring"}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {items.map((s) => (
                          <Badge
                            key={s.term}
                            variant="outline"
                            className="gap-1 cursor-pointer hover-elevate"
                            title={s.reason}
                            onClick={() => {
                              setForm({ ...form, grantMatchingTerms: [...form.grantMatchingTerms, s.term] });
                              setSuggestedKeywords(suggestedKeywords.filter((sk) => sk.term !== s.term));
                              toast({ title: "Added", description: `"${s.term}" added to your keywords` });
                            }}
                            data-testid={`badge-suggestion-${s.term.replace(/\s+/g, "-").toLowerCase()}`}
                          >
                            <Plus className="w-3 h-3" />
                            {s.term}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  );
                })}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const remaining = suggestedKeywords.filter((s) => !form.grantMatchingTerms.includes(s.term));
                    const highAndMedium = remaining.filter((s) => s.relevance === "high" || s.relevance === "medium");
                    const toAdd = highAndMedium.length > 0 ? highAndMedium : remaining;
                    setForm({ ...form, grantMatchingTerms: [...form.grantMatchingTerms, ...toAdd.map((s) => s.term)] });
                    setSuggestedKeywords([]);
                    toast({ title: "Added All", description: `${toAdd.length} suggested keywords added` });
                  }}
                  data-testid="button-add-all-suggestions"
                >
                  <Plus className="w-3.5 h-3.5 mr-1.5" />
                  Add All Relevant
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Matching Profile Display */}
      {nonprofit?.matchingProfile && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4" />
                Matching Profile
              </div>
              <Badge variant="outline" data-testid="badge-specificity">
                {(nonprofit.matchingProfile as any).specificityLevel || "unknown"} org
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(nonprofit.matchingProfile as any).coreMission && (
              <p className="text-sm text-muted-foreground" data-testid="text-core-mission">
                {(nonprofit.matchingProfile as any).coreMission}
              </p>
            )}
            {(nonprofit.matchingProfile as any).primaryKeywords?.length > 0 && (
              <div>
                <p className="text-xs font-medium mb-1">Primary Keywords (must-match)</p>
                <div className="flex flex-wrap gap-1">
                  {(nonprofit.matchingProfile as any).primaryKeywords.map((kw: string) => (
                    <Badge key={kw} variant="default" className="text-[10px]" data-testid={`badge-primary-kw-${kw}`}>{kw}</Badge>
                  ))}
                </div>
              </div>
            )}
            {(nonprofit.matchingProfile as any).secondaryKeywords?.length > 0 && (
              <div>
                <p className="text-xs font-medium mb-1">Secondary Keywords</p>
                <div className="flex flex-wrap gap-1">
                  {(nonprofit.matchingProfile as any).secondaryKeywords.map((kw: string) => (
                    <Badge key={kw} variant="secondary" className="text-[10px]" data-testid={`badge-secondary-kw-${kw}`}>{kw}</Badge>
                  ))}
                </div>
              </div>
            )}
            {(nonprofit.matchingProfile as any).excludedKeywords?.length > 0 && (
              <div>
                <p className="text-xs font-medium mb-1">Excluded Keywords</p>
                <div className="flex flex-wrap gap-1">
                  {(nonprofit.matchingProfile as any).excludedKeywords.map((kw: string) => (
                    <Badge key={kw} variant="outline" className="text-[10px] text-destructive border-destructive/30" data-testid={`badge-excluded-kw-${kw}`}>{kw}</Badge>
                  ))}
                </div>
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  toast({ title: "Regenerating...", description: "Rebuilding your matching profile with AI" });
                  const res = await apiRequest("POST", "/api/nonprofit/regenerate-matching-profile");
                  const data = await res.json();
                  queryClient.invalidateQueries({ queryKey: ["/api/nonprofit"] });
                  toast({ title: "Profile Updated", description: `Specificity: ${data.specificityLevel}, ${data.primaryKeywords} primary keywords, ${data.excludedKeywords} exclusions` });
                } catch (err: any) {
                  toast({ title: "Error", description: err.message, variant: "destructive" });
                }
              }}
              data-testid="button-regenerate-matching-profile"
            >
              <Sparkles className="w-3.5 h-3.5 mr-1.5" />
              Regenerate Matching Profile
            </Button>
          </CardContent>
        </Card>
      )}

      {/* 3: Preferred Grant Size */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <DollarSign className="w-4 h-4" />
            Preferred Grant Size
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Minimum</label>
              <Input
                type="number"
                value={form.preferredGrantMin || ""}
                onChange={(e) =>
                  setForm({ ...form, preferredGrantMin: parseInt(e.target.value) || 0 })
                }
                data-testid="input-grant-min"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Maximum</label>
              <Input
                type="number"
                value={form.preferredGrantMax || ""}
                onChange={(e) =>
                  setForm({ ...form, preferredGrantMax: parseInt(e.target.value) || 0 })
                }
                data-testid="input-grant-max"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 4: Online Sources (Website + Instagram URLs + Scrape Button) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Globe className="w-4 h-4" />
            Online Sources
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="text-sm font-medium flex items-center gap-1.5 mb-1.5">
                <Globe className="w-3.5 h-3.5" />
                Website URL
              </label>
              <Input
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="www.yournonprofit.org"
                disabled={rescraping}
                data-testid="input-website-url"
              />
            </div>
            <div>
              <label className="text-sm font-medium flex items-center gap-1.5 mb-1.5">
                <Instagram className="w-3.5 h-3.5" />
                Instagram
              </label>
              <Input
                value={instagramUrl}
                onChange={(e) => setInstagramUrl(e.target.value)}
                placeholder="@yournonprofit or full URL"
                disabled={rescraping}
                data-testid="input-instagram-url"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Your website is the primary source for your mission statement and program descriptions. Instagram provides additional context. AI will scrape these sources and extract ONLY factual, verbatim information.
          </p>
          <Button
            variant="outline"
            onClick={rescrapeAndExtract}
            disabled={rescraping || (!websiteUrl.trim() && !instagramUrl.trim())}
            data-testid="button-rescrape"
          >
            {rescraping ? (
              <>
                <Sparkles className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                Scraping & re-extracting profile...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                Scrape Sources & Re-extract Profile
              </>
            )}
          </Button>
        </CardContent>
      </Card>

      {/* 5: Latest from Website */}
      {nonprofit?.websiteData && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Globe className="w-4 h-4" />
              Latest from Website
            </CardTitle>
            <div className="flex items-center gap-2 flex-wrap">
              {(nonprofit.websiteScrapedAt || (nonprofit.websiteData as any).scrapedAt) && (
                <span className="text-xs text-muted-foreground" data-testid="text-web-scraped-at">
                  Updated {new Date(nonprofit.websiteScrapedAt || (nonprofit.websiteData as any).scrapedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                </span>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={scrapeWebsiteOnly}
                disabled={scrapeWebOnly || !websiteUrl.trim()}
                data-testid="button-refresh-website"
              >
                {scrapeWebOnly ? (
                  <>
                    <Sparkles className="w-3 h-3 mr-1 animate-spin" />
                    Refreshing...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3 h-3 mr-1" />
                    Refresh
                  </>
                )}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {(() => {
              const webData = nonprofit.websiteData as any;
              return (
                <>
                  {webData.title && (
                    <div className="flex items-center gap-3 flex-wrap" data-testid="web-profile-info">
                      <span className="text-sm font-medium" data-testid="text-web-title">{webData.title}</span>
                      {nonprofit.websiteUrl && (
                        <a
                          href={nonprofit.websiteUrl.startsWith("http") ? nonprofit.websiteUrl : `https://${nonprofit.websiteUrl}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sm text-muted-foreground underline"
                          data-testid="link-web-url"
                        >
                          {nonprofit.websiteUrl}
                        </a>
                      )}
                    </div>
                  )}
                  {webData.metaDescription && (
                    <div data-testid="text-web-description">
                      <p className="text-sm text-muted-foreground mb-1">Description</p>
                      <p className="text-sm">{webData.metaDescription}</p>
                    </div>
                  )}
                  {webData.pages && webData.pages.length > 0 ? (
                    <div className="space-y-3" data-testid="web-scraped-pages">
                      <p className="text-sm font-medium">Pages Scraped ({webData.pages.length})</p>
                      {webData.pages.map((page: any, idx: number) => (
                        <div key={idx} className="border rounded-md p-3 space-y-1.5" data-testid={`web-page-${idx}`}>
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant="secondary" data-testid={`badge-web-path-${idx}`}>
                              {page.path}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground line-clamp-3" data-testid={`text-web-snippet-${idx}`}>
                            {page.snippet}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Website metadata was captured but no page content could be scraped. Try clicking Refresh to re-scrape.
                    </p>
                  )}
                </>
              );
            })()}
          </CardContent>
        </Card>
      )}

      {/* 6: Latest from Instagram */}
      {nonprofit?.instagramData && (nonprofit.instagramData as any).handle && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Instagram className="w-4 h-4" />
              Latest from Instagram
            </CardTitle>
            <div className="flex items-center gap-2 flex-wrap">
              {(nonprofit.instagramData as any).scrapedAt && (
                <span className="text-xs text-muted-foreground" data-testid="text-ig-scraped-at">
                  Updated {new Date((nonprofit.instagramData as any).scrapedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                </span>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={scrapeInstagramOnly}
                disabled={scrapeIgOnly || !instagramUrl.trim()}
                data-testid="button-refresh-instagram"
              >
                {scrapeIgOnly ? (
                  <>
                    <Sparkles className="w-3 h-3 mr-1 animate-spin" />
                    Refreshing...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3 h-3 mr-1" />
                    Refresh
                  </>
                )}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {(() => {
              const igData = nonprofit.instagramData as any;
              return (
                <>
                  <div className="flex items-center gap-4 flex-wrap" data-testid="ig-profile-stats">
                    {igData.profileName && (
                      <span className="text-sm font-medium" data-testid="text-ig-name">{igData.profileName}</span>
                    )}
                    <a
                      href={`https://www.instagram.com/${igData.handle}/`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-muted-foreground"
                      data-testid="link-ig-handle"
                    >
                      @{igData.handle}
                    </a>
                    {igData.followerCount !== null && igData.followerCount !== undefined && (
                      <Badge variant="secondary" data-testid="badge-ig-followers">
                        <Users className="w-3 h-3 mr-1" />
                        {igData.followerCount.toLocaleString()} followers
                      </Badge>
                    )}
                    {igData.postCount !== null && igData.postCount !== undefined && (
                      <Badge variant="secondary" data-testid="badge-ig-posts">
                        <BarChart3 className="w-3 h-3 mr-1" />
                        {igData.postCount.toLocaleString()} posts
                      </Badge>
                    )}
                  </div>
                  {igData.bio && (
                    <div data-testid="text-ig-bio">
                      <p className="text-sm text-muted-foreground mb-1">Bio</p>
                      <p className="text-sm">{igData.bio}</p>
                    </div>
                  )}
                  {igData.recentPosts && igData.recentPosts.length > 0 && (
                    <div className="space-y-3" data-testid="ig-recent-posts">
                      <p className="text-sm font-medium">Recent Posts ({igData.recentPosts.length})</p>
                      {igData.recentPosts.map((post: any, idx: number) => (
                        <div key={idx} className="border rounded-md p-3 space-y-1.5" data-testid={`ig-post-${idx}`}>
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-xs text-muted-foreground">
                              {post.timestamp ? new Date(post.timestamp).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "Unknown date"}
                            </span>
                            <div className="flex items-center gap-2">
                              {post.likes !== null && post.likes !== undefined && (
                                <span className="text-xs text-muted-foreground">{post.likes.toLocaleString()} likes</span>
                              )}
                              {post.comments !== null && post.comments !== undefined && (
                                <span className="text-xs text-muted-foreground">{post.comments.toLocaleString()} comments</span>
                              )}
                              {post.shortcode && (
                                <a
                                  href={`https://www.instagram.com/p/${post.shortcode}/`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs text-muted-foreground underline"
                                  data-testid={`link-ig-post-${idx}`}
                                >
                                  View
                                </a>
                              )}
                            </div>
                          </div>
                          <p className="text-sm whitespace-pre-wrap" data-testid={`text-ig-caption-${idx}`}>{post.caption}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  {(!igData.recentPosts || igData.recentPosts.length === 0) && (
                    <p className="text-sm text-muted-foreground">
                      Profile info was captured but individual posts could not be scraped. For full post access, connect the official Instagram API later.
                    </p>
                  )}
                </>
              );
            })()}
          </CardContent>
        </Card>
      )}

      {/* 6: Programs, Team Members, Impact Metrics */}
      {programs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <BarChart3 className="w-4 h-4" />
              Programs Identified
              <ConfidenceIndicator level={confidence.programs} />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {programs.map((p, i) => (
                <div key={i} className="space-y-0.5">
                  <p className="text-sm font-medium">{p.name}</p>
                  <p className="text-xs text-muted-foreground">{p.description}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {personnel.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Users className="w-4 h-4" />
              Team Members
              <ConfidenceIndicator level={confidence.personnel} />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {personnel.map((p, i) => (
                <div key={i} className="flex items-center justify-between gap-2">
                  <span className="text-sm">{p.name}</span>
                  <span className="text-xs text-muted-foreground">{p.title}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {outcomes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Target className="w-4 h-4" />
              Impact Metrics
              <ConfidenceIndicator level={confidence.outcomes} />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {outcomes.map((o, i) => (
                <div key={i} className="flex items-center justify-between gap-2">
                  <span className="text-sm">{o.metric}</span>
                  <Badge variant="secondary">{o.value}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 7: Extracted Narratives */}
      {narrativeBlocks && Object.keys(narrativeBlocks).some((k) => narrativeBlocks[k]) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Sparkles className="w-4 h-4" />
              Extracted Narratives
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {narrativeBlocks.advocacy_and_policy && (
              <div>
                <p className="text-sm font-medium mb-1">Advocacy & Policy</p>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap" data-testid="text-narrative-advocacy">{narrativeBlocks.advocacy_and_policy}</p>
              </div>
            )}
            {narrativeBlocks.partnerships && (
              <div>
                <p className="text-sm font-medium mb-1">Partnerships & Collaborations</p>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap" data-testid="text-narrative-partnerships">{narrativeBlocks.partnerships}</p>
              </div>
            )}
            {narrativeBlocks.impact_statement && (
              <div>
                <p className="text-sm font-medium mb-1">Impact Statement</p>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap" data-testid="text-narrative-impact">{narrativeBlocks.impact_statement}</p>
              </div>
            )}
            {narrativeBlocks.programs_overview && (
              <div>
                <p className="text-sm font-medium mb-1">Programs Overview</p>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap" data-testid="text-narrative-programs">{narrativeBlocks.programs_overview}</p>
              </div>
            )}
            {narrativeBlocks.organizational_history && (
              <div>
                <p className="text-sm font-medium mb-1">Organizational History</p>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap" data-testid="text-narrative-history">{narrativeBlocks.organizational_history}</p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 8: Service Area (compact) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <MapPin className="w-4 h-4" />
            Service Area
            <ConfidenceIndicator level={confidence.serviceArea} />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {form.serviceArea.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {form.serviceArea.map((state, i) => (
                <Badge key={i} variant="secondary" className="gap-1" data-testid={`badge-service-area-${i}`}>
                  {state}
                  <button
                    onClick={() =>
                      setForm({
                        ...form,
                        serviceArea: form.serviceArea.filter((s) => s !== state),
                      })
                    }
                    className="ml-1"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
          {form.serviceArea.length === 0 && (
            <p className="text-sm text-muted-foreground">No service areas selected yet.</p>
          )}
          <div className="flex items-center gap-2">
            <Input
              value={newServiceArea}
              onChange={(e) => setNewServiceArea(e.target.value)}
              placeholder="Type a state name..."
              list="us-states-list"
              onKeyDown={(e) => {
                if (e.key === "Enter" && newServiceArea.trim()) {
                  const match = US_STATES.find((s) => s.toLowerCase() === newServiceArea.trim().toLowerCase());
                  if (match && !form.serviceArea.includes(match)) {
                    setForm({ ...form, serviceArea: [...form.serviceArea, match] });
                  }
                  setNewServiceArea("");
                }
              }}
              data-testid="input-service-area"
            />
            <datalist id="us-states-list">
              {US_STATES.filter((s) => !form.serviceArea.includes(s)).map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <Button
              size="icon"
              variant="outline"
              onClick={() => {
                const match = US_STATES.find((s) => s.toLowerCase() === newServiceArea.trim().toLowerCase());
                if (match && !form.serviceArea.includes(match)) {
                  setForm({ ...form, serviceArea: [...form.serviceArea, match] });
                }
                setNewServiceArea("");
              }}
              data-testid="button-add-service-area"
            >
              <Plus className="w-4 h-4" />
            </Button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowAllStates(!showAllStates)}
            data-testid="button-toggle-all-states"
          >
            {showAllStates ? "Hide full list" : "Browse all states"}
          </Button>
          {showAllStates && (
            <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 pt-2 border-t">
              {US_STATES.map((state) => (
                <label key={state} className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox
                    checked={form.serviceArea.includes(state)}
                    onCheckedChange={(checked) => {
                      setForm({
                        ...form,
                        serviceArea: checked
                          ? [...form.serviceArea, state]
                          : form.serviceArea.filter((s) => s !== state),
                      });
                    }}
                  />
                  <span className="truncate">{state}</span>
                </label>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 9: Exclude Keywords */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <X className="w-4 h-4" />
            Exclude Keywords
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Grants containing these keywords will be excluded from matching.
          </p>
          <div className="flex items-center gap-2">
            <Input
              value={newExclude}
              onChange={(e) => setNewExclude(e.target.value)}
              placeholder="e.g. religious"
              onKeyDown={(e) => {
                if (e.key === "Enter" && newExclude.trim()) {
                  setForm({ ...form, excludeKeywords: [...form.excludeKeywords, newExclude.trim()] });
                  setNewExclude("");
                }
              }}
              data-testid="input-exclude-keyword"
            />
            <Button
              size="icon"
              variant="outline"
              onClick={() => {
                if (newExclude.trim()) {
                  setForm({ ...form, excludeKeywords: [...form.excludeKeywords, newExclude.trim()] });
                  setNewExclude("");
                }
              }}
              data-testid="button-add-exclude"
            >
              <Plus className="w-4 h-4" />
            </Button>
          </div>
          {form.excludeKeywords.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {form.excludeKeywords.map((kw, i) => (
                <Badge key={i} variant="destructive" className="gap-1" data-testid={`badge-exclude-${i}`}>
                  {kw}
                  <button
                    onClick={() =>
                      setForm({
                        ...form,
                        excludeKeywords: form.excludeKeywords.filter((_, j) => j !== i),
                      })
                    }
                    className="ml-1"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button
          onClick={() => saveMutation.mutate(form)}
          disabled={saveMutation.isPending || !form.name}
          data-testid="button-save-profile"
        >
          <Save className="w-4 h-4 mr-2" />
          {saveMutation.isPending ? "Saving..." : hasConfidence ? "Confirm & Save Profile" : "Save Profile"}
        </Button>
      </div>
    </div>
  );
}
