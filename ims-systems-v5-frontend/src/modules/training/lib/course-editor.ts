/**
 * Course content editor state (Training Courses). New modules and questions
 * start empty: nothing is prefilled, so nothing made-up can be published.
 */
import type {
  SaveCourseDraftInput,
  TrainingAssessment,
  TrainingCourseContent,
  TrainingCourseModule,
  TrainingCourseQuestion,
  TrainingModuleType,
} from "../types";

export type CourseEditorState = {
  title: string;
  basis: string;
  source: "org" | "library";
  modules: TrainingCourseModule[];
  assessment: TrainingAssessment | null;
};

export const MODULE_TYPE_META: Record<
  TrainingModuleType,
  { label: string; hint: string }
> = {
  slides: { label: "Slides", hint: "Short teaching text, or upload the slide deck." },
  document: { label: "Document", hint: "A policy or procedure to read: upload it, link it or paste the text." },
  video: { label: "Video", hint: "A video link (https) or an uploaded video file." },
  link: { label: "Link", hint: "Official guidance on another site, such as HSE or GOV.UK." },
  "toolbox-talk": { label: "Toolbox talk", hint: "A short talk to read or deliver on site." },
  checklist: { label: "Checklist", hint: "Points the learner confirms, one per line." },
};

export const ASSESSMENT_DEFAULTS = {
  passMark: 80,
  attempts: 3,
  shuffle: true,
  timeLimitMin: 0,
} as const;

function localId(prefix: "m" | "q"): string {
  const rnd =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 8)
      : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${rnd}`;
}

export function newModule(type: TrainingModuleType = "slides"): TrainingCourseModule {
  return {
    id: localId("m"),
    type,
    title: "",
    body: "",
    url: "",
    fileId: null,
    fileName: "",
    items: [],
    minutes: 0,
    locked: false,
    org: false,
  };
}

export function newQuestion(): TrainingCourseQuestion {
  return { id: localId("q"), q: "", opts: ["", ""], a: -1, why: "", locked: false };
}

export function newAssessment(): TrainingAssessment {
  return { ...ASSESSMENT_DEFAULTS, questions: [] };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Start from the draft, else the live version, else an empty course. */
export function editorStateFrom(
  content: TrainingCourseContent | null,
  fallback: { title: string; basis: string }
): CourseEditorState {
  if (!content) {
    return { title: fallback.title, basis: fallback.basis, source: "org", modules: [], assessment: null };
  }
  return {
    title: content.title || fallback.title,
    basis: content.basis,
    source: content.source,
    modules: clone(content.modules),
    assessment: content.assessment ? clone(content.assessment) : null,
  };
}

export function toDraftInput(s: CourseEditorState): SaveCourseDraftInput {
  return {
    title: s.title,
    basis: s.basis,
    modules: s.modules.map((m) => ({
      id: m.id,
      type: m.type,
      title: m.title,
      body: m.body,
      url: m.url,
      fileId: m.fileId,
      fileName: m.fileName,
      items: m.items,
      minutes: m.minutes,
    })),
    assessment: s.assessment
      ? {
          passMark: s.assessment.passMark,
          attempts: s.assessment.attempts,
          shuffle: s.assessment.shuffle,
          timeLimitMin: s.assessment.timeLimitMin,
          questions: s.assessment.questions.map((q) => ({
            id: q.id,
            q: q.q,
            opts: q.opts,
            a: q.a,
            why: q.why,
          })),
        }
      : null,
  };
}

export function sameEditorState(a: CourseEditorState, b: CourseEditorState): boolean {
  return JSON.stringify(toDraftInput(a)) === JSON.stringify(toDraftInput(b));
}

export function totalMinutes(modules: readonly { minutes: number }[]): number {
  return modules.reduce((sum, m) => sum + (m.minutes || 0), 0);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}
