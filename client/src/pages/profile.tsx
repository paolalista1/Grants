import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import {
  Building2,
  Save,
  CheckCircle2,
  Users,
  Target,
  MapPin,
  DollarSign,
  Plus,
  X,
} from "lucide-react";
import { useState, useEffect } from "react";
import { FOCUS_AREAS, formatCurrency } from "@/lib/constants";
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

export default function Profile() {
  const { toast } = useToast();
  const { data: nonprofit, isLoading } = useQuery<Nonprofit>({
    queryKey: ["/api/nonprofit"],
  });

  const [form, setForm] = useState({
    name: "",
    ein: "",
    mission: "",
    founded: "",
    annualBudget: 0,
    serviceArea: [] as string[],
    focusAreas: [] as string[],
    preferredGrantMin: 5000,
    preferredGrantMax: 100000,
    includeKeywords: [] as string[],
    excludeKeywords: [] as string[],
  });
  const [newInclude, setNewInclude] = useState("");
  const [newExclude, setNewExclude] = useState("");

  useEffect(() => {
    if (nonprofit) {
      setForm({
        name: nonprofit.name || "",
        ein: nonprofit.ein || "",
        mission: nonprofit.mission || "",
        founded: nonprofit.founded || "",
        annualBudget: nonprofit.annualBudget || 0,
        serviceArea: nonprofit.serviceArea || [],
        focusAreas: nonprofit.focusAreas || [],
        preferredGrantMin: nonprofit.preferredGrantMin || 5000,
        preferredGrantMax: nonprofit.preferredGrantMax || 100000,
        includeKeywords: nonprofit.includeKeywords || [],
        excludeKeywords: nonprofit.excludeKeywords || [],
      });
    }
  }, [nonprofit]);

  const saveMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      if (nonprofit) {
        await apiRequest("PATCH", `/api/nonprofit/${nonprofit.id}`, data);
      } else {
        await apiRequest("POST", "/api/nonprofit", data);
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

  if (isLoading) {
    return (
      <div className="p-6 space-y-6 max-w-4xl mx-auto">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-profile-title">
            Nonprofit Profile
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            {nonprofit?.profileComplete
              ? "Your profile is set up and ready for matching"
              : "Complete your profile to start discovering matching grants"}
          </p>
        </div>
        {nonprofit?.profileComplete && (
          <Badge variant="secondary">
            <CheckCircle2 className="w-3 h-3 mr-1" />
            Profile Complete
          </Badge>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Building2 className="w-4 h-4" />
              Organization Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="text-sm font-medium mb-1.5 block">Organization Name</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Your nonprofit name"
                data-testid="input-org-name"
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">EIN</label>
              <Input
                value={form.ein}
                onChange={(e) => setForm({ ...form, ein: e.target.value })}
                placeholder="XX-XXXXXXX"
                data-testid="input-ein"
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Year Founded</label>
              <Input
                value={form.founded}
                onChange={(e) => setForm({ ...form, founded: e.target.value })}
                placeholder="2010"
                data-testid="input-founded"
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Annual Budget</label>
              <Input
                type="number"
                value={form.annualBudget || ""}
                onChange={(e) => setForm({ ...form, annualBudget: parseInt(e.target.value) || 0 })}
                placeholder="500000"
                data-testid="input-budget"
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Mission Statement</label>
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

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Target className="w-4 h-4" />
                Focus Areas
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-2">
                {FOCUS_AREAS.map((area) => (
                  <label key={area} className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox
                      checked={form.focusAreas.includes(area)}
                      onCheckedChange={(checked) => {
                        setForm({
                          ...form,
                          focusAreas: checked
                            ? [...form.focusAreas, area]
                            : form.focusAreas.filter((a) => a !== area),
                        });
                      }}
                    />
                    {area}
                  </label>
                ))}
              </div>
            </CardContent>
          </Card>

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
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <MapPin className="w-4 h-4" />
            Service Area
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-48">
            <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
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
          </ScrollArea>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Include Keywords</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground mb-3">
              Grants MUST contain these keywords to match
            </p>
            <div className="flex items-center gap-2 mb-3">
              <Input
                value={newInclude}
                onChange={(e) => setNewInclude(e.target.value)}
                placeholder="e.g. STEM education"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newInclude.trim()) {
                    setForm({ ...form, includeKeywords: [...form.includeKeywords, newInclude.trim()] });
                    setNewInclude("");
                  }
                }}
                data-testid="input-include-keyword"
              />
              <Button
                size="icon"
                variant="outline"
                onClick={() => {
                  if (newInclude.trim()) {
                    setForm({ ...form, includeKeywords: [...form.includeKeywords, newInclude.trim()] });
                    setNewInclude("");
                  }
                }}
                data-testid="button-add-include"
              >
                <Plus className="w-4 h-4" />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {form.includeKeywords.map((kw, i) => (
                <Badge key={i} variant="secondary" className="gap-1">
                  {kw}
                  <button
                    onClick={() =>
                      setForm({
                        ...form,
                        includeKeywords: form.includeKeywords.filter((_, j) => j !== i),
                      })
                    }
                    className="ml-1"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Exclude Keywords</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground mb-3">
              Grants containing these keywords will be excluded
            </p>
            <div className="flex items-center gap-2 mb-3">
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
            <div className="flex flex-wrap gap-1.5">
              {form.excludeKeywords.map((kw, i) => (
                <Badge key={i} variant="destructive" className="gap-1">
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
          </CardContent>
        </Card>
      </div>

      <div className="flex justify-end">
        <Button
          onClick={() => saveMutation.mutate(form)}
          disabled={saveMutation.isPending || !form.name}
          data-testid="button-save-profile"
        >
          <Save className="w-4 h-4 mr-2" />
          {saveMutation.isPending ? "Saving..." : "Save Profile"}
        </Button>
      </div>
    </div>
  );
}
