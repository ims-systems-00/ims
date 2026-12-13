// D1 · Training must not report compliance when nothing is required.
// Input: GET /api/v1/training/overview -> data

export function trainingStatus(o) {
  const notSetUp = !o.roles || !o.competencies;
  if (notSetUp) {
    return {
      state: 'not_set_up',
      headline: 'Not set up',
      detail: `${o.roles || 0} roles and ${o.competencies || 0} competencies. Add roles and the competencies each needs; people inherit them.`,
      compliantPeople: null,          // never show "18 fully compliant" here
      clause72: 'Not started',        // clause 7.2 cannot be Sustained with no requirements
      readinessPass: false
    };
  }
  const gaps = (o.gapsMissing || 0) + (o.gapsOver || 0);
  return {
    state: gaps ? 'gaps' : 'compliant',
    headline: gaps ? `${gaps} gaps` : 'Fully compliant',
    detail: `${o.compliantPeople} of ${o.peopleActive} people hold every competency their roles need.`,
    compliantPeople: o.compliantPeople,
    clause72: gaps ? 'At risk' : 'In place',
    readinessPass: !gaps
  };
}

/** The readiness check "competence requirements are defined per role" */
export function requirementsDefinedCheck(o) {
  return { id: 'roles-defined', pass: o.roles > 0 && o.competencies > 0, label: 'Competence requirements are defined per role', fix: 'Add roles and their competencies' };
}
