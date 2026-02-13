import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import {
  Upload,
  FileText,
  File,
  Trash2,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { useState, useCallback, useRef } from "react";
import type { Document as DocType, Nonprofit } from "@shared/schema";

export default function Documents() {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [extracting, setExtracting] = useState(false);

  const { data: docs, isLoading } = useQuery<DocType[]>({
    queryKey: ["/api/documents"],
  });

  const { data: nonprofit } = useQuery<Nonprofit>({
    queryKey: ["/api/nonprofit"],
  });

  const uploadFiles = useCallback(
    async (files: FileList | File[]) => {
      setUploading(true);
      try {
        for (const file of Array.from(files)) {
          const formData = new FormData();
          formData.append("file", file);
          const res = await fetch("/api/documents/upload", {
            method: "POST",
            body: formData,
          });
          if (!res.ok) throw new Error(`Failed to upload ${file.name}`);
        }
        queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
        toast({
          title: "Upload complete",
          description: `${files.length} file(s) uploaded successfully`,
        });
      } catch (err: any) {
        toast({ title: "Upload failed", description: err.message, variant: "destructive" });
      }
      setUploading(false);
    },
    [toast]
  );

  const extractMutation = useMutation({
    mutationFn: async () => {
      setExtracting(true);
      const res = await fetch("/api/documents/extract-profile", { method: "POST" });
      if (!res.ok) throw new Error("Profile extraction failed");
      return res.json();
    },
    onSuccess: () => {
      setExtracting(false);
      queryClient.invalidateQueries({ queryKey: ["/api/nonprofit"] });
      toast({
        title: "Profile built",
        description: "AI has extracted your nonprofit profile from uploaded documents",
      });
    },
    onError: (err: Error) => {
      setExtracting(false);
      toast({ title: "Extraction failed", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/documents/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      toast({ title: "Document deleted" });
    },
  });

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer.files.length > 0) {
        uploadFiles(e.dataTransfer.files);
      }
    },
    [uploadFiles]
  );

  const getFileIcon = (filename: string) => {
    const ext = filename.split(".").pop()?.toLowerCase();
    if (ext === "pdf") return <FileText className="w-5 h-5 text-red-500" />;
    if (["doc", "docx"].includes(ext || "")) return <FileText className="w-5 h-5 text-blue-500" />;
    if (["xls", "xlsx"].includes(ext || "")) return <FileText className="w-5 h-5 text-emerald-500" />;
    return <File className="w-5 h-5 text-muted-foreground" />;
  };

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-documents-title">
          Documents
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          Upload your nonprofit documents for AI-powered profile building
        </p>
      </div>

      <Card
        className={`border-2 border-dashed transition-colors ${
          isDragging ? "border-primary bg-primary/5" : ""
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
      >
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          {uploading ? (
            <>
              <Loader2 className="w-10 h-10 text-primary animate-spin mb-3" />
              <p className="text-sm font-medium">Uploading files...</p>
            </>
          ) : (
            <>
              <Upload className="w-10 h-10 text-muted-foreground mb-3" />
              <p className="text-sm font-medium">
                Drag & drop files here, or click to browse
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                PDFs, Word docs, Excel spreadsheets, text files
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={() => fileInputRef.current?.click()}
                data-testid="button-upload-files"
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
                }}
              />
            </>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">990 Tax Forms</Badge>
        <Badge variant="secondary">Grant Applications</Badge>
        <Badge variant="secondary">Strategic Plans</Badge>
        <Badge variant="secondary">Annual Reports</Badge>
        <Badge variant="secondary">Budget Spreadsheets</Badge>
        <Badge variant="secondary">Program Descriptions</Badge>
        <span className="text-xs text-muted-foreground ml-1">Suggested uploads</span>
      </div>

      {docs && docs.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle className="text-base">
              Uploaded Documents ({docs.length})
            </CardTitle>
            <Button
              size="sm"
              onClick={() => extractMutation.mutate()}
              disabled={extracting}
              data-testid="button-extract-profile"
            >
              {extracting ? (
                <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
              ) : (
                <Sparkles className="w-3 h-3 mr-1.5" />
              )}
              {extracting ? "Building Profile..." : "Build Profile with AI"}
            </Button>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-border">
              {docs.map((doc) => (
                <div
                  key={doc.id}
                  className="flex items-center justify-between gap-3 py-3"
                  data-testid={`doc-row-${doc.id}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {getFileIcon(doc.filename)}
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{doc.filename}</p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(doc.uploadedAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {doc.extractedText && doc.extractedText.trim().length > 10 ? (
                      <Badge variant="secondary" className="text-[10px]">
                        <CheckCircle2 className="w-3 h-3 mr-1" />
                        Processed
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-[10px] text-amber-600 dark:text-amber-400">
                        <AlertCircle className="w-3 h-3 mr-1" />
                        No text
                      </Badge>
                    )}
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => deleteMutation.mutate(doc.id)}
                      data-testid={`button-delete-doc-${doc.id}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading && (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      )}

      {nonprofit?.profileComplete && (
        <Card className="border-emerald-200 dark:border-emerald-800">
          <CardContent className="flex items-center gap-3 p-4">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div>
              <p className="text-sm font-medium">Profile Built Successfully</p>
              <p className="text-xs text-muted-foreground">
                AI has extracted your information and built your nonprofit profile.
                Visit the Profile page to review and fine-tune.
              </p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
