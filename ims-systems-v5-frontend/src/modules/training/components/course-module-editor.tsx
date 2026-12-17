import { useState } from "react";
import { ArrowDown, ArrowUp, FileText, Lock, Paperclip, Trash2, X } from "lucide-react";
import { FileDropZone } from "@/modules/files";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { encodeTrainingFileId, openTrainingEvidence } from "../lib/file-id";
import { MODULE_TYPE_META } from "../lib/course-editor";
import { TRAINING_MODULE_TYPES, type TrainingCourseModule, type TrainingModuleType } from "../types";

type CourseModuleEditorProps = {
  module: TrainingCourseModule;
  index: number;
  count: number;
  disabled?: boolean;
  onChange: (patch: Partial<TrainingCourseModule>) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
};

const FILE_TYPES: Partial<Record<TrainingModuleType, string>> = {
  document: ".pdf,.doc,.docx",
  slides: ".pdf,.ppt,.pptx",
  "toolbox-talk": ".pdf,.doc,.docx",
  video: ".mp4,.webm,.mov",
};

export function CourseModuleEditor({
  module: m,
  index,
  count,
  disabled,
  onChange,
  onMove,
  onRemove,
}: CourseModuleEditorProps) {
  const [dropKey, setDropKey] = useState(0);
  const [attaching, setAttaching] = useState(false);
  const locked = m.locked;
  const off = disabled || locked;
  const accept = FILE_TYPES[m.type];
  const showBody = m.type !== "link" && m.type !== "video" && m.type !== "checklist";
  const showUrl = m.type === "link" || m.type === "video" || m.type === "document";

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-start gap-3">
        <span className="ims-text-meta w-5 shrink-0 pt-2 text-right tabular-nums">{index + 1}</span>
        <div className="grid flex-1 gap-3 sm:grid-cols-[150px_1fr_90px]">
          <FormField label="Type">
            <select
              className="ims-select ims-field"
              value={m.type}
              disabled={off}
              onChange={(e) => onChange({ type: e.target.value as TrainingModuleType })}
            >
              {TRAINING_MODULE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {MODULE_TYPE_META[t].label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Title">
            <input
              className="ims-field"
              value={m.title}
              disabled={off}
              maxLength={200}
              onChange={(e) => onChange({ title: e.target.value })}
            />
          </FormField>
          <FormField label="Minutes">
            <input
              type="number"
              min={0}
              max={600}
              className="ims-field"
              value={m.minutes}
              disabled={off}
              onChange={(e) => onChange({ minutes: Math.max(0, Number(e.target.value) || 0) })}
            />
          </FormField>
        </div>
        <div className="flex shrink-0 gap-0.5 pt-6">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Move up"
            disabled={disabled || index === 0}
            onClick={() => onMove(index - 1)}
          >
            <ArrowUp className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Move down"
            disabled={disabled || index === count - 1}
            onClick={() => onMove(index + 1)}
          >
            <ArrowDown className="size-3.5" />
          </Button>
          {locked ? (
            <span
              className="flex size-8 items-center justify-center text-muted-foreground"
              title="iMS standard content: it can't be changed or removed"
            >
              <Lock className="size-3.5" />
            </span>
          ) : (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Remove module"
              disabled={disabled}
              onClick={onRemove}
            >
              <Trash2 className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-3 pl-8">
        <p className="text-xs text-muted-foreground">
          {locked ? "iMS standard content. Add your own module for local rules and contacts." : MODULE_TYPE_META[m.type].hint}
        </p>

        {showBody ? (
          <FormField label="Text">
            <textarea
              className="ims-field min-h-[96px]"
              value={m.body}
              disabled={off}
              maxLength={20000}
              onChange={(e) => onChange({ body: e.target.value })}
            />
          </FormField>
        ) : null}

        {showUrl ? (
          <FormField label={m.type === "document" ? "Link (optional)" : "Link"}>
            <input
              className="ims-field"
              value={m.url}
              disabled={off}
              placeholder="https://"
              inputMode="url"
              onChange={(e) => onChange({ url: e.target.value })}
            />
          </FormField>
        ) : null}

        {m.type === "checklist" ? (
          <FormField label="Items (one per line)">
            <textarea
              className="ims-field min-h-[96px]"
              value={m.items.join("\n")}
              disabled={off}
              onChange={(e) => onChange({ items: e.target.value.split("\n") })}
              onBlur={(e) =>
                onChange({ items: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })
              }
            />
          </FormField>
        ) : null}

        {accept ? (
          m.fileId ? (
            <div className="flex items-center gap-2 rounded-lg border border-border-subtle px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left hover:underline"
                onClick={() => void openTrainingEvidence(m.fileId)}
              >
                {m.fileName || "Attached file"}
              </button>
              {!off ? (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Remove file"
                  onClick={() => onChange({ fileId: null, fileName: "" })}
                >
                  <X className="size-3.5" />
                </Button>
              ) : null}
            </div>
          ) : !off && attaching ? (
            <FileDropZone
              key={dropKey}
              path="training"
              multiple={false}
              accept={accept}
              onUploaded={(meta, file) => {
                onChange({ fileId: encodeTrainingFileId(meta), fileName: file.name || meta.Name });
                setDropKey((k) => k + 1);
                setAttaching(false);
              }}
            />
          ) : !off ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => setAttaching(true)}>
              <Paperclip className="size-3.5" /> Attach a file
            </Button>
          ) : null
        ) : null}
      </div>
    </div>
  );
}
