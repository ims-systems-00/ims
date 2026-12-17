/**
 * Training Courses, Phase 4: print the iMS standard library as one Markdown
 * document for the competent-person review (decision 1). Every module,
 * question, correct answer and explanation is included, with a sign-off block
 * per course. Reads only the source file; touches no database.
 *
 *   npx tsx scripts/export-training-library.ts > library-review.md
 *
 * After review, fill in `review` for each approved course in
 * src/modules/training/lib/standard-courses.ts. Only then is it offered.
 */
import { validateContent, libraryContent } from "../src/modules/training/lib/course-rules";
import { LIBRARY_VERSION, STANDARD_COURSES } from "../src/modules/training/lib/standard-courses";

const lines: string[] = [];
const out = (s = "") => lines.push(s);
const letter = (i: number) => String.fromCharCode(65 + i);

out(`# iMS OS standard course library ${LIBRARY_VERSION}: content for review`);
out();
out("Each course below is offered to organisations only after a competent person has reviewed it.");
out("For each course, check the teaching text, the links, every question and its correct answer, and the explanation.");
out("Locked items cannot be changed by organisations; items marked *organisation supplies* are replaced by their own document.");
out();

for (const c of STANDARD_COURSES) {
  const problems = validateContent(libraryContent(c));
  out(`## ${c.title} (\`${c.key}\`, version ${c.version})`);
  out();
  out(`- Basis: ${c.basis}`);
  out(`- Standard: ${c.standard} · renew every ${c.months} months · about ${c.minutes} minutes`);
  out(`- Attaches to the matrix course with key \`${c.matches}\``);
  out(`- Assessment: ${c.assessment.questions.length} questions, pass mark ${c.assessment.passMark}%, ${c.assessment.attempts} attempts${c.assessment.shuffle ? ", shuffled" : ""}`);
  if (c.practical) out(`- Practical: ${c.practical}`);
  out(`- Current review: ${c.review ? `${c.review.reviewedBy} (${c.review.role}), ${c.review.reviewedOn}` : "**not reviewed**"}`);
  if (problems.length) out(`- **Content problems:** ${problems.join(" ")}`);
  out();
  out("### Modules");
  out();
  c.modules.forEach((m, i) => {
    out(`${i + 1}. **${m.title}** (${m.type}, ${m.minutes} min)${m.orgEditable ? " *organisation supplies*" : ""}`);
    if (m.body) out(`   ${m.body}`);
    if (m.url) out(`   Link: ${m.url}`);
    for (const item of m.items ?? []) out(`   - [ ] ${item}`);
  });
  out();
  out("### Questions");
  out();
  c.assessment.questions.forEach((q, i) => {
    out(`${i + 1}. ${q.q}`);
    q.opts.forEach((o, j) => out(`   - ${letter(j)}. ${o}${j === q.a ? " **(correct)**" : ""}`));
    out(`   - Explanation: ${q.why}`);
  });
  out();
  out("### Sign-off");
  out();
  out("- Approved as written / with the changes noted: ________");
  out("- Reviewed by (name, role or qualification): ________");
  out("- Date: ________");
  out();
}

process.stdout.write(lines.join("\n") + "\n");
