import { useState, useCallback, useRef } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import { useLocation } from "wouter";
import {
  Upload,
  Globe,
  FileText,
  File,
  Trash2,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Shield,
  Zap,
  Instagram,
  Link2,
  BarChart3,
} from "lucide-react";

type StepStatus = "idle" | "running" | "done" | "error";

interface UploadedFile {
  id: number;
  filename: string;
  status: "uploading" | "done" | "error";
  textExtracted?: boolean;
  textLength?: number;
}

export default function Onboarding() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [instagramUrl, setInstagramUrl] = useState("");

  const [building, setBuilding] = useState(false);
  const [steps, setSteps] = useState<{
    upload: StepStatus;
    website: StepStatus;
    instagram: StepStatus;
    ai: StepStatus;
  }>({ upload: "idle", website: "idle", instagram: "idle", ai: "idle" });
  const [progress, setProgress] = useState(0);

  const uploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const newFiles: UploadedFile[] = [];
      for (const file of Array.from(fileList)) {
        const tempId = Date.now() + Math.random();
        newFiles.push({ id: tempId, filename: file.name, status: "uploading" });
      }
      setFiles((prev) => [...prev, ...newFiles]);

      for (let i = 0; i < Array.from(fileList).length; i++) {
        const file = Array.from(fileList)[i];
        const formData = new FormData();
        formData.append("file", file);
        try {
          const res = await fetch("/api/documents/upload", {
            method: "POST",
            body: formData,
          });
          if (!res.ok) throw new Error(`Failed to upload ${file.name}`);
          const doc = await res.json();
          setFiles((prev) =>
            prev.map((f) =>
              f.filename === file.name && f.status === "uploading"
                ? { ...f, id: doc.id, status: "done", textExtracted: doc.textExtracted, textLength: doc.textLength }
                : f
            )
          );
        } catch {
          setFiles((prev) =>
            prev.map((f) =>
              f.filename === file.name && f.status === "uploading"
                ? { ...f, status: "error" }
                : f
            )
          );
        }
      }
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
    },
    []
  );

  const removeFile = useCallback(async (file: UploadedFile) => {
    if (file.status === "done") {
      try {
        await fetch(`/api/documents/${file.id}`, { method: "DELETE" });
        queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      } catch {}
    }
    setFiles((prev) => prev.filter((f) => f !== file));
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer.files.length > 0) uploadFiles(e.dataTransfer.files);
    },
    [uploadFiles]
  );

  const hasAnySources = files.some((f) => f.status === "done") || websiteUrl.trim() || instagramUrl.trim();

  const buildProfile = useCallback(async () => {
    if (!hasAnySources) {
      toast({ title: "Nothing to analyze", description: "Upload at least one document, or enter your website or Instagram link.", variant: "destructive" });
      return;
    }

    setBuilding(true);
    setProgress(5);
    let websiteText = "";
    let igText = "";

    if (files.some((f) => f.status === "done")) {
      setSteps((s) => ({ ...s, upload: "done" }));
      setProgress(20);
    }

    if (websiteUrl.trim()) {
      setSteps((s) => ({ ...s, website: "running" }));
      setProgress(25);
      try {
        const res = await fetch("/api/scrape/website", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: websiteUrl.trim() }),
        });
        if (res.ok) {
          const data = await res.json();
          websiteText = data.text || "";
          setSteps((s) => ({ ...s, website: "done" }));
        } else {
          setSteps((s) => ({ ...s, website: "error" }));
        }
      } catch {
        setSteps((s) => ({ ...s, website: "error" }));
      }
      setProgress(40);
    }

    if (instagramUrl.trim()) {
      setSteps((s) => ({ ...s, instagram: "running" }));
      setProgress(45);
      try {
        const res = await fetch("/api/scrape/instagram", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: instagramUrl.trim() }),
        });
        if (res.ok) {
          const data = await res.json();
          igText = data.text || "";
          setSteps((s) => ({ ...s, instagram: "done" }));
        } else {
          setSteps((s) => ({ ...s, instagram: "error" }));
        }
      } catch {
        setSteps((s) => ({ ...s, instagram: "error" }));
      }
      setProgress(55);
    }

    setSteps((s) => ({ ...s, ai: "running" }));
    setProgress(60);

    try {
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
        throw new Error(err.message || "Profile extraction failed");
      }

      setSteps((s) => ({ ...s, ai: "done" }));
      setProgress(100);

      queryClient.invalidateQueries({ queryKey: ["/api/nonprofit"] });

      toast({
        title: "Profile built successfully",
        description: "AI has analyzed all your sources and built your nonprofit profile. Review it now.",
      });

      setTimeout(() => setLocation("/profile"), 1200);
    } catch (err: any) {
      setSteps((s) => ({ ...s, ai: "error" }));
      toast({ title: "Profile extraction failed", description: err.message, variant: "destructive" });
      setBuilding(false);
    }
  }, [hasAnySources, files, websiteUrl, instagramUrl, toast, setLocation]);

  const getFileIcon = (filename: string) => {
    const ext = filename.split(".").pop()?.toLowerCase();
    if (ext === "pdf") return <FileText className="w-4 h-4 text-red-500" />;
    if (["doc", "docx"].includes(ext || "")) return <FileText className="w-4 h-4 text-blue-500" />;
    if (["xls", "xlsx"].includes(ext || "")) return <FileText className="w-4 h-4 text-emerald-500" />;
    return <File className="w-4 h-4 text-muted-foreground" />;
  };

  const StepIndicator = ({ status, label }: { status: StepStatus; label: string }) => {
    if (status === "idle") return null;
    return (
      <div className="flex items-center gap-2 text-sm">
        {status === "running" && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
        {status === "done" && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
        {status === "error" && <AlertCircle className="w-4 h-4 text-amber-500" />}
        <span className={status === "done" ? "text-muted-foreground" : ""}>{label}</span>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="max-w-2xl w-full space-y-6">
        <div className="text-center space-y-3">
          <div className="flex items-center justify-center gap-2 mb-4">
            <div className="flex items-center justify-center w-10 h-10 rounded-md bg-primary">
              <BarChart3 className="w-5 h-5 text-primary-foreground" />
            </div>
            <h1 className="text-2xl font-bold" data-testid="text-onboarding-title">
              GrantFlow
            </h1>
          </div>
          <h2 className="text-xl font-semibold" data-testid="text-onboarding-subtitle">
            Let's build your nonprofit profile
          </h2>
          <p className="text-muted-foreground text-sm max-w-md mx-auto">
            Upload your documents, paste your links, and our AI will do the rest.
            No forms to fill out — we extract everything automatically.
          </p>
        </div>

        <Card
          className={`border-2 border-dashed transition-colors ${
            isDragging ? "border-primary bg-primary/5" : ""
          }`}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          data-testid="dropzone-files"
        >
          <CardContent className="flex flex-col items-center justify-center py-8 text-center">
            <Upload className="w-8 h-8 text-muted-foreground mb-2" />
            <p className="text-sm font-medium">
              Drop your files here
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              990 forms, annual reports, strategic plans, budgets, grant apps — anything you have
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => fileInputRef.current?.click()}
              disabled={building}
              data-testid="button-choose-files"
            >
              <Upload className="w-3 h-3 mr-1.5" />
              Choose Files
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) uploadFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </CardContent>
        </Card>

        {files.length > 0 && (
          <div className="space-y-1.5">
            {files.map((file, i) => (
              <div
                key={`${file.filename}-${i}`}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-md bg-muted/50"
                data-testid={`uploaded-file-${i}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {getFileIcon(file.filename)}
                  <span className="text-sm truncate">{file.filename}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {file.status === "uploading" && <Loader2 className="w-3 h-3 animate-spin" />}
                  {file.status === "done" && file.textExtracted && <CheckCircle2 className="w-3 h-3 text-emerald-500" />}
                  {file.status === "done" && file.textExtracted === false && (
                    <Badge variant="secondary" className="text-[10px] text-amber-600 dark:text-amber-400">
                      <AlertCircle className="w-3 h-3 mr-0.5" />
                      No text found
                    </Badge>
                  )}
                  {file.status === "error" && <AlertCircle className="w-3 h-3 text-destructive" />}
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => removeFile(file)}
                    disabled={building}
                    data-testid={`button-remove-file-${i}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-sm font-medium flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5" />
              Website URL
            </label>
            <Input
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="www.yournonprofit.org"
              disabled={building}
              data-testid="input-website-url"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium flex items-center gap-1.5">
              <Instagram className="w-3.5 h-3.5" />
              Instagram
            </label>
            <Input
              value={instagramUrl}
              onChange={(e) => setInstagramUrl(e.target.value)}
              placeholder="@yournonprofit or full URL"
              disabled={building}
              data-testid="input-instagram-url"
            />
          </div>
        </div>

        {building && (
          <Card>
            <CardContent className="py-4 space-y-3">
              <Progress value={progress} className="h-2" />
              <div className="space-y-1.5">
                <StepIndicator status={steps.upload} label="Documents processed" />
                <StepIndicator status={steps.website} label="Scraping website..." />
                <StepIndicator status={steps.instagram} label="Reading Instagram profile..." />
                <StepIndicator
                  status={steps.ai}
                  label={steps.ai === "running" ? "AI is analyzing everything and building your profile..." : "Profile built"}
                />
              </div>
            </CardContent>
          </Card>
        )}

        <Button
          size="lg"
          className="w-full"
          onClick={buildProfile}
          disabled={building || !hasAnySources}
          data-testid="button-build-profile"
        >
          {building ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Building your profile...
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4 mr-2" />
              Build My Profile
            </>
          )}
        </Button>

        <div className="flex items-center justify-center gap-6 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <Shield className="w-3 h-3" />
            Your data stays private
          </span>
          <span className="flex items-center gap-1">
            <Zap className="w-3 h-3" />
            AI-powered extraction
          </span>
          <span className="flex items-center gap-1">
            <Link2 className="w-3 h-3" />
            Multi-source analysis
          </span>
        </div>

        <div className="flex flex-wrap justify-center gap-1.5">
          <Badge variant="secondary">990 Tax Forms</Badge>
          <Badge variant="secondary">Annual Reports</Badge>
          <Badge variant="secondary">Strategic Plans</Badge>
          <Badge variant="secondary">Budgets</Badge>
          <Badge variant="secondary">Grant Applications</Badge>
          <Badge variant="secondary">Bylaws</Badge>
          <Badge variant="secondary">Program Guides</Badge>
        </div>
      </div>
    </div>
  );
}
