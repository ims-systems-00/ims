import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  X,
} from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { askConfirm } from "@/shared/components/confirm-store";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import { getCourseModuleFile, type LearnerChannel } from "../api/training";
import { openCourseCertificate } from "../lib/certificate";
import {
  useCompleteCourseMutation,
  useStartAttemptMutation,
  useSubmitAttemptMutation,
} from "../hooks/use-training";
import { MODULE_TYPE_META, plural } from "../lib/course-editor";
import { formatDate } from "../lib/training-display";
import type {
  MyTrainingAssignment,
  TrainingAttemptPaper,
  TrainingAttemptResult,
  TrainingCourseModule,
} from "../types";

type Step =
  | { kind: "launch" }
  | { kind: "module"; index: number }
  | { kind: "confirm" }
  | { kind: "check"; paper: TrainingAttemptPaper }
  | { kind: "result"; result: TrainingAttemptResult }
  | { kind: "completed" };

type CoursePlayerProps = {
  channel: LearnerChannel;
  assignment: MyTrainingAssignment;
  onExit: () => void;
};

/**
 * Takes one assigned course: launch → one module per screen → the scored
 * check (or a confirmation when the course has no assessment) → the result.
 * Questions arrive without answers; the server scores the paper.
 */
export function CoursePlayer({ channel, assignment, onExit }: CoursePlayerProps) {
  const content = assignment.content;
  const modules = content?.modules ?? [];
  const assessment = content?.assessment ?? null;
  const [step, setStep] = useState<Step>({ kind: "launch" });
  const startMutation = useStartAttemptMutation(channel);
  const completeMutation = useCompleteCourseMutation(channel);

  // Each screen starts at the top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  if (!content) {
    return (
      <PlayerFrame title={assignment.course} onExit={onExit}>
        <p className="text-sm text-muted-foreground">
          This course has no online content yet. Complete it with a certificate or by attending a
          session.
        </p>
      </PlayerFrame>
    );
  }

  async function startCheck() {
    try {
      const paper = await startMutation.mutateAsync(assignment.id);
      setStep({ kind: "check", paper });
    } catch (error) {
      notify.fromError(error, "Unable to start the assessment");
    }
  }

  function afterModules() {
    if (assessment) void startCheck();
    else setStep({ kind: "confirm" });
  }

  async function confirmComplete() {
    try {
      await completeMutation.mutateAsync(assignment.id);
      setStep({ kind: "completed" });
    } catch (error) {
      notify.fromError(error, "Unable to complete the course");
    }
  }

  const progressTotal = modules.length + 1;
  const progressAt =
    step.kind === "module"
      ? step.index + 1
      : step.kind === "check" || step.kind === "confirm"
        ? progressTotal
        : step.kind === "result" || step.kind === "completed"
          ? progressTotal
          : 0;

  return (
    <PlayerFrame
      title={content.title || assignment.course}
      onExit={onExit}
      progress={step.kind === "launch" ? null : progressAt / progressTotal}
      busy={step.kind === "check"}
    >
      {step.kind === "launch" ? (
        <LaunchStep
          assignment={assignment}
          onStart={() => (modules.length ? setStep({ kind: "module", index: 0 }) : afterModules())}
          onJumpToCheck={assignment.status === "failed" && assessment ? () => void startCheck() : undefined}
          starting={startMutation.isPending}
        />
      ) : null}

      {step.kind === "module" ? (
        <ModuleStep
          key={modules[step.index]!.id}
          channel={channel}
          assignmentId={assignment.id}
          module={modules[step.index]!}
          index={step.index}
          total={modules.length}
          last={step.index === modules.length - 1}
          hasAssessment={Boolean(assessment)}
          busy={startMutation.isPending}
          onBack={() =>
            setStep(step.index === 0 ? { kind: "launch" } : { kind: "module", index: step.index - 1 })
          }
          onNext={() =>
            step.index === modules.length - 1
              ? afterModules()
              : setStep({ kind: "module", index: step.index + 1 })
          }
        />
      ) : null}

      {step.kind === "confirm" ? (
        <ConfirmStep
          busy={completeMutation.isPending}
          onBack={() =>
            setStep(modules.length ? { kind: "module", index: modules.length - 1 } : { kind: "launch" })
          }
          onConfirm={() => void confirmComplete()}
        />
      ) : null}

      {step.kind === "check" ? (
        <CheckStep
          channel={channel}
          paper={step.paper}
          onDone={(result) => setStep({ kind: "result", result })}
        />
      ) : null}

      {step.kind === "result" ? (
        <ResultStep
          result={step.result}
          busy={startMutation.isPending}
          onReview={modules.length ? () => setStep({ kind: "module", index: 0 }) : undefined}
          onRetry={() => void startCheck()}
          onExit={onExit}
          onCertificate={() => void openCourseCertificate(channel, assignment.id)}
        />
      ) : null}

      {step.kind === "completed" ? (
        <div className="space-y-4">
          <OutcomeMark passed />
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Course completed</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Your training record for {assignment.course} has been written.
            </p>
          </div>
          <Button type="button" onClick={onExit}>
            Back to my training
          </Button>
        </div>
      ) : null}
    </PlayerFrame>
  );
}

/* ------------------------------------------------------------------ */

function PlayerFrame({
  title,
  onExit,
  progress = null,
  busy = false,
  children,
}: {
  title: string;
  onExit: () => void;
  progress?: number | null;
  busy?: boolean;
  children: React.ReactNode;
}) {
  async function exit() {
    if (busy) {
      const ok = await askConfirm({
        title: "Leave the assessment?",
        description:
          "Your answers on this screen are not kept. The attempt stays open; if it has a time limit, the clock keeps running.",
        confirmLabel: "Leave",
        tone: "warning",
      });
      if (!ok) return;
    }
    onExit();
  }

  return (
    <div className="mx-auto w-full max-w-3xl overflow-hidden rounded-xl border border-border-subtle bg-card">
      <div className="flex items-center gap-3 border-b border-border-subtle px-5 py-3">
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h1>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close course" onClick={() => void exit()}>
          <X className="size-4" />
        </Button>
      </div>
      {progress != null ? (
        <div
          className="h-0.5 bg-muted"
          role="progressbar"
          aria-label="Course progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <div
            className="h-full bg-primary motion-safe:transition-[width] motion-safe:duration-300"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      ) : null}
      <div className="px-5 py-6 sm:px-8">{children}</div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium tabular-nums">{value}</span>
    </div>
  );
}

function LaunchStep({
  assignment,
  onStart,
  onJumpToCheck,
  starting,
}: {
  assignment: MyTrainingAssignment;
  onStart: () => void;
  onJumpToCheck?: () => void;
  starting: boolean;
}) {
  const content = assignment.content!;
  const minutes = content.modules.reduce((sum, m) => sum + (m.minutes || 0), 0);
  const a = content.assessment;
  return (
    <div className="space-y-6">
      <div>
        <p className="ims-text-meta">Due {formatDate(assignment.due)}</p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">{content.title || assignment.course}</h2>
        {content.basis ? <p className="mt-1 text-sm text-muted-foreground">{content.basis}</p> : null}
      </div>

      {assignment.supportNote && assignment.status === "failed" ? (
        <div className="rounded-lg border border-border-subtle bg-muted/40 px-4 py-3 text-sm">
          <div className="font-medium">A note from your manager</div>
          <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground">{assignment.supportNote}</p>
        </div>
      ) : null}

      <div className="divide-y divide-border-subtle border-y border-border-subtle">
        <Fact label="Modules" value={content.modules.length ? String(content.modules.length) : "None"} />
        {minutes ? <Fact label="Time" value={`About ${plural(minutes, "minute")}`} /> : null}
        {a ? (
          <>
            <Fact label="Assessment" value={`${plural(a.count, "question")}, pass mark ${a.passMark}%`} />
            <Fact
              label="Attempts left"
              value={assignment.attemptsLeft == null ? String(a.attempts) : `${assignment.attemptsLeft} of ${a.attempts}`}
            />
            {a.timeLimitMin ? <Fact label="Time limit" value={plural(a.timeLimitMin, "minute")} /> : null}
          </>
        ) : (
          <Fact label="Assessment" value="None: you confirm you have worked through it" />
        )}
        {assignment.bestScore != null ? <Fact label="Your best score" value={`${assignment.bestScore}%`} /> : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {onJumpToCheck ? (
          <>
            <Button type="button" disabled={starting} onClick={onJumpToCheck}>
              {starting ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Try the assessment again
            </Button>
            {content.modules.length ? (
              <Button type="button" variant="outline" onClick={onStart}>
                Review the content first
              </Button>
            ) : null}
          </>
        ) : (
          <Button type="button" disabled={starting} onClick={onStart}>
            {starting ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {assignment.status === "in-progress" ? "Continue" : "Start course"}
            <ArrowRight className="size-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}

function ModuleStep({
  channel,
  assignmentId,
  module: m,
  index,
  total,
  last,
  hasAssessment,
  busy,
  onBack,
  onNext,
}: {
  channel: LearnerChannel;
  assignmentId: string;
  module: TrainingCourseModule;
  index: number;
  total: number;
  last: boolean;
  hasAssessment: boolean;
  busy: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [opening, setOpening] = useState(false);
  const checklist = m.type === "checklist" && m.items.length > 0;
  const allTicked = !checklist || m.items.every((_, i) => ticked.has(i));

  async function openFile() {
    // Opened before the request so pop-up blockers allow it.
    const win = window.open("", "_blank");
    setOpening(true);
    try {
      const file = await getCourseModuleFile(channel, assignmentId, m.id);
      if (win) win.location.href = file.url;
      else window.location.assign(file.url);
    } catch (error) {
      win?.close();
      notify.fromError(error, "Unable to open the file");
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="ims-text-meta">
          Module {index + 1} of {total} · {MODULE_TYPE_META[m.type].label}
          {m.minutes ? ` · ${plural(m.minutes, "minute")}` : ""}
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">{m.title}</h2>
      </div>

      {m.body ? (
        <div className="whitespace-pre-wrap text-[0.9375rem] leading-relaxed">{m.body}</div>
      ) : null}

      {m.fileId || m.url ? (
        <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
          {m.fileId ? (
            <div className="flex items-center gap-3 px-4 py-3">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-sm">{m.fileName || "Course file"}</span>
              <Button type="button" size="sm" variant="outline" disabled={opening} onClick={() => void openFile()}>
                {opening ? <Loader2 className="size-3.5 animate-spin" /> : null}
                Open
              </Button>
            </div>
          ) : null}
          {m.url ? (
            <div className="flex items-center gap-3 px-4 py-3">
              <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-sm">{m.url.replace(/^https?:\/\//, "")}</span>
              <Button asChild size="sm" variant="outline">
                <a href={m.url} target="_blank" rel="noopener noreferrer">
                  Open
                </a>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {checklist ? (
        <fieldset className="space-y-1">
          <legend className="ims-text-label mb-2">Confirm each point</legend>
          <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
            {m.items.map((item, i) => (
              <label key={i} className="flex cursor-pointer items-start gap-3 px-4 py-2.5 text-sm hover:bg-muted/40">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={ticked.has(i)}
                  onChange={() =>
                    setTicked((prev) => {
                      const next = new Set(prev);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      return next;
                    })
                  }
                />
                <span>{item}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-4">
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-3.5" /> Back
        </Button>
        <Button type="button" disabled={!allTicked || busy} onClick={onNext}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {last ? (hasAssessment ? "Go to the assessment" : "Finish") : "Next"}
          <ArrowRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function ConfirmStep({
  busy,
  onBack,
  onConfirm,
}: {
  busy: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Confirm you have completed it</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          This course has no assessment. Your confirmation is recorded as your training record.
        </p>
      </div>
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border-subtle px-4 py-3 text-sm">
        <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>I have read and understood the content of this course.</span>
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-4">
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-3.5" /> Back
        </Button>
        <Button type="button" disabled={!agreed || busy} onClick={onConfirm}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Complete course
        </Button>
      </div>
    </div>
  );
}

function useCountdown(startedAt: string, minutes: number): number | null {
  const end = useMemo(() => new Date(startedAt).getTime() + minutes * 60_000, [startedAt, minutes]);
  const [left, setLeft] = useState(() => (minutes ? Math.max(0, end - Date.now()) : null));
  useEffect(() => {
    if (!minutes) return;
    const t = window.setInterval(() => setLeft(Math.max(0, end - Date.now())), 1000);
    return () => window.clearInterval(t);
  }, [end, minutes]);
  return left;
}

function CheckStep({
  channel,
  paper,
  onDone,
}: {
  channel: LearnerChannel;
  paper: TrainingAttemptPaper;
  onDone: (result: TrainingAttemptResult) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const submitMutation = useSubmitAttemptMutation(channel);
  const left = useCountdown(paper.startedAt, paper.timeLimitMin);
  const answered = paper.paper.filter((q) => answers[q.id] != null).length;

  async function submit(auto = false) {
    if (!auto && answered < paper.paper.length) {
      const ok = await askConfirm({
        title: "Submit with unanswered questions?",
        description: `${plural(paper.paper.length - answered, "question")} unanswered. Unanswered questions are marked wrong.`,
        confirmLabel: "Submit",
        tone: "warning",
      });
      if (!ok) return;
    }
    try {
      const result = await submitMutation.mutateAsync({ attemptId: paper.attemptId, answers });
      onDone(result);
    } catch (error) {
      notify.fromError(error, "Unable to submit your answers");
    }
  }

  // Out of time: send what there is. The server scores it either way.
  const timeUp = left === 0;
  useEffect(() => {
    if (timeUp && !submitMutation.isPending && !submitMutation.isSuccess) void submit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeUp]);

  const mm = left == null ? null : Math.floor(left / 60_000);
  const ss = left == null ? null : Math.floor((left % 60_000) / 1000);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="ims-text-meta">
            Attempt {paper.n} of {paper.of} · pass mark {paper.passMark}%
          </p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">Assessment</h2>
        </div>
        {left != null ? (
          <div
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md border border-border-subtle px-2.5 py-1 text-sm tabular-nums",
              left < 60_000 && "border-destructive/40 text-destructive"
            )}
            aria-live={left < 60_000 ? "polite" : "off"}
          >
            <Clock className="size-3.5" />
            {mm}:{String(ss).padStart(2, "0")}
          </div>
        ) : null}
      </div>

      <ol className="space-y-6">
        {paper.paper.map((q, qi) => (
          <li key={q.id}>
            <fieldset>
              <legend className="text-[0.9375rem] font-medium">
                <span className="mr-1.5 tabular-nums text-muted-foreground">{qi + 1}.</span>
                {q.q}
              </legend>
              <div className="mt-2 divide-y divide-border-subtle rounded-lg border border-border-subtle">
                {q.opts.map((opt, oi) => {
                  const selected = answers[q.id] === oi;
                  return (
                    <label
                      key={oi}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 px-4 py-2.5 text-sm",
                        selected ? "bg-primary/5" : "hover:bg-muted/40"
                      )}
                    >
                      <input
                        type="radio"
                        className="mt-0.5"
                        name={`q-${q.id}`}
                        checked={selected}
                        onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: oi }))}
                      />
                      <span>{opt}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-4">
        <span className="text-sm text-muted-foreground tabular-nums">
          {answered} of {paper.paper.length} answered
        </span>
        <Button type="button" disabled={submitMutation.isPending} onClick={() => void submit()}>
          {submitMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Submit answers
        </Button>
      </div>
    </div>
  );
}

function OutcomeMark({ passed }: { passed: boolean }) {
  return (
    <div
      className={cn(
        "flex size-10 items-center justify-center rounded-full",
        passed ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
      )}
      aria-hidden
    >
      {passed ? <Check className="size-5" /> : <X className="size-5" />}
    </div>
  );
}

function ResultStep({
  result,
  busy,
  onReview,
  onRetry,
  onExit,
  onCertificate,
}: {
  result: TrainingAttemptResult;
  busy: boolean;
  onReview?: () => void;
  onRetry: () => void;
  onExit: () => void;
  onCertificate?: () => void;
}) {
  const canRetry = !result.passed && result.attemptsLeft > 0;
  const wrong = result.review.filter((r) => !r.correct);
  return (
    <div className="space-y-6">
      <OutcomeMark passed={result.passed} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">
          {result.passed ? "You passed" : "Not passed this time"}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {result.late
            ? "The time limit ran out before the answers were sent, so this attempt scored 0."
            : result.passed
              ? "Your training record has been written and your matrix is up to date."
              : canRetry
                ? `You have ${plural(result.attemptsLeft, "attempt")} left. Review the content and try again.`
                : "You have used every attempt. Your manager has been told and will be in touch to help."}
        </p>
      </div>

      <div className="divide-y divide-border-subtle border-y border-border-subtle">
        <Fact label="Your score" value={`${result.score}%`} />
        <Fact label="Pass mark" value={`${result.passMark}%`} />
        <Fact label="Correct" value={`${result.right} of ${result.total}`} />
      </div>

      {wrong.length ? (
        <div className="space-y-2">
          <h3 className="ims-text-label">To look at again</h3>
          <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
            {wrong.map((r) => (
              <li key={r.id} className="space-y-1 px-4 py-3 text-sm">
                <div className="font-medium">{r.q}</div>
                {r.answer ? (
                  <div className="text-muted-foreground">
                    Answer: <span className="text-foreground">{r.answer}</span>
                  </div>
                ) : null}
                {r.why ? <div className="text-muted-foreground">{r.why}</div> : null}
              </li>
            ))}
          </ul>
          {!wrong.some((r) => r.answer) ? (
            <p className="ims-text-meta">Answers are shown once you pass or have used every attempt.</p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2 border-t border-border-subtle pt-4">
        {canRetry ? (
          <>
            {onReview ? (
              <Button type="button" onClick={onReview}>
                Review the content
              </Button>
            ) : null}
            <Button type="button" variant={onReview ? "outline" : "default"} disabled={busy} onClick={onRetry}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Try again
            </Button>
            <Button type="button" variant="ghost" onClick={onExit}>
              Later
            </Button>
          </>
        ) : (
          <>
            <Button type="button" onClick={onExit}>
              Back to my training
            </Button>
            {result.passed && onCertificate ? (
              <Button type="button" variant="outline" onClick={onCertificate}>
                <FileText className="size-3.5" /> Certificate
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
