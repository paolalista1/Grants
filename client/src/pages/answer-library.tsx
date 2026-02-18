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
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import {
  Plus,
  Sparkles,
  Trash2,
  BookOpen,
  Tag,
  Pencil,
  X,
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

function EntryCard({
  entry,
  onEdit,
  onDelete,
}: {
  entry: AnswerLibraryEntry;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const preview =
    entry.answerMedium || entry.answerShort || entry.answerLong || "";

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
          </div>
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
        <div className="flex items-center gap-2 mt-3 flex-wrap">
          <Badge variant="secondary" data-testid={`badge-category-${entry.id}`}>
            {entry.category}
          </Badge>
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
  const [form, setForm] = useState<EntryFormData>(emptyForm);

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
      toast({
        title: "Error",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: number;
      data: EntryFormData;
    }) => {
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
      toast({
        title: "Error",
        description: err.message,
        variant: "destructive",
      });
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
      toast({
        title: "Error",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const seedMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/answer-library/seed-from-profile");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/answer-library"] });
      toast({
        title: "Library seeded",
        description:
          "Answer library has been populated from your profile data.",
      });
    },
    onError: (err: Error) => {
      toast({
        title: "Error",
        description: err.message,
        variant: "destructive",
      });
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

  function renderFormFields() {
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
            onChange={(e) =>
              setForm((f) => ({ ...f, question: e.target.value }))
            }
            placeholder="e.g., What is your organization's mission?"
            data-testid="input-question"
          />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">
            Short Answer
          </label>
          <Textarea
            value={form.answerShort}
            onChange={(e) =>
              setForm((f) => ({ ...f, answerShort: e.target.value }))
            }
            placeholder="Brief answer (1-2 sentences)"
            className="min-h-[60px] text-sm"
            data-testid="textarea-answer-short"
          />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">
            Medium Answer
          </label>
          <Textarea
            value={form.answerMedium}
            onChange={(e) =>
              setForm((f) => ({ ...f, answerMedium: e.target.value }))
            }
            placeholder="Standard answer (1-2 paragraphs)"
            className="min-h-[100px] text-sm"
            data-testid="textarea-answer-medium"
          />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">
            Long Answer
          </label>
          <Textarea
            value={form.answerLong}
            onChange={(e) =>
              setForm((f) => ({ ...f, answerLong: e.target.value }))
            }
            placeholder="Detailed answer (multiple paragraphs)"
            className="min-h-[140px] text-sm"
            data-testid="textarea-answer-long"
          />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">
            Tags (comma-separated)
          </label>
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
          <h1
            className="text-2xl font-bold"
            data-testid="text-answer-library-title"
          >
            Answer Library
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Reusable content blocks for your grant applications
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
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
              Start building your answer library by adding entries manually or
              seeding from your organization profile.
            </p>
            <Button
              className="mt-4"
              onClick={() => seedMutation.mutate()}
              disabled={seedMutation.isPending}
              data-testid="button-seed-empty"
            >
              <Sparkles className="w-4 h-4 mr-1.5" />
              {seedMutation.isPending
                ? "Seeding..."
                : "Seed from Profile"}
            </Button>
          </CardContent>
        </Card>
      )}

      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Entry</DialogTitle>
            <DialogDescription>
              Create a new reusable answer for your grant applications.
            </DialogDescription>
          </DialogHeader>
          {renderFormFields()}
          <DialogFooter className="gap-2 flex-wrap">
            <Button
              variant="outline"
              onClick={() => setShowCreate(false)}
              data-testid="button-cancel-create"
            >
              Cancel
            </Button>
            <Button
              onClick={() => createMutation.mutate(form)}
              disabled={
                createMutation.isPending || !form.question || !form.category
              }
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
                <DialogTitle>Edit Entry</DialogTitle>
                <DialogDescription>
                  Update this answer library entry.
                </DialogDescription>
              </DialogHeader>
              {renderFormFields()}
              <DialogFooter className="gap-2 flex-wrap">
                <Button
                  variant="outline"
                  onClick={() => setEditEntry(null)}
                  data-testid="button-cancel-edit"
                >
                  Cancel
                </Button>
                <Button
                  onClick={() =>
                    updateMutation.mutate({
                      id: editEntry.id,
                      data: form,
                    })
                  }
                  disabled={
                    updateMutation.isPending ||
                    !form.question ||
                    !form.category
                  }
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
