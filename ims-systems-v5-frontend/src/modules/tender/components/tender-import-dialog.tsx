import { useId, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { notify } from "@/shared/lib/toast";
import { prepareTenderFile, TENDER_READABLE_FILES } from "../api/tender";
import {
  useCreateTenderQuestionnaireMutation,
  useParseTenderUploadMutation,
} from "../hooks/use-tender";
import type { ParseUploadResult } from "../types";

type TenderImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (id: string) => void;
  /** What is being added: a buyer questionnaire (default) or a tender pack (Growth › Tenders). */
  kind?: "questionnaire" | "tender";
};

export function TenderImportDialog({
  open,
  onOpenChange,
  onCreated,
  kind = "questionnaire",
}: TenderImportDialogProps) {
  const fid = useId();
  const isTender = kind === "tender";
  const parseMutation = useParseTenderUploadMutation();
  const createMutation = useCreateTenderQuestionnaireMutation();

  const [mode, setMode] = useState<"paste" | "file">("file");
  const [text, setText] = useState("");
  const [buyer, setBuyer] = useState("");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [email, setEmail] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParseUploadResult | null>(null);
  const [draft, setDraft] = useState(true);

  const pending = parseMutation.isPending || createMutation.isPending;

  function reset() {
    setMode("file");
    setText("");
    setBuyer("");
    setTitle("");
    setDue("");
    setEmail("");
    setFileName(null);
    setParsed(null);
    setDraft(true);
  }

  async function handleFile(file: File | null) {
    if (!file) return;
    setFileName(file.name);
    setParsed(null);
    setMode("file");
    try {
      const result = await parseMutation.mutateAsync(
        await prepareTenderFile(file)
      );
      const questionCount = result.parsed.questions.length;
      setParsed(result);
      if (questionCount) {
        notify.success(`Parsed ${questionCount} question(s)`);
      } else {
        notify.error(
          "No questions were recognised. Check the file has a question column or numbered questions."
        );
      }
    } catch (error) {
      notify.fromError(error, "Unable to parse file");
      setParsed(null);
    }
  }

  async function handleCreate() {
    try {
      let body;
      if (mode === "paste") {
        if (!text.trim()) {
          notify.error("Paste questionnaire text first");
          return;
        }
        body = {
          text: text.trim(),
          meta: {
            buyer: buyer.trim() || undefined,
            title: title.trim() || undefined,
            due: due || null,
            submissionEmail: email.trim() || undefined,
            source: "text",
            kind,
            allowEmpty: false,
          },
          draft,
        };
      } else {
        if (!parsed) {
          notify.error("Upload and parse a file first");
          return;
        }
        const questions = parsed.parsed
          .questions as unknown as Record<string, unknown>[];
        if (!questions.length) {
          notify.error("No questions were recognised in this file");
          return;
        }
        body = {
          parsed: {
            questions,
            header: parsed.parsed.header,
            answerCol: parsed.parsed.answerCol,
          },
          meta: {
            buyer: buyer.trim() || undefined,
            title: title.trim() || undefined,
            due: due || null,
            submissionEmail: email.trim() || undefined,
            source: parsed.source,
            fileName,
            kind,
            allowEmpty: false,
          },
          draft,
        };
      }

      const created = await createMutation.mutateAsync(body);
      notify.success(isTender ? "Tender pack added" : "Questionnaire created");
      reset();
      onOpenChange(false);
      onCreated(created.id);
    } catch (error) {
      notify.fromError(error, "Unable to create questionnaire");
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isTender ? "Add a tender pack" : "Import questionnaire"}</DialogTitle>
          <DialogDescription>
            Paste text or upload xlsx / docx / csv. Optionally draft answers
            after create.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={mode === "file" ? "default" : "outline"}
              onClick={() => setMode("file")}
            >
              Upload file
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "paste" ? "default" : "outline"}
              onClick={() => setMode("paste")}
            >
              Paste text
            </Button>
          </div>

          {mode === "file" ? (
            <FormField label="File" htmlFor={`${fid}-file`}>
              <input
                id={`${fid}-file`}
                type="file"
                accept={TENDER_READABLE_FILES}
                className="ims-field text-sm"
                disabled={pending}
                onChange={(e) =>
                  void handleFile(e.target.files?.[0] ?? null)
                }
              />
              {fileName ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {fileName}
                  {parsed
                    ? ` · ${parsed.parsed.questions.length} questions`
                    : ""}
                </p>
              ) : null}
            </FormField>
          ) : (
            <FormField label={isTender ? "Questions from the pack" : "Questionnaire text"} htmlFor={`${fid}-text`}>
              <textarea
                id={`${fid}-text`}
                className="ims-field min-h-[160px] font-mono text-xs"
                value={text}
                disabled={pending}
                placeholder="Paste questions, one per line or from a portal export…"
                onChange={(e) => setText(e.target.value)}
              />
            </FormField>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Buyer" htmlFor={`${fid}-buyer`}>
              <Input
                id={`${fid}-buyer`}
                value={buyer}
                disabled={pending}
                onChange={(e) => setBuyer(e.target.value)}
              />
            </FormField>
            <FormField label="Title" htmlFor={`${fid}-title`}>
              <Input
                id={`${fid}-title`}
                value={title}
                disabled={pending}
                onChange={(e) => setTitle(e.target.value)}
              />
            </FormField>
          </div>
          <FormField label="Email address to send it back to" htmlFor={`${fid}-email`}>
            <Input
              id={`${fid}-email`}
              type="email"
              value={email}
              disabled={pending}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>
          <FormField label="Due date" htmlFor={`${fid}-due`}>
            <Input
              id={`${fid}-due`}
              type="date"
              value={due}
              disabled={pending}
              onChange={(e) => setDue(e.target.value)}
            />
          </FormField>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft}
              disabled={pending}
              onChange={(e) => setDraft(e.target.checked)}
            />
            Draft answers after create
          </label>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={pending}
            onClick={() => void handleCreate()}
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
