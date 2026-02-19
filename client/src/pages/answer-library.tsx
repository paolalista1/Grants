import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import {
  Plus,
  Sparkles,
  Trash2,
  BookOpen,
  Tag,
  Pencil,
  Loader2,
  Wand2,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  ChevronLeft,
  FileText,
  ArrowRight,
  BarChart3,
  ShieldCheck,
  AlertTriangle,
  Eye,
  Quote,
} from "lucide-react";
import { useState } from "react";
import type { AnswerLibraryEntry } from "@shared/schema";

const CATEGORIES = [
  "Organization Info",
  "Programs & Impact",
  "Financials",
  "Stories & Testimonials",
];

const CATEGORY_TABS = ["All", ...CATEGORIES];

type EntryFormData = {
  category: string;
  question: string;
  answerShort: string;
  answerMedium: string;
  answerLong: string;
  tags: string;
};

const emptyForm: EntryFormData = {
  category: "Organization Info",
  question: "",
  answerShort: "",
  answerMedium: "",
  answerLong: "",
  tags: "",
};

type LibraryGap = {
  category: string;
  field: string;
  priority: "critical" | "high" | "medium" | "low";
  question: string;
  explanation: string;
};

type WizardStage = "welcome" | "processing" | "review" | "gaps" | "complete";

function AutoPopulateWizard({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [stage, setStage] = useState<WizardStage>("welcome");
  const [result, setResult] = useState<{
    count: number;
    totalEntries: number;
    gaps: LibraryGap[];
    completionPercentage: number;
  } | null>(null);
  const [currentGapIndex, setCurrentGapIndex] = useState(0);
  const [gapAnswers, setGapAnswers] = useState<Record<number, string>>({});
  const [generatingVariant, setGeneratingVariant] = useState(false);

  const autoPopulateMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/answer-library/auto-populate");
      return res.json();
    },
    onSuccess: (data) => {
      setResult(data);
      setStage("review");
    },
    onError: (err: Error) => {
      toast({ title: "Auto-populate failed", description: err.message, variant: "destructive" });
      setStage("welcome");
    },
  });

  const createEntryMutation = useMutation({
    mutationFn: async (entry: { category: string; question: string; answerMedium: string }) => {
      const res = await apiRequest("POST", "/api/answer-library/generate-variants", {
        question: entry.question,
        answer: entry.answerMedium,
        category: entry.category,
      });
      const variants = await res.json();

      await apiRequest("POST", "/api/answer-library", {
        category: entry.category,
        question: entry.question,
        answerShort: variants.short || null,
        answerMedium: variants.medium || entry.answerMedium,
        answerLong: variants.long || null,
        tags: variants.suggestedTags || [],
        sortOrder: 0,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
    },
    onError: (err: Error) => {
      toast({ title: "Failed to save answer", description: err.message, variant: "destructive" });
    },
  });

  function handleStart() {
    setStage("processing");
    autoPopulateMutation.mutate();
  }

  async function handleSaveGapAnswer() {
    if (!result) return;
    const gap = result.gaps[currentGapIndex];
    const answer = gapAnswers[currentGapIndex];
    if (!answer || answer.trim().length < 10) {
      if (currentGapIndex < result.gaps.length - 1) {
        setCurrentGapIndex(currentGapIndex + 1);
      } else {
        setStage("complete");
        queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
      }
      return;
    }

    setGeneratingVariant(true);
    await createEntryMutation.mutateAsync({
      category: gap.category,
      question: gap.question,
      answerMedium: answer,
    });
    setGeneratingVariant(false);

    if (currentGapIndex < result.gaps.length - 1) {
      setCurrentGapIndex(currentGapIndex + 1);
    } else {
      setStage("complete");
      queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
    }
  }

  function handleClose() {
    setStage("welcome");
    setResult(null);
    setCurrentGapIndex(0);
    setGapAnswers({});
    queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
    onClose();
  }

  const priorityBadge = (priority: string) => {
    if (priority === "critical") return <Badge variant="destructive" className="text-[10px]">Required</Badge>;
    if (priority === "high") return <Badge variant="default" className="text-[10px]">Important</Badge>;
    return <Badge variant="secondary" className="text-[10px]">Nice to have</Badge>;
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        {stage === "welcome" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Wand2 className="w-5 h-5" />
                Build Your Answer Library
              </DialogTitle>
              <DialogDescription>
                We'll analyze your uploaded documents and profile to automatically create reusable content for grant applications.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="space-y-3">
                <div className="flex items-start gap-3 p-3 rounded-md bg-muted">
                  <FileText className="w-5 h-5 mt-0.5 shrink-0 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">Extract from your documents</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      We'll pull mission statements, program descriptions, impact data, and more from documents you've already uploaded.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3 rounded-md bg-muted">
                  <Sparkles className="w-5 h-5 mt-0.5 shrink-0 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">AI-powered answer generation</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Creates short, medium, and long answer variants ready for any grant application word limit.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3 rounded-md bg-muted">
                  <AlertCircle className="w-5 h-5 mt-0.5 shrink-0 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">Smart gap analysis</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Identifies what's missing and asks targeted questions to fill the gaps.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <DialogFooter className="gap-2 flex-wrap">
              <Button variant="outline" onClick={handleClose} data-testid="button-wizard-cancel">
                Cancel
              </Button>
              <Button onClick={handleStart} data-testid="button-wizard-start">
                <Wand2 className="w-4 h-4 mr-1.5" />
                Start Auto-Populate
              </Button>
            </DialogFooter>
          </>
        )}

        {stage === "processing" && (
          <>
            <DialogHeader>
              <DialogTitle>Analyzing your data...</DialogTitle>
              <DialogDescription>This may take a minute or two.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center justify-center py-12 space-y-4">
              <Loader2 className="w-10 h-10 animate-spin text-muted-foreground" />
              <div className="space-y-2 text-center">
                <p className="text-sm text-muted-foreground">Reading your documents and profile data</p>
                <p className="text-sm text-muted-foreground">Extracting grant-relevant information</p>
                <p className="text-sm text-muted-foreground">Generating answer variants</p>
              </div>
            </div>
          </>
        )}

        {stage === "review" && result && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5" />
                Library Built Successfully
              </DialogTitle>
              <DialogDescription>
                We created {result.count} entries from your documents and profile.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="flex items-center gap-4 p-3 rounded-md bg-muted flex-wrap">
                <div className="text-center">
                  <p className="text-2xl font-bold" data-testid="text-entries-created">{result.count}</p>
                  <p className="text-xs text-muted-foreground">Entries Created</p>
                </div>
                <Separator orientation="vertical" className="h-10" />
                <div className="text-center">
                  <p className="text-2xl font-bold" data-testid="text-total-entries">{result.totalEntries}</p>
                  <p className="text-xs text-muted-foreground">Total Entries</p>
                </div>
                <Separator orientation="vertical" className="h-10" />
                <div className="text-center">
                  <p className="text-2xl font-bold" data-testid="text-completion">{result.completionPercentage}%</p>
                  <p className="text-xs text-muted-foreground">Complete</p>
                </div>
              </div>

              {result.gaps.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Gaps identified ({result.gaps.length})</p>
                  <p className="text-xs text-muted-foreground">
                    Answer a few quick questions to fill remaining gaps and get closer to 100%.
                  </p>
                  <div className="space-y-1.5">
                    {result.gaps.slice(0, 5).map((gap, i) => (
                      <div key={i} className="flex items-center gap-2 text-xs" data-testid={`text-gap-${i}`}>
                        {priorityBadge(gap.priority)}
                        <span className="text-muted-foreground">{gap.question}</span>
                      </div>
                    ))}
                    {result.gaps.length > 5 && (
                      <p className="text-xs text-muted-foreground">+ {result.gaps.length - 5} more</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="gap-2 flex-wrap">
              <Button variant="outline" onClick={handleClose} data-testid="button-skip-gaps">
                Done
              </Button>
              {result.gaps.length > 0 && (
                <Button onClick={() => setStage("gaps")} data-testid="button-fill-gaps">
                  Fill Gaps
                  <ArrowRight className="w-4 h-4 ml-1.5" />
                </Button>
              )}
            </DialogFooter>
          </>
        )}

        {stage === "gaps" && result && result.gaps[currentGapIndex] && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center justify-between gap-2 flex-wrap">
                <span>Question {currentGapIndex + 1} of {result.gaps.length}</span>
                {priorityBadge(result.gaps[currentGapIndex].priority)}
              </DialogTitle>
              <DialogDescription>{result.gaps[currentGapIndex].category}</DialogDescription>
            </DialogHeader>

            <div className="space-y-3 py-2 flex-1">
              <div className="w-full bg-muted rounded-full h-1.5">
                <div
                  className="bg-primary h-1.5 rounded-full transition-all"
                  style={{ width: `${((currentGapIndex + 1) / result.gaps.length) * 100}%` }}
                  data-testid="progress-gap-fill"
                />
              </div>

              <p className="text-sm font-medium" data-testid="text-gap-question">
                {result.gaps[currentGapIndex].question}
              </p>
              <p className="text-xs text-muted-foreground">
                {result.gaps[currentGapIndex].explanation}
              </p>

              <Textarea
                placeholder="Type your answer here... (you can skip if you don't have this information)"
                className="min-h-[140px] text-sm"
                value={gapAnswers[currentGapIndex] || ""}
                onChange={(e) => setGapAnswers(prev => ({ ...prev, [currentGapIndex]: e.target.value }))}
                data-testid="textarea-gap-answer"
              />
              <p className="text-[10px] text-muted-foreground">
                Write at least a few sentences. We'll automatically generate short and long variants for you.
              </p>
            </div>

            <DialogFooter className="gap-2 flex-wrap">
              {currentGapIndex > 0 && (
                <Button variant="outline" onClick={() => setCurrentGapIndex(currentGapIndex - 1)} data-testid="button-gap-prev">
                  <ChevronLeft className="w-4 h-4 mr-1" />
                  Back
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  if (currentGapIndex < result.gaps.length - 1) {
                    setCurrentGapIndex(currentGapIndex + 1);
                  } else {
                    setStage("complete");
                    queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
                  }
                }}
                data-testid="button-gap-skip"
              >
                Skip
              </Button>
              <Button
                onClick={handleSaveGapAnswer}
                disabled={generatingVariant || createEntryMutation.isPending}
                data-testid="button-gap-save"
              >
                {generatingVariant ? (
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                ) : (
                  <ChevronRight className="w-4 h-4 mr-1.5" />
                )}
                {generatingVariant ? "Saving..." : currentGapIndex < result.gaps.length - 1 ? "Save & Next" : "Save & Finish"}
              </Button>
            </DialogFooter>
          </>
        )}

        {stage === "complete" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5" />
                Answer Library Ready
              </DialogTitle>
              <DialogDescription>
                Your answer library is ready to use for grant applications.
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-col items-center justify-center py-8 space-y-4">
              <div className="flex items-center gap-6 flex-wrap justify-center">
                <div className="text-center">
                  <p className="text-3xl font-bold" data-testid="text-final-entries">{result?.totalEntries || 0}</p>
                  <p className="text-xs text-muted-foreground">Library Entries</p>
                </div>
                <div className="text-center">
                  <p className="text-3xl font-bold" data-testid="text-final-completion">{result?.completionPercentage || 0}%</p>
                  <p className="text-xs text-muted-foreground">Complete</p>
                </div>
              </div>

              <p className="text-sm text-muted-foreground text-center max-w-md">
                When you generate grant applications, the AI will automatically customize these answers for each funder's priorities.
              </p>
            </div>

            <DialogFooter className="gap-2 flex-wrap">
              <Button onClick={handleClose} data-testid="button-wizard-done">
                View Answer Library
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CompletionBar({ entries }: { entries: AnswerLibraryEntry[] }) {
  const cats = CATEGORIES.map(cat => ({
    name: cat,
    count: entries.filter(e => e.category === cat).length,
    hasVariants: entries.filter(e => e.category === cat && e.answerShort && e.answerMedium && e.answerLong).length,
  }));

  const total = entries.length;
  if (total === 0) return null;

  const verified = entries.filter(e => e.verifiedByUser).length;
  const needsReview = entries.filter(e => e.needsUserReview && !e.verifiedByUser).length;

  return (
    <div className="flex items-center gap-3 p-2 rounded-md bg-muted flex-wrap" data-testid="panel-completion">
      <BarChart3 className="w-4 h-4 text-muted-foreground shrink-0" />
      <div className="flex items-center gap-2 flex-wrap">
        {cats.map(cat => (
          <Badge key={cat.name} variant="outline" className="text-[10px]" data-testid={`badge-cat-count-${cat.name}`}>
            {cat.name}: {cat.count}
          </Badge>
        ))}
      </div>
      <div className="flex items-center gap-2 ml-auto flex-wrap">
        {verified > 0 && (
          <Badge variant="outline" className="text-[10px] border-green-500/30 text-green-700 dark:text-green-400" data-testid="badge-verified-count">
            <ShieldCheck className="w-3 h-3 mr-1" />
            {verified} verified
          </Badge>
        )}
        {needsReview > 0 && (
          <Badge variant="outline" className="text-[10px] border-yellow-500/30 text-yellow-700 dark:text-yellow-400" data-testid="badge-review-count">
            <AlertTriangle className="w-3 h-3 mr-1" />
            {needsReview} need review
          </Badge>
        )}
        <span className="text-xs text-muted-foreground shrink-0">{total} total</span>
      </div>
    </div>
  );
}

function ConfidenceBadge({ entry }: { entry: AnswerLibraryEntry }) {
  if (entry.verifiedByUser) {
    return (
      <Badge variant="outline" className="text-[10px] border-green-500/30 text-green-700 dark:text-green-400" data-testid={`badge-verified-${entry.id}`}>
        <ShieldCheck className="w-3 h-3 mr-1" />
        Verified
      </Badge>
    );
  }
  if (entry.sourceType === "extracted" && entry.extractionConfidence === "high" && entry.sourceTextSnippet) {
    return (
      <Badge variant="outline" className="text-[10px]" data-testid={`badge-confidence-${entry.id}`}>
        <CheckCircle2 className="w-3 h-3 mr-1" />
        Extracted
      </Badge>
    );
  }
  if (entry.needsUserReview || (entry.sourceType === "extracted" && !entry.sourceTextSnippet)) {
    return (
      <Badge variant="outline" className="text-[10px] border-yellow-500/30 text-yellow-700 dark:text-yellow-400" data-testid={`badge-review-${entry.id}`}>
        <AlertTriangle className="w-3 h-3 mr-1" />
        Needs Review
      </Badge>
    );
  }
  if (entry.sourceType === "extracted" && entry.extractionConfidence === "medium") {
    return (
      <Badge variant="outline" className="text-[10px] border-yellow-500/30 text-yellow-700 dark:text-yellow-400" data-testid={`badge-confidence-${entry.id}`}>
        <Eye className="w-3 h-3 mr-1" />
        Verify Accuracy
      </Badge>
    );
  }
  return null;
}

function EntryCard({
  entry,
  onEdit,
  onDelete,
  onVerify,
}: {
  entry: AnswerLibraryEntry;
  onEdit: () => void;
  onDelete: () => void;
  onVerify: () => void;
}) {
  const preview =
    entry.answerMedium || entry.answerShort || entry.answerLong || "";
  const hasAllVariants = entry.answerShort && entry.answerMedium && entry.answerLong;

  return (
    <Card
      className="hover-elevate cursor-pointer"
      data-testid={`card-entry-${entry.id}`}
      onClick={onEdit}
    >
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <h3
              className="text-sm font-semibold leading-tight"
              data-testid={`text-question-${entry.id}`}
            >
              {entry.question}
            </h3>
            {preview && (
              <p
                className="text-xs text-muted-foreground mt-1.5 line-clamp-2"
                data-testid={`text-preview-${entry.id}`}
              >
                {preview}
              </p>
            )}
            {entry.sourceTextSnippet && (
              <div className="flex items-start gap-1.5 mt-2 p-2 rounded bg-muted text-[10px] text-muted-foreground" data-testid={`source-snippet-${entry.id}`}>
                <Quote className="w-3 h-3 mt-0.5 shrink-0" />
                <span className="line-clamp-1 italic">"{entry.sourceTextSnippet.slice(0, 120)}{entry.sourceTextSnippet.length > 120 ? "..." : ""}"</span>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-1">
            {entry.needsUserReview && !entry.verifiedByUser && (
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => {
                  e.stopPropagation();
                  onVerify();
                }}
                title="Mark as verified"
                data-testid={`button-verify-entry-${entry.id}`}
              >
                <ShieldCheck className="w-4 h-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              data-testid={`button-delete-entry-${entry.id}`}
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>
        <div className="flex items-center gap-2 mt-3 flex-wrap">
          <Badge variant="secondary" data-testid={`badge-category-${entry.id}`}>
            {entry.category}
          </Badge>
          <ConfidenceBadge entry={entry} />
          {hasAllVariants && (
            <Badge variant="outline" className="text-[10px]" data-testid={`badge-variants-${entry.id}`}>
              S/M/L
            </Badge>
          )}
          {entry.tags &&
            entry.tags.map((tag) => (
              <Badge
                key={tag}
                variant="outline"
                data-testid={`badge-tag-${entry.id}-${tag}`}
              >
                <Tag className="w-3 h-3 mr-1" />
                {tag}
              </Badge>
            ))}
        </div>
      </CardContent>
    </Card>
  );
}

export default function AnswerLibrary() {
  const { toast } = useToast();
  const [tab, setTab] = useState("All");
  const [editEntry, setEditEntry] = useState<AnswerLibraryEntry | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showWizard, setShowWizard] = useState(false);
  const [form, setForm] = useState<EntryFormData>(emptyForm);
  const [generatingVariants, setGeneratingVariants] = useState(false);

  const { data: entries, isLoading } = useQuery<AnswerLibraryEntry[]>({
    queryKey: ["/api/answer-library"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: EntryFormData) => {
      await apiRequest("POST", "/api/answer-library", {
        category: data.category,
        question: data.question,
        answerShort: data.answerShort || null,
        answerMedium: data.answerMedium || null,
        answerLong: data.answerLong || null,
        tags: data.tags
          ? data.tags.split(",").map((t) => t.trim()).filter(Boolean)
          : [],
        sortOrder: 0,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
      setShowCreate(false);
      setForm(emptyForm);
      toast({ title: "Entry created" });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: EntryFormData }) => {
      await apiRequest("PATCH", `/api/answer-library/${id}`, {
        category: data.category,
        question: data.question,
        answerShort: data.answerShort || null,
        answerMedium: data.answerMedium || null,
        answerLong: data.answerLong || null,
        tags: data.tags
          ? data.tags.split(",").map((t) => t.trim()).filter(Boolean)
          : [],
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
      setEditEntry(null);
      toast({ title: "Entry updated" });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/answer-library/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
      toast({ title: "Entry deleted" });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const verifyMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("POST", `/api/answer-library/${id}/verify`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
      toast({ title: "Entry verified", description: "Marked as accurate." });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const seedMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/answer-library/seed-from-profile");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
      toast({ title: "Library seeded", description: "Answer library has been populated from your profile data." });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const generateVariantsMutation = useMutation({
    mutationFn: async () => {
      const answer = form.answerMedium || form.answerShort || form.answerLong;
      if (!answer) throw new Error("Write at least one answer to generate variants");
      const res = await apiRequest("POST", "/api/answer-library/generate-variants", {
        question: form.question,
        answer,
        category: form.category,
      });
      return res.json();
    },
    onSuccess: (data: { short: string; medium: string; long: string; suggestedTags?: string[] }) => {
      setForm(f => ({
        ...f,
        answerShort: data.short || f.answerShort,
        answerMedium: data.medium || f.answerMedium,
        answerLong: data.long || f.answerLong,
        tags: data.suggestedTags ? data.suggestedTags.join(", ") : f.tags,
      }));
      toast({ title: "Variants generated", description: "Short, medium, and long versions created." });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const filtered =
    entries?.filter((e) => {
      if (tab === "All") return true;
      return e.category === tab;
    }) ?? [];

  const counts: Record<string, number> = { All: entries?.length ?? 0 };
  CATEGORIES.forEach((cat) => {
    counts[cat] = entries?.filter((e) => e.category === cat).length ?? 0;
  });

  function openEdit(entry: AnswerLibraryEntry) {
    setEditEntry(entry);
    setForm({
      category: entry.category,
      question: entry.question,
      answerShort: entry.answerShort || "",
      answerMedium: entry.answerMedium || "",
      answerLong: entry.answerLong || "",
      tags: entry.tags ? entry.tags.join(", ") : "",
    });
  }

  function openCreate() {
    setForm(emptyForm);
    setShowCreate(true);
  }

  function renderFormFields(showGenerateButton?: boolean) {
    return (
      <div className="space-y-4">
        <div>
          <label className="text-sm font-medium block mb-1.5">Category</label>
          <Select
            value={form.category}
            onValueChange={(val) => setForm((f) => ({ ...f, category: val }))}
          >
            <SelectTrigger data-testid="select-category">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CATEGORIES.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {cat}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Question</label>
          <Input
            value={form.question}
            onChange={(e) => setForm((f) => ({ ...f, question: e.target.value }))}
            placeholder="e.g., What is your organization's mission?"
            data-testid="input-question"
          />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Short Answer</label>
          <Textarea
            value={form.answerShort}
            onChange={(e) => setForm((f) => ({ ...f, answerShort: e.target.value }))}
            placeholder="Brief answer (1-2 sentences)"
            className="min-h-[60px] text-sm"
            data-testid="textarea-answer-short"
          />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Medium Answer</label>
          <Textarea
            value={form.answerMedium}
            onChange={(e) => setForm((f) => ({ ...f, answerMedium: e.target.value }))}
            placeholder="Standard answer (1-2 paragraphs)"
            className="min-h-[100px] text-sm"
            data-testid="textarea-answer-medium"
          />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Long Answer</label>
          <Textarea
            value={form.answerLong}
            onChange={(e) => setForm((f) => ({ ...f, answerLong: e.target.value }))}
            placeholder="Detailed answer (multiple paragraphs)"
            className="min-h-[140px] text-sm"
            data-testid="textarea-answer-long"
          />
        </div>
        {showGenerateButton && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => generateVariantsMutation.mutate()}
            disabled={generateVariantsMutation.isPending || (!form.answerMedium && !form.answerShort && !form.answerLong) || !form.question}
            data-testid="button-generate-variants"
          >
            {generateVariantsMutation.isPending ? (
              <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
            ) : (
              <Wand2 className="w-3 h-3 mr-1.5" />
            )}
            {generateVariantsMutation.isPending ? "Generating..." : "Auto-Generate All Variants"}
          </Button>
        )}
        <div>
          <label className="text-sm font-medium block mb-1.5">Tags (comma-separated)</label>
          <Input
            value={form.tags}
            onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))}
            placeholder="e.g., mission, overview, general"
            data-testid="input-tags"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4 max-w-7xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-answer-library-title">
            Answer Library
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Reusable content blocks for your grant applications
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            onClick={() => setShowWizard(true)}
            data-testid="button-auto-populate"
          >
            <Wand2 className="w-4 h-4 mr-1.5" />
            Auto-Populate
          </Button>
          <Button
            variant="outline"
            onClick={() => seedMutation.mutate()}
            disabled={seedMutation.isPending}
            data-testid="button-seed-from-profile"
          >
            <Sparkles className="w-4 h-4 mr-1.5" />
            {seedMutation.isPending ? "Seeding..." : "Seed from Profile"}
          </Button>
          <Button onClick={openCreate} data-testid="button-add-entry">
            <Plus className="w-4 h-4 mr-1.5" />
            Add Entry
          </Button>
        </div>
      </div>

      {entries && entries.length > 0 && <CompletionBar entries={entries} />}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList data-testid="tabs-category">
          {CATEGORY_TABS.map((cat) => (
            <TabsTrigger key={cat} value={cat} data-testid={`tab-${cat}`}>
              {cat} ({counts[cat] ?? 0})
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-4 space-y-3">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-1/2" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filtered.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((entry) => (
            <EntryCard
              key={entry.id}
              entry={entry}
              onEdit={() => openEdit(entry)}
              onDelete={() => deleteMutation.mutate(entry.id)}
              onVerify={() => verifyMutation.mutate(entry.id)}
            />
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <BookOpen className="w-10 h-10 text-muted-foreground mb-3" />
            <p className="text-sm font-medium" data-testid="text-empty-state">
              No entries yet
            </p>
            <p className="text-xs text-muted-foreground mt-1 max-w-sm">
              Auto-populate your library from uploaded documents, or add entries manually.
            </p>
            <div className="flex items-center gap-2 mt-4 flex-wrap">
              <Button
                onClick={() => setShowWizard(true)}
                data-testid="button-auto-populate-empty"
              >
                <Wand2 className="w-4 h-4 mr-1.5" />
                Auto-Populate from Documents
              </Button>
              <Button
                variant="outline"
                onClick={() => seedMutation.mutate()}
                disabled={seedMutation.isPending}
                data-testid="button-seed-empty"
              >
                <Sparkles className="w-4 h-4 mr-1.5" />
                {seedMutation.isPending ? "Seeding..." : "Seed from Profile"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <AutoPopulateWizard
        open={showWizard}
        onClose={() => setShowWizard(false)}
      />

      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Entry</DialogTitle>
            <DialogDescription>
              Create a new reusable answer for your grant applications.
            </DialogDescription>
          </DialogHeader>
          {renderFormFields(true)}
          <DialogFooter className="gap-2 flex-wrap">
            <Button variant="outline" onClick={() => setShowCreate(false)} data-testid="button-cancel-create">
              Cancel
            </Button>
            <Button
              onClick={() => createMutation.mutate(form)}
              disabled={createMutation.isPending || !form.question || !form.category}
              data-testid="button-save-create"
            >
              {createMutation.isPending ? "Creating..." : "Create Entry"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editEntry} onOpenChange={() => setEditEntry(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          {editEntry && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 flex-wrap">
                  Edit Entry
                  <ConfidenceBadge entry={editEntry} />
                </DialogTitle>
                <DialogDescription>
                  Update this answer library entry.
                </DialogDescription>
              </DialogHeader>

              {editEntry.sourceTextSnippet && (
                <div className="p-3 rounded-md bg-muted space-y-1.5" data-testid="panel-source-reference">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <Quote className="w-3 h-3" />
                    Source Text
                  </div>
                  <p className="text-xs text-muted-foreground italic">
                    "{editEntry.sourceTextSnippet}"
                  </p>
                  {editEntry.sourceType === "extracted" && (
                    <p className="text-[10px] text-muted-foreground">
                      Confidence: {editEntry.extractionConfidence || "unknown"}
                      {editEntry.sourceDocumentId && ` | Document #${editEntry.sourceDocumentId}`}
                    </p>
                  )}
                </div>
              )}

              {editEntry.needsUserReview && !editEntry.verifiedByUser && (
                <div className="flex items-center gap-2 p-3 rounded-md border border-yellow-500/30 bg-yellow-500/5" data-testid="panel-review-alert">
                  <AlertTriangle className="w-4 h-4 text-yellow-600 dark:text-yellow-400 shrink-0" />
                  <p className="text-xs text-muted-foreground flex-1">
                    Please review this entry for accuracy before using in grant applications.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      verifyMutation.mutate(editEntry.id);
                      setEditEntry({ ...editEntry, verifiedByUser: true, needsUserReview: false });
                    }}
                    data-testid="button-verify-in-dialog"
                  >
                    <ShieldCheck className="w-3 h-3 mr-1" />
                    Accurate
                  </Button>
                </div>
              )}

              {renderFormFields(true)}
              <DialogFooter className="gap-2 flex-wrap">
                <Button variant="outline" onClick={() => setEditEntry(null)} data-testid="button-cancel-edit">
                  Cancel
                </Button>
                <Button
                  onClick={() => updateMutation.mutate({ id: editEntry.id, data: form })}
                  disabled={updateMutation.isPending || !form.question || !form.category}
                  data-testid="button-save-edit"
                >
                  {updateMutation.isPending ? "Saving..." : "Save Changes"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
