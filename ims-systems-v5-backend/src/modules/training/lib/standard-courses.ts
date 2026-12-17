/**
 * iMS OS standard course library (Training Courses, Phase 4).
 *
 * Written by iMS for awareness-level training. Each course links to the
 * official guidance (ICO, GOV.UK, HSE, NCSC) rather than copying it. An
 * organisation adopts a course: the iMS modules and questions are locked, the
 * organisation adds its own section, and may raise the pass mark but not lower
 * it. `matches` is the competency key in the training matrix, so adopting
 * attaches the course to the existing column.
 *
 * REVIEW GATE (decision 1, docs/development/training-courses.md §5): a course
 * is offered to organisations only once a competent person has reviewed it and
 * `review` is filled in below (name, role, date). Until then it is invisible,
 * except on a staging server with TRAINING_LIBRARY_PREVIEW=true (ignored in
 * production). Changing a reviewed course means raising its `version` and
 * reviewing it again. Export everything for review with
 * `npx tsx scripts/export-training-library.ts > library-review.md`.
 *
 * Ported from docs/handover/iMS-OS-Training-Courses/training/library/standard-courses.js.
 * Change from the handover: Health and safety awareness "Near misses matter"
 * was a video with no video; it is a toolbox talk until a video is produced.
 */
import type { TrainingModuleType } from "../types";

export type StandardCourseReview = {
  /** The competent person who reviewed the content. */
  reviewedBy: string;
  /** Their role or qualification, e.g. "CMIOSH, H&S consultant". */
  role: string;
  /** YYYY-MM-DD. */
  reviewedOn: string;
  notes?: string;
};

export type StandardCourseModule = {
  id: string;
  type: TrainingModuleType;
  title: string;
  minutes: number;
  body?: string;
  url?: string;
  items?: string[];
  /** The organisation replaces it with its own (its policy document): not locked. */
  orgEditable?: boolean;
};

export type StandardCourseQuestion = { id: string; q: string; opts: string[]; a: number; why: string };

export type StandardCourse = {
  key: string;
  /** Competency key in the training matrix this course attaches to. */
  matches: string;
  title: string;
  version: number;
  months: number;
  basis: string;
  standard: string;
  minutes: number;
  /** Shown before adopting: what the online course does not cover on its own. */
  practical?: string;
  modules: StandardCourseModule[];
  assessment: {
    passMark: number;
    attempts: number;
    shuffle: boolean;
    timeLimitMin: number;
    questions: StandardCourseQuestion[];
  };
  /** null = not yet reviewed: not offered to organisations. */
  review: StandardCourseReview | null;
};

const q = (id: string, text: string, opts: string[], a: number, why: string): StandardCourseQuestion => ({
  id,
  q: text,
  opts,
  a,
  why,
});

export const STANDARD_COURSES: readonly StandardCourse[] = [
  {
    key: 'std-gdpr', review: null, matches: 'gdpr', title: 'Data protection (UK GDPR) awareness', version: 1, months: 12,
    basis: 'UK GDPR art. 5, 32, 33 · ISO 27701', standard: 'UK GDPR', minutes: 20,
    modules: [
      { id: 'm1', type: 'slides', title: 'What counts as personal data', minutes: 5, body: 'Any information that identifies a living person, directly or with other information: names, emails, payroll numbers, CCTV images, accident reports. Special category data (health, ethnicity, union membership) needs extra care.' },
      { id: 'm2', type: 'slides', title: 'The principles in plain words', minutes: 6, body: 'Collect only what you need, use it only for the reason it was collected, keep it accurate, keep it no longer than needed, and keep it secure.' },
      { id: 'm3', type: 'toolbox-talk', title: 'Spotting and reporting a breach', minutes: 5, body: 'A wrong email recipient, a lost laptop or a list left on a printer can all be breaches. Report it to your manager the same day. The organisation may need to tell the ICO within 72 hours.' },
      { id: 'm4', type: 'link', title: 'ICO guide for organisations', url: 'https://ico.org.uk/for-organisations/', minutes: 4 },
    ],
    assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [
      q('g1', 'Which of these is personal data?', ['A machine serial number', 'An employee payroll number', 'A product price list'], 1, 'A payroll number identifies a living person.'),
      q('g2', 'You emailed a customer list to the wrong person. What do you do first?', ['Nothing if they did not reply', 'Report it to your manager the same day', 'Wait until the monthly meeting'], 1, 'Breaches may have to be reported to the ICO within 72 hours, so the clock starts when you notice.'),
      q('g3', 'How long should personal data be kept?', ['For ever, in case it is needed', 'No longer than needed for its purpose', 'Exactly 12 months'], 1, 'Storage limitation: keep it only as long as the purpose needs.'),
      q('g4', 'Which is special category data?', ['A home address', 'A health condition', 'A job title'], 1, 'Health data is special category and needs extra protection.'),
      q('g5', 'A caller says they are from the bank and asks for a colleague\'s details. You should:', ['Give them, it is the bank', 'Verify the request through a known channel before sharing anything', 'Give only the phone number'], 1, 'Verify identity through a channel you already trust.'),
      q('g6', 'Who is responsible for protecting personal data at work?', ['Only IT', 'Only the data protection lead', 'Everyone who handles it'], 2, 'Everyone handling personal data shares the responsibility.'),
    ] },
  },
  {
    key: 'std-fire', review: null, matches: 'fire', title: 'Fire safety and evacuation', version: 1, months: 12,
    basis: 'Regulatory Reform (Fire Safety) Order 2005 art. 21', standard: 'RRFSO', minutes: 18,
    modules: [
      { id: 'm1', type: 'slides', title: 'How fires start and spread', minutes: 5, body: 'Fire needs heat, fuel and oxygen. Hot work, electrical faults, rubbish build-up and blocked ventilation are the common causes in workshops.' },
      { id: 'm2', type: 'slides', title: 'Raising the alarm and getting out', minutes: 5, body: 'Raise the alarm at the nearest call point, leave by the nearest safe exit, do not stop for belongings, do not use lifts, and go straight to the assembly point.' },
      { id: 'm3', type: 'checklist', title: 'Know your site', minutes: 4, items: ['I know my nearest two exits', 'I know where the assembly point is', 'I know who the fire wardens are', 'I know where the call points are'] },
      { id: 'm4', type: 'link', title: 'Fire safety in the workplace (GOV.UK)', url: 'https://www.gov.uk/workplace-fire-safety-your-responsibilities', minutes: 4 },
    ],
    assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [
      q('f1', 'The fire alarm sounds. What do you do?', ['Finish the job first', 'Leave by the nearest safe exit and go to the assembly point', 'Collect your belongings then leave'], 1, 'Leave straight away by the nearest safe route.'),
      q('f2', 'Should you use a lift during a fire evacuation?', ['Yes, it is faster', 'No', 'Only from the top floor'], 1, 'Lifts can fail or fill with smoke.'),
      q('f3', 'Which three things does a fire need?', ['Heat, fuel and oxygen', 'Heat, water and oxygen', 'Fuel, smoke and light'], 0, 'Remove any one and the fire goes out.'),
      q('f4', 'A fire door is wedged open to help airflow. This is:', ['Fine in summer', 'Not acceptable: fire doors must close to stop smoke and fire spreading', 'Fine if a sign is on it'], 1, 'Fire doors only work when they can close.'),
      q('f5', 'Where do you go once outside?', ['The car park exit', 'The assembly point, and report to the warden', 'Home'], 1, 'The warden needs to know everyone is out.'),
      q('f6', 'Who may use a fire extinguisher?', ['Anyone, on any fire', 'Only people trained to, and only if it is safe and the way out is clear', 'Nobody'], 1, 'Your safety and a clear exit come first.'),
    ] },
  },
  {
    key: 'std-hs', review: null, matches: 'hs-awareness', title: 'Health and safety awareness', version: 1, months: 36,
    basis: 'HSWA 1974 s.2 and s.7 · ISO 45001 7.2 / 7.3', standard: 'ISO 45001', minutes: 25,
    modules: [
      { id: 'm1', type: 'slides', title: 'Duties at work', minutes: 6, body: 'The employer must provide a safe place of work, safe equipment, training and supervision. Employees must take reasonable care of themselves and others and co-operate with the employer.' },
      { id: 'm2', type: 'slides', title: 'Hazard and risk', minutes: 6, body: 'A hazard is something that can cause harm. Risk is how likely that harm is, and how bad. Risk assessments set the controls; follow them.' },
      { id: 'm3', type: 'toolbox-talk', title: 'Near misses matter', minutes: 5, body: 'Reporting near misses lets the team fix a problem before someone is hurt.' },
      { id: 'm4', type: 'link', title: 'HSE: health and safety made simple', url: 'https://www.hse.gov.uk/simple-health-safety/', minutes: 8 },
    ],
    assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [
      q('h1', 'A hazard is:', ['How likely harm is', 'Something that can cause harm', 'A type of PPE'], 1, 'Risk is the likelihood and severity; a hazard is the source.'),
      q('h2', 'Who must take reasonable care of their own safety and others at work?', ['Only managers', 'Every employee', 'Only the safety rep'], 1, 'HSWA s.7 puts this duty on every employee.'),
      q('h3', 'You nearly slip on oil but are not hurt. You should:', ['Say nothing', 'Report it as a near miss and make the area safe', 'Wait to see if it happens again'], 1, 'Near misses are early warnings.'),
      q('h4', 'Who decides the controls for a task?', ['Whoever is doing it that day', 'The risk assessment, which you must follow', 'The customer'], 1, 'Controls come from the risk assessment.'),
      q('h5', 'A guard is missing from a machine. You should:', ['Use it carefully', 'Not use it, isolate it if trained to, and report it', 'Fix it with tape'], 1, 'Never use equipment with missing guards.'),
      q('h6', 'PPE is:', ['The first control to use', 'The last line of defence after other controls', 'Optional'], 1, 'PPE comes last in the hierarchy of control.'),
    ] },
  },
  {
    key: 'std-mh', review: null, matches: 'manual-handling', title: 'Manual handling (theory)', version: 1, months: 36,
    basis: 'Manual Handling Operations Regulations 1992 reg 4', standard: 'MHOR', minutes: 15,
    practical: 'A practical observed by a competent person completes the course: record it on the checklist.',
    modules: [
      { id: 'm1', type: 'slides', title: 'Avoid, assess, reduce', minutes: 5, body: 'First avoid lifting if a hoist, trolley or forklift can do it. If not, assess the task, the load, the environment and the individual, then reduce the risk.' },
      { id: 'm2', type: 'slides', title: 'A good lift', minutes: 5, body: 'Plan the route, stable base, bend the knees, keep the load close, avoid twisting, lift smoothly, put down then adjust.' },
      { id: 'm3', type: 'checklist', title: 'Practical observation', minutes: 5, items: ['Planned route and checked weight', 'Kept load close to the waist', 'No twisting of the trunk', 'Set the load down before adjusting'] },
      { id: 'm4', type: 'link', title: 'HSE manual handling at work', url: 'https://www.hse.gov.uk/msd/manual-handling/', minutes: 0 },
    ],
    assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [
      q('mh1', 'What is the first step under the regulations?', ['Lift with a bent back', 'Avoid manual handling where reasonably practicable', 'Wear gloves'], 1, 'Avoid first, then assess and reduce.'),
      q('mh2', 'Where should the load be held?', ['At arm\'s length', 'Close to the waist', 'Above the shoulders'], 1, 'Close to the body reduces strain on the back.'),
      q('mh3', 'While carrying a load you should avoid:', ['Twisting your trunk', 'Looking ahead', 'Moving your feet'], 0, 'Turn with your feet, not your back.'),
      q('mh4', 'The letters TILE in an assessment stand for:', ['Task, Individual, Load, Environment', 'Time, Inspection, Lift, Exit', 'Tool, Item, Level, Effort'], 0, 'TILE covers the four areas to assess.'),
      q('mh5', 'The load is heavier than expected. You should:', ['Keep going', 'Put it down safely and get help or equipment', 'Drop it'], 1, 'Stop, set it down and get help.'),
    ] },
  },
  {
    key: 'std-coshh', review: null, matches: 'coshh', title: 'COSHH awareness', version: 1, months: 36,
    basis: 'COSHH Regulations 2002 reg 12 · GHS labelling', standard: 'COSHH', minutes: 18,
    modules: [
      { id: 'm1', type: 'slides', title: 'What is a hazardous substance', minutes: 5, body: 'Chemicals, fumes (including welding fume), dusts, mists and biological agents. The safety data sheet and the COSHH assessment tell you the controls.' },
      { id: 'm2', type: 'slides', title: 'Reading a label', minutes: 5, body: 'Hazard pictograms show the main danger: corrosive, flammable, toxic, health hazard, environment. Signal words are Danger or Warning.' },
      { id: 'm3', type: 'toolbox-talk', title: 'Controls in our workshop', minutes: 4, body: 'Local exhaust ventilation on, RPE face-fitted, gloves to the data sheet, lids back on, spills reported.' },
      { id: 'm4', type: 'link', title: 'HSE COSHH basics', url: 'https://www.hse.gov.uk/coshh/basics/', minutes: 4 },
    ],
    assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [
      q('c1', 'Where do you find the controls for a substance?', ['The supplier website advert', 'The safety data sheet and COSHH assessment', 'Ask a colleague'], 1, 'The SDS and COSHH assessment set the controls.'),
      q('c2', 'Welding fume is:', ['Harmless', 'A hazardous substance needing controls', 'Only a nuisance'], 1, 'Welding fume is a carcinogen and must be controlled.'),
      q('c3', 'Tight-fitting RPE only protects you if:', ['It is new', 'You have passed a face-fit test for that model', 'It is the right colour'], 1, 'A face-fit test proves the seal.'),
      q('c4', 'The LEV hood is not drawing air. You should:', ['Carry on', 'Stop the task and report it', 'Open a window'], 1, 'Without LEV the exposure is uncontrolled.'),
      q('c5', 'The signal word with the more severe hazard is:', ['Warning', 'Danger', 'Caution'], 1, 'Danger is used for the more severe hazard categories.'),
      q('c6', 'An unlabelled bottle is found on a bench. You should:', ['Smell it to identify it', 'Not use it and report it', 'Pour it away'], 1, 'Never use or dispose of unknown substances yourself.'),
    ] },
  },
  {
    key: 'std-infosec', review: null, matches: 'ig', title: 'Information security awareness', version: 1, months: 12,
    basis: 'ISO/IEC 27001:2022 A.6.3 · Cyber Essentials', standard: 'ISO 27001', minutes: 18,
    modules: [
      { id: 'm1', type: 'slides', title: 'Phishing', minutes: 6, body: 'Urgency, unexpected attachments, odd sender addresses and requests to change bank details are the signs. Report, do not click.' },
      { id: 'm2', type: 'slides', title: 'Passwords and MFA', minutes: 5, body: 'Use a long passphrase, never reuse it, never share it, and accept MFA prompts only when you started the sign-in.' },
      { id: 'm3', type: 'slides', title: 'Devices and clear desk', minutes: 4, body: 'Lock your screen when you step away, keep updates on, use only approved USB devices and clear papers away.' },
      { id: 'm4', type: 'link', title: 'NCSC Top tips for staff', url: 'https://www.ncsc.gov.uk/training/top-tips-for-staff-web/', minutes: 3 },
    ],
    assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [
      q('i1', 'An email from a supplier asks you to update their bank details urgently. You should:', ['Update them', 'Verify by phone using a number you already hold', 'Reply asking if it is real'], 1, 'Verify through a known channel, not the email itself.'),
      q('i2', 'You get an MFA prompt you did not start. You should:', ['Approve it', 'Deny it and report it', 'Ignore it'], 1, 'Someone may have your password.'),
      q('i3', 'A good password is:', ['Your pet\'s name', 'A long passphrase used only for one account', 'The same as your email password'], 1, 'Length and no reuse matter most.'),
      q('i4', 'Stepping away from your desk you should:', ['Leave the screen on', 'Lock your screen', 'Log off the network'], 1, 'Lock it every time.'),
      q('i5', 'You find a USB stick in the car park. You should:', ['Plug it in to find the owner', 'Hand it to IT without plugging it in', 'Keep it'], 1, 'Unknown USB devices can carry malware.'),
      q('i6', 'You should share your password with a colleague when asked.', ['Yes', 'No'], 1, 'Never share passwords.'),
    ] },
  },
  {
    key: 'std-iso9001', review: null, matches: 'pol-quality', title: 'Quality policy and ISO 9001 awareness', version: 1, months: 12,
    basis: 'ISO 9001:2015 5.2 / 7.3', standard: 'ISO 9001', minutes: 12,
    modules: [
      { id: 'm1', type: 'document', title: 'Our quality policy', minutes: 4, body: 'Read and acknowledge the organisation\'s quality policy. The organisation attaches its own policy document here.', orgEditable: true },
      { id: 'm2', type: 'slides', title: 'What ISO 9001 asks of you', minutes: 5, body: 'Work to the current procedure, record what you did, raise nonconformities, and suggest improvements.' },
      { id: 'm3', type: 'slides', title: 'Nonconformity and improvement', minutes: 3, body: 'A nonconformity is anything that does not meet a requirement. Raising it is how the system gets better.' },
    ],
    assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [
      q('q1', 'Quality is everyone\'s responsibility.', ['True', 'False'], 0, 'Every role contributes to quality.'),
      q('q2', 'You find a part that does not meet the drawing. You should:', ['Ship it anyway', 'Quarantine it and raise a nonconformity', 'Bin it quietly'], 1, 'Raise it so the cause can be fixed.'),
      q('q3', 'Which version of a procedure do you work to?', ['Whichever is printed nearby', 'The current controlled version', 'The one you remember'], 1, 'Only the controlled version is valid.'),
      q('q4', 'Why record what you did?', ['It is optional paperwork', 'It is evidence that the work met requirements', 'Only for audits'], 1, 'Records are evidence of conformity.'),
      q('q5', 'Suggesting a better way of working is:', ['Not your job', 'Part of continual improvement', 'Only for managers'], 1, 'Improvement ideas come from the people doing the work.'),
    ] },
  },
  {
    key: 'std-pol-hs', review: null, matches: 'pol-hs', title: 'Health and safety policy (read and understood)', version: 1, months: 12,
    basis: 'ISO 45001 5.2 / 7.3', standard: 'ISO 45001', minutes: 8,
    modules: [
      { id: 'm1', type: 'document', title: 'Our health and safety policy', minutes: 5, body: 'Read and acknowledge the signed policy. The organisation attaches its own policy document here.', orgEditable: true },
    ],
    assessment: { passMark: 80, attempts: 3, shuffle: false, timeLimitMin: 0, questions: [
      q('p1', 'Who is responsible for health and safety at work?', ['Only the H&S manager', 'Everyone', 'Only supervisors'], 1, 'Everyone has a part.'),
      q('p2', 'You must report hazards:', ['Only if someone is hurt', 'As soon as you notice them', 'At the annual review'], 1, 'Report straight away.'),
      q('p3', 'Where is the signed policy displayed?', ['It is not displayed', 'On the notice board and in iMS OS Documents', 'Only in the MD\'s office'], 1, 'Policies must be available to everyone.'),
    ] },
  },
];

/** Library release, shown with the library. */
export const LIBRARY_VERSION = "2026.12";

/** The courses an organisation may see and adopt: reviewed ones, or all on a preview server. */
export function availableCourses(
  library: readonly StandardCourse[],
  opts: { preview?: boolean } = {}
): StandardCourse[] {
  return library.filter((c) => c.review != null || opts.preview === true);
}
