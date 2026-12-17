import type { OutcomeTone } from "@/shared/components/action-outcome/outcome-store";

/**
 * What each action says (release 4 Dec 2026, L20 / N2). Typed port of ACTIONS
 * in ims-os-kit/fixes/confirm.js.
 *
 * confirm: asked BEFORE saving, only for actions that are hard to undo or that
 *          other people see.
 * done:    the success confirmation. {placeholders} are filled from the
 *          record passed in and the saved record.
 * outcome: major actions only. Instead of a toast, a popup plays a short
 *          animation and lists what the action actually did (copy checked
 *          against what the server does). A line is left out when any of its
 *          {placeholders} has no value; `{?flag}` adds nothing but keeps the
 *          line only when `flag` is truthy.
 */
export type OutcomeSpec = {
  tone: OutcomeTone;
  eyebrow: string;
  points: readonly string[];
  /** Confetti as it opens: the big finishes only. */
  confetti?: boolean;
  /**
   * Explain once per browser session, then fall back to the toast. For
   * actions done many times in a row (adding audit findings).
   */
  once?: boolean;
};

export type ActionSpec = {
  confirm?: string;
  /** Confirm button label in the in-app confirm ("Escalate", "Mark mitigated"). */
  confirmLabel?: string;
  /** Confirm look: warning (default) or danger. */
  confirmTone?: "warning" | "danger" | "default";
  done: string;
  outcome?: OutcomeSpec;
  /** The page whose tiles show the effect (N2: go there and highlight). */
  page?: string;
  /** `data-metric` keys this action can move. */
  metrics?: readonly string[];
  /** Raise animation (N3). */
  anim?: "risk" | "incident";
};

const RISK_TILES = ["risks.total", "risks.open", "risks.escalated", "risks.mitigated", "risks.accepted"] as const;
const INCIDENT_TILES = ["incidents.total", "incidents.open", "incidents.escalated", "incidents.resolved"] as const;
const AUDIT_TILES = ["audits.total", "audits.scheduled", "audits.upcoming", "audits.overdue", "audits.needsDate", "audits.completed"] as const;
const REVIEW_TILES = ["reviews.total", "reviews.scheduled", "reviews.upcoming", "reviews.overdue", "reviews.needsDate", "reviews.completed"] as const;
const OFI_TILES = ["ofi.total", "ofi.pending", "ofi.inProgress", "ofi.implemented"] as const;

export const ACTIONS = {
  "risk.raise": {
    done: "Risk {ref} raised",
    page: "/risks",
    metrics: RISK_TILES,
    anim: "risk",
    outcome: {
      tone: "raise",
      eyebrow: "Risk raised",
      points: [
        "Added to your risk register as {ref}",
        "Scored {score} ({band}) and counted as an open risk until it is mitigated or accepted",
        "{?owner}The risk owner was notified that it is theirs",
        "{?next}Next review is due {next}",
        "Logged in the risk's activity history",
      ],
    },
  },
  "risk.update": { done: "Risk {ref} updated", page: "/risks", metrics: RISK_TILES },
  "risk.review": {
    done: "Risk {ref} reviewed",
    page: "/risks",
    metrics: RISK_TILES,
    outcome: {
      tone: "success",
      eyebrow: "Review recorded",
      points: [
        "Marked as reviewed today, with your name",
        "Next review is due {next}",
        "{?wasOverdue}It is no longer overdue",
        "Logged in the risk's activity history",
      ],
    },
  },
  "risk.close": {
    confirm: "Mark risk {ref} as mitigated? It moves to mitigated risks and stops counting as open.",
    confirmLabel: "Mark mitigated",
    done: "Risk {ref} mitigated",
    page: "/risks",
    metrics: RISK_TILES,
    outcome: {
      tone: "success",
      eyebrow: "Risk mitigated",
      confetti: true,
      points: [
        "Status set to Mitigated, signed with your name and today's date",
        "Your mitigation notes were saved as the record of what was done",
        "It no longer counts as an open risk",
        "Everyone in your organisation was notified",
        "The risk is now locked: it can be viewed but not edited",
      ],
    },
  },
  "risk.accept": {
    confirm: "Accept risk {ref}? It is recorded as a risk you have decided to live with.",
    confirmLabel: "Accept risk",
    done: "Risk {ref} accepted",
    page: "/risks",
    metrics: RISK_TILES,
    outcome: {
      tone: "success",
      eyebrow: "Risk accepted",
      points: [
        "Recorded as accepted, with your name and today's date",
        "Your rationale was saved as the reason for the decision",
        "It no longer counts as an open risk",
        "It stays on the register and is still reviewed on schedule",
      ],
    },
  },
  "risk.escalate": {
    confirm: "Escalate risk {ref}? Everyone in your organisation is alerted.",
    confirmLabel: "Escalate",
    done: "Risk {ref} escalated",
    page: "/risks",
    metrics: RISK_TILES,
    outcome: {
      tone: "escalate",
      eyebrow: "Risk escalated",
      points: [
        "Flagged as escalated on the risk register",
        "Everyone in your organisation got a pop-up alert",
        "It now shows under Escalated instead of Open",
        "Logged in the risk's activity history",
      ],
    },
  },
  "risk.nudge": {
    done: "Owner nudged",
    outcome: {
      tone: "notify",
      eyebrow: "Owner nudged",
      points: [
        "The risk owner got a pop-up reminder to look at {ref}",
        "You can nudge again in 24 hours",
        "Logged in the risk's activity history",
      ],
    },
  },
  "risk.delete": {
    done: "Risk {ref} deleted",
    page: "/risks",
    metrics: RISK_TILES,
    outcome: {
      tone: "remove",
      eyebrow: "Risk deleted",
      points: [
        "{ref} was removed from your risk register",
        "Tasks raised from this risk were removed too",
        "Its links to compliance controls were cleared",
        "It no longer appears in your counts or reports",
      ],
    },
  },
  "incident.raise": {
    done: "Incident {ref} reported",
    page: "/incidents",
    metrics: INCIDENT_TILES,
    anim: "incident",
    outcome: {
      tone: "alert",
      eyebrow: "Incident reported",
      points: [
        "Logged on your incident register as {ref}",
        "Priority set to {priority}",
        "{?owner}The incident owner was notified that it is theirs",
        "Time to resolve is now being measured from when it was raised",
        "Logged in the incident's activity history",
      ],
    },
  },
  "incident.update": { done: "Incident {ref} updated", page: "/incidents", metrics: INCIDENT_TILES },
  "incident.investigate": {
    done: "Investigation started on {ref}",
    page: "/incidents",
    metrics: INCIDENT_TILES,
    outcome: {
      tone: "progress",
      eyebrow: "Investigation started",
      points: [
        "Investigation status set to In progress",
        "Recorded with your name in the incident's activity history",
        "Next: record the root cause and actions, then resolve the incident",
      ],
    },
  },
  "incident.escalate": {
    confirm: "Escalate incident {ref}? Everyone in your organisation is alerted.",
    confirmLabel: "Escalate",
    done: "Incident {ref} escalated",
    page: "/incidents",
    metrics: INCIDENT_TILES,
    outcome: {
      tone: "escalate",
      eyebrow: "Incident escalated",
      points: [
        "Flagged as escalated on the incident register",
        "Everyone in your organisation got a pop-up alert",
        "Logged in the incident's activity history",
      ],
    },
  },
  "incident.nudge": {
    done: "Owner nudged",
    outcome: {
      tone: "notify",
      eyebrow: "Owner nudged",
      points: [
        "The incident owner got a pop-up reminder to look at {ref}",
        "You can nudge again in 24 hours",
        "Logged in the incident's activity history",
      ],
    },
  },
  "incident.close": {
    confirm: "Resolve incident {ref}? Make sure the root cause and actions are recorded first.",
    confirmLabel: "Resolve incident",
    done: "Incident {ref} resolved",
    page: "/incidents",
    metrics: INCIDENT_TILES,
    outcome: {
      tone: "success",
      eyebrow: "Incident resolved",
      confetti: true,
      points: [
        "Status set to Resolved, signed with your name and the time",
        "Your resolution notes were saved as the record of what was done",
        "Resolved {duration} after it was raised",
        "Everyone in your organisation was notified",
        "The incident is now locked: it can't be edited or deleted",
      ],
    },
  },
  "incident.delete": {
    done: "Incident {ref} deleted",
    page: "/incidents",
    metrics: INCIDENT_TILES,
    outcome: {
      tone: "remove",
      eyebrow: "Incident deleted",
      points: [
        "{ref} was removed from your incident register",
        "Tasks raised from this incident were removed too",
        "Its links to compliance controls were cleared",
        "It no longer appears in your counts or reports",
      ],
    },
  },
  "inventory.asset.create": {
    done: "{tag} added to the register",
    page: "/inventory",
    outcome: {
      tone: "raise",
      eyebrow: "Asset added",
      points: [
        "Added to your asset register as {tag}",
        "It starts at the {stage} stage",
        "The checks required for {category} now show on the inspection schedule",
        "Print its label from Labels so anyone can scan it",
      ],
    },
  },
  "inventory.check": {
    done: "{title} recorded{next}",
    page: "/inventory",
    outcome: {
      tone: "success",
      eyebrow: "Check recorded",
      once: true,
      points: [
        "{title} recorded as {result} on {date}, by {by}",
        "{?backInService}It passed after quarantine, so {tag} is back in service",
        "Next {title} is due {nextDate}",
        "{?conditional}Passed with observations: follow them up before the next check",
        "{?certificate}The certificate was filed in your document library",
        "Your admins were notified",
        "Added to the asset's history",
      ],
    },
  },
  "inventory.check.fail": {
    done: "{title} failed: {tag} quarantined",
    page: "/inventory",
    outcome: {
      tone: "escalate",
      eyebrow: "Check failed",
      points: [
        "{tag} was quarantined: it is marked unsafe to use",
        "{?ncr}A non-conformity was raised in Incidents so the failure is followed up",
        "Check whether results produced with it since its last pass are still valid (ISO 9001 7.1.5.2)",
        "Your admins were notified",
        "It goes back into service once it passes a check",
      ],
    },
  },
  "inventory.fault": {
    done: "Fault reported on {tag}",
    page: "/inventory",
    outcome: {
      tone: "escalate",
      eyebrow: "Fault reported",
      points: [
        "{tag} was moved to Under maintenance",
        "{?ncr}A non-conformity was raised in Incidents so the fault is followed up",
        "Your fault note was added to the asset's history",
        "Move it back to In service once it is fixed",
      ],
    },
  },
  "inventory.stage": {
    done: "{tag} moved to {stage}",
    page: "/inventory",
    outcome: {
      tone: "progress",
      eyebrow: "Stage changed",
      once: true,
      points: [
        "{tag} moved from {from} to {stage}",
        "{?reason}Reason recorded: {reason}",
        "Added to the asset's history",
      ],
    },
  },
  "inventory.stage.service": {
    done: "{tag} is in service",
    page: "/inventory",
    outcome: {
      tone: "success",
      eyebrow: "In service",
      points: [
        "{tag} moved from {from} to In service",
        "It is OK to use while its checks are in date",
        "{?reason}Reason recorded: {reason}",
        "Added to the asset's history",
      ],
    },
  },
  "inventory.quarantine": {
    confirm: "Quarantine {tag}? It is marked unsafe to use until it passes a check.",
    confirmLabel: "Quarantine",
    done: "{tag} quarantined",
    page: "/inventory",
    outcome: {
      tone: "escalate",
      eyebrow: "Quarantined",
      points: [
        "{tag} is marked unsafe to use",
        "{?reason}Reason recorded: {reason}",
        "It goes back into service once it passes a check",
        "Added to the asset's history",
      ],
    },
  },
  "inventory.retire": {
    confirm: "Retire {tag}? It is taken out of use, with a disposal record.",
    confirmLabel: "Retire",
    done: "{tag} retired",
    page: "/inventory",
    outcome: {
      tone: "remove",
      eyebrow: "Retired",
      points: [
        "{tag} was taken out of use",
        "A disposal record was kept: {kept}",
        "You can still dispose of it, or bring it back into service",
        "Added to the asset's history",
      ],
    },
  },
  "inventory.dispose": {
    confirm: "Dispose of {tag}? This is final: it leaves the register for good.",
    confirmLabel: "Dispose",
    confirmTone: "danger",
    done: "{tag} disposed",
    page: "/inventory",
    outcome: {
      tone: "remove",
      eyebrow: "Disposed",
      points: [
        "{tag} was disposed of via {route}",
        "A disposal record was kept: {kept}",
        "It left the active register, and its label no longer scans",
        "This is final: a disposed asset can't be moved again",
      ],
    },
  },
  "inventory.stock.create": {
    done: "{name} added to stock",
    page: "/inventory",
    outcome: {
      tone: "raise",
      eyebrow: "Stock item added",
      points: [
        "{code} {name} was added to your stock list",
        "Starting quantity {qty}, minimum {min}",
        "When stock drops to the minimum, a reorder task is created for you automatically",
      ],
    },
  },
  "inventory.stock.move": { done: "Stock movement recorded" },
  "inventory.stock.update": { done: "{code} updated" },
  "inventory.stock.low": {
    done: "{name} is low: reorder task created",
    page: "/inventory",
    outcome: {
      tone: "alert",
      eyebrow: "Stock is low",
      points: [
        "Your movement was recorded",
        "On hand is now {qty}, at or below the minimum of {min}",
        "A reorder task was created in Tasks so someone buys more",
      ],
    },
  },
  "training.session": {
    done: "{title} booked for {count}",
    page: "/training",
    outcome: {
      tone: "raise",
      eyebrow: "Session booked",
      points: [
        "Booked on {date} as a planned session",
        "{?attendees}{attendees} with an account were notified in the app",
        "Use Send invitations to email everyone a calendar invite with Accept and Decline links",
        "When you complete it, a training record is written for each attendee",
      ],
    },
  },
  "training.session.update": { done: "Session updated" },
  "training.session.invite": {
    done: "Invitations sent",
    outcome: {
      tone: "notify",
      eyebrow: "Invitations sent",
      points: [
        "{sent} emailed a calendar invite with Accept and Decline links",
        "{noEmail} skipped: no email address on file",
        "{failed} could not be sent. Try again in a moment",
        "Replies show on the session as people answer",
      ],
    },
  },
  "training.session.complete": {
    confirm: "Complete this session? Pass records are written for every attendee.",
    confirmLabel: "Complete session",
    done: "Session completed. Pass records written",
    page: "/training",
    outcome: {
      tone: "success",
      eyebrow: "Session completed",
      confetti: true,
      points: [
        "{records} written, dated the day of the session",
        "{absent} noted as did not attend",
        "Each record waits for verification by someone other than you",
        "Everyone's training matrix and history were updated",
        "The session is now marked Completed",
      ],
    },
  },
  "training.session.cancel": {
    done: "Session cancelled",
    outcome: {
      tone: "remove",
      eyebrow: "Session cancelled",
      points: [
        "{title} on {date} is marked Cancelled",
        "{?reason}Reason recorded: {reason}",
        "Each attendee's training history notes the cancellation",
        "No training records were written",
      ],
    },
  },
  "training.result": {
    done: "{name}: {title} recorded",
    page: "/training",
    outcome: {
      tone: "success",
      eyebrow: "Result recorded",
      once: true,
      points: [
        "{title}: {result} recorded for {name}, dated {date}",
        "{?competent}Their matrix cell turns green: they count as competent",
        "{?failed}They still count as not competent until a pass is recorded",
        "{?needsVerify}It waits for verification by someone other than you",
        "{?verified}Verified by the person you chose",
        "{?account}{name} was notified",
        "Added to their training history",
      ],
    },
  },
  "training.verify": {
    done: "Result verified",
    outcome: {
      tone: "success",
      eyebrow: "Result verified",
      once: true,
      points: [
        "Signed off with your name and the time",
        "It no longer shows as awaiting verification",
        "Added to their training history",
      ],
    },
  },
  "training.exempt": {
    done: "Marked N/A: {title} for {name}",
    outcome: {
      tone: "progress",
      eyebrow: "Marked not applicable",
      once: true,
      points: [
        "{name} no longer needs {title}",
        "Your reason was recorded, ready for when an auditor asks",
        "It no longer shows as a gap in the matrix",
        "You can restore the requirement at any time",
      ],
    },
  },
  "training.person.add": {
    done: "{name} added",
    page: "/training",
    outcome: {
      tone: "raise",
      eyebrow: "Person added",
      points: [
        "{name} was added to the training matrix",
        "{?roles}Their required courses come from {roles}",
        "Any missing training shows as a gap straight away",
      ],
    },
  },
  "training.person.external": {
    done: "{name} added",
    page: "/training",
    outcome: {
      tone: "raise",
      eyebrow: "External person added",
      points: [
        "{name}{company} was added as an external person",
        "Their training can be recorded like anyone else's",
        "Next: give them roles so their required courses show",
      ],
    },
  },
  "training.person.leaver": {
    done: "{name} marked as a leaver",
    page: "/training",
    outcome: {
      tone: "remove",
      eyebrow: "Marked as leaver",
      points: [
        "Status set to Leaver from {date}",
        "They are taken out of the training matrix, so they no longer count as gaps",
        "Their training records are kept for audits",
        "Added to their training history",
      ],
    },
  },
  "training.course.create": {
    done: "{name} created",
    outcome: {
      tone: "raise",
      eyebrow: "Course created",
      points: [
        "{name} was added to your course catalogue",
        "{validity}",
        "Evidence needed: {evidence}",
        "Next: add it to a role to make it required for the people in that role",
      ],
    },
  },
  "training.course.publish": {
    confirm: "Publish version {version} of {name}? Edits after this start a new draft.",
    confirmLabel: "Publish",
    confirmTone: "default",
    done: "{name}: version {version} published",
    outcome: {
      tone: "success",
      eyebrow: "Course published",
      points: [
        "Version {version} of {name} is now the live course content",
        "{modules} to work through",
        "{?minutes}About {minutes} in total",
        "{?assessment}{assessment}, scored on the server: answers never reach the browser",
        "{?previous}Version {previous} is kept, so results already earned on it keep their meaning",
        "Further edits start a new draft; the live version doesn't change until you publish again",
      ],
    },
  },
  "training.library.adopt": {
    confirm: "Adopt {name} and publish it on {course}? The iMS content stays locked; you can add your own modules later.",
    confirmLabel: "Adopt and publish",
    confirmTone: "default",
    done: "{name} adopted",
    outcome: {
      tone: "success",
      eyebrow: "Standard course adopted",
      points: [
        "Published as version {version} of {course}: learners take it from now on",
        "{?created}{course} was added to your course catalogue: add it to a role to make it required",
        "{modules}, pass mark {passMark}%",
        "{?own}{own} of your own added after the iMS content",
        "The iMS modules and questions are locked; edit the course to add local rules or raise the pass mark",
        "Assign it from Assignments, or let auto-assign pick it up for the people whose role needs it",
      ],
    },
  },
  "training.library.update": {
    confirm: "Update {name} to library version {version}? The iMS content is replaced with the new version; your own modules, questions and pass mark are kept.",
    confirmLabel: "Update course",
    confirmTone: "default",
    done: "{name} updated to library version {version}",
    outcome: {
      tone: "success",
      eyebrow: "Standard course updated",
      points: [
        "{course} now runs library version {version}",
        "It was on library version {from}",
        "Your own modules, questions and pass mark were kept",
        "{?previous}Course version {previous} is kept, so results already earned on it keep their meaning",
      ],
    },
  },
  "training.assign": {
    done: "{name} assigned to {created}",
    outcome: {
      tone: "raise",
      eyebrow: "Course assigned",
      points: [
        "{name} assigned to {created}, due {due}",
        "{skipped} skipped: they already have it open",
        "{?course}It is an online course: they take it from My training, or from their self-service link",
        "{?evidence}There is no published content yet: they complete it with a certificate or by attending a session",
        "{notified} with an account were notified in the app",
        "A pass writes the training record and updates the matrix",
      ],
    },
  },
  "training.assign.auto": {
    confirm: "Assign courses now to everyone with a gap, a renewal coming up or an induction to finish? Nobody gets the same course twice.",
    confirmLabel: "Run auto-assign",
    confirmTone: "default",
    done: "{created} assigned",
    outcome: {
      tone: "raise",
      eyebrow: "Auto-assign ran",
      points: [
        "{made} assigned from the training matrix",
        "{role} for training their role requires",
        "{renewal} for renewals, due on the expiry date",
        "{newStarter} for new starters, due at the end of the induction window",
        "{?none}Nobody needed a new assignment: everyone with a gap already has one open",
        "People with an account were told in the app when there is an online course to take",
        "Without published content, a gap is closed by a certificate or a session",
      ],
    },
  },
  "training.assign.cancel": {
    confirm: "Cancel {name} for {person}? It leaves their list. Records already earned are kept.",
    confirmLabel: "Cancel assignment",
    confirmTone: "danger",
    done: "Assignment cancelled",
  },
  "training.assign.attempt": {
    done: "{person} has another attempt",
    outcome: {
      tone: "notify",
      eyebrow: "Another attempt given",
      points: [
        "{person} can take {name} again",
        "Your note on the support given is kept with the assignment",
        "If they have an account, they were told in the app",
      ],
    },
  },
  "training.assign.due": { done: "Due date changed to {due}" },
  "training.course.archive": {
    confirm: "Archive {name}? It leaves the matrix and roles; records are kept.",
    confirmLabel: "Archive course",
    done: "{name} archived",
    outcome: {
      tone: "remove",
      eyebrow: "Course archived",
      points: [
        "{name} left the training matrix",
        "It was taken off every role that required it",
        "Existing training records for it were kept",
      ],
    },
  },
  "training.role.create": {
    done: "Role {name} created",
    outcome: {
      tone: "raise",
      eyebrow: "Role created",
      points: [
        "{name} was added to your training roles",
        "{mandatory} required and {desirable} desirable",
        "Next: give people this role and its required courses show in their matrix",
      ],
    },
  },
  "training.role.remove": {
    confirm: "Remove role {name}? It is taken off everyone who has it. Their training records are kept.",
    confirmLabel: "Remove role",
    confirmTone: "danger",
    done: "Role {name} removed",
    outcome: {
      tone: "remove",
      eyebrow: "Role removed",
      points: [
        "{name} was removed from your training roles",
        "{holders} lost the role, and it is noted in their history",
        "Courses only that role required no longer show as gaps for them",
        "Their training records were kept",
      ],
    },
  },
  "audit.schedule": {
    done: "Audit {ref} scheduled",
    page: "/audits/internal",
    metrics: AUDIT_TILES,
    outcome: {
      tone: "raise",
      eyebrow: "Audit scheduled",
      points: [
        "Added to your audit schedule as {ref}",
        "{?repeats}Set to repeat {interval}: {count} audits were scheduled in one go, one for each date",
        "The auditor was notified",
        "Added to the calendar on {date}",
        "It shows as Scheduled until it is completed",
      ],
    },
  },
  "audit.update": { done: "Audit {ref} updated", page: "/audits/internal", metrics: AUDIT_TILES },
  "audit.complete": {
    confirm: "Complete audit {ref}? Findings are locked and actions are raised for each one.",
    confirmLabel: "Complete audit",
    done: "Audit {ref} completed",
    page: "/audits/internal",
    metrics: AUDIT_TILES,
    outcome: {
      tone: "success",
      eyebrow: "Audit completed",
      confetti: true,
      points: [
        "Marked Completed, signed with your name and the time",
        "{ncCount} {ncNoun} raised on the incident register, owned by the auditor",
        "{riskCount} {riskNoun} added to the risk register, owned by the auditor",
        "{ofiCount} {ofiNoun} added to Improvements",
        "{?noFindings}No findings were recorded, so nothing was raised elsewhere",
        "The auditor and the person who scheduled it were notified",
        "Findings are now locked and can't be changed",
      ],
    },
  },
  "audit.delete": {
    done: "Audit {ref} deleted",
    page: "/audits/internal",
    metrics: AUDIT_TILES,
    outcome: {
      tone: "remove",
      eyebrow: "Audit deleted",
      points: [
        "{ref} was removed from your audit schedule",
        "Its calendar entry was removed",
        "Tasks raised from this audit were removed too",
      ],
    },
  },
  "audit.finding.nc": {
    done: "Non-conformity recorded",
    outcome: {
      tone: "raise",
      eyebrow: "Finding recorded",
      once: true,
      points: [
        "Added to the findings of {ref}",
        "{?clause}Linked to clause {clause}",
        "When you complete the audit, it is raised as an incident owned by the auditor",
        "Until then you can still remove it",
      ],
    },
  },
  "audit.finding.risk": {
    done: "Audit risk recorded",
    outcome: {
      tone: "raise",
      eyebrow: "Risk recorded",
      once: true,
      points: [
        "Added to the findings of {ref}",
        "When you complete the audit, it is added to the risk register with this score, owned by the auditor",
        "Until then you can still remove it",
      ],
    },
  },
  "audit.finding.ofi": {
    done: "Improvement opportunity recorded",
    outcome: {
      tone: "raise",
      eyebrow: "Opportunity recorded",
      once: true,
      points: [
        "Added to the findings of {ref}",
        "When you complete the audit, it is added to Improvements so someone can act on it",
        "Until then you can still remove it",
      ],
    },
  },
  "audit.finding.close": {
    done: "Non-conformity closed",
    outcome: {
      tone: "success",
      eyebrow: "Finding closed",
      points: [
        "The non-conformity on {ref} is marked Closed, signed with your name and today's date",
        "Your closure note is kept as the evidence of the corrective action",
        "{?completed}The incident raised from it when the audit was completed stays as it is: resolve it there",
        "You can reopen it if the fix does not hold",
      ],
    },
  },
  "audit.finding.reopen": {
    confirm: "Reopen this non-conformity on {ref}?",
    confirmLabel: "Reopen",
    done: "Non-conformity reopened",
    outcome: {
      tone: "progress",
      eyebrow: "Finding reopened",
      points: [
        "The non-conformity on {ref} is open again",
        "{?due}It shows as overdue again if its due date has passed",
        "The earlier closure note is kept for the record",
      ],
    },
  },
  "audit.report": {
    done: "Audit report sent to {name}",
    outcome: {
      tone: "notify",
      eyebrow: "Report sent",
      points: [
        "A PDF of the {ref} audit report was emailed to {email}",
        "{?files}The files attached to the audit went with it",
        "It can take a minute or two to arrive",
      ],
    },
  },
  "review.schedule": {
    done: "Management review scheduled",
    page: "/management-reviews",
    metrics: REVIEW_TILES,
    outcome: {
      tone: "raise",
      eyebrow: "Review scheduled",
      points: [
        "Added to your management review schedule as {ref}",
        "{?repeats}Set to repeat {interval}: {count} meetings were scheduled in one go",
        "{attendees} notified, with one message for the whole series",
        "Added to the calendar on {date}",
        "Agenda, minutes and attendees can be added until it is completed",
      ],
    },
  },
  "review.update": { done: "Management review updated", page: "/management-reviews", metrics: REVIEW_TILES },
  "review.complete": {
    confirm: "Complete this management review? The minutes are locked.",
    confirmLabel: "Complete review",
    done: "Management review {ref} completed",
    page: "/management-reviews",
    metrics: REVIEW_TILES,
    outcome: {
      tone: "success",
      eyebrow: "Review completed",
      confetti: true,
      points: [
        "Marked Completed, signed with your name and the time",
        "{inputsReady} of {inputsTotal} required review inputs (ISO 9.3.2) were marked ready",
        "{minutesFiles} of minutes kept as the record of the meeting",
        "{?noMinutes}No minutes were attached: it was completed without them",
        "Agenda, minutes and attendees are now locked and can't be changed",
      ],
    },
  },
  "review.delete": {
    done: "Management review {ref} deleted",
    page: "/management-reviews",
    metrics: REVIEW_TILES,
    outcome: {
      tone: "remove",
      eyebrow: "Review deleted",
      points: [
        "{ref} was removed from your management review schedule",
        "Its calendar entry was removed",
        "Tasks raised from this review were removed too",
      ],
    },
  },
  // Required inputs saved together (an ALICE inputs draft); a single tick saves without a message.
  "review.inputs": {
    done: "{ref} now has {ready} of {total} inputs ready",
    page: "/management-reviews",
    metrics: REVIEW_TILES,
  },
  // KPIs & objectives (ISO 6.2, 9.1.1).
  "kpi.create": {
    done: "{ref} added",
    page: "/kpi-objectives",
    outcome: {
      tone: "raise",
      eyebrow: "Objective added",
      points: [
        "Added to KPI/Objectives as {ref}",
        "{?target}Target recorded as {target}: record the current value on its card as you measure it",
        "The Heads of Service of {unitName} were notified",
        "Counted as a recorded objective for ISO 6.2 on the compliance strip",
      ],
    },
  },
  "kpi.update": { done: "{ref} updated" },
  "kpi.measures": { done: "{ref} now shows {measure}" },
  // Legal register (ISO 14001 / 45001 6.1.3, 9.1.2).
  "legal.duty.create": {
    done: "{name} added to the legal register",
    page: "/compliance/legal-register",
    outcome: {
      tone: "raise",
      eyebrow: "Legal duty added",
      points: [
        "{name} ({legislation}) is now in your legal register",
        "It has no evidence yet: the register now shows {missing} without evidence (9.1.2)",
        "Live compliance rechecks 6.1.3 and 9.1.2 for it",
        "Next: link the evidence that shows it is met",
      ],
    },
  },
  "legal.duty.update": { done: "{name} updated" },
  "legal.evidence.link": {
    done: "Evidence linked to {name}",
    page: "/compliance/legal-register",
    outcome: {
      tone: "success",
      eyebrow: "Evidence linked",
      once: true,
      points: [
        "{label} is linked to {name}",
        "{?first}{name} now shows Linked instead of Missing",
        "The register now shows {missing} without evidence",
        "Live compliance rechecks 9.1.2 evaluation of compliance",
      ],
    },
  },
  "legal.interval": { done: "The legal register is now reviewed every {months} months" },
  "supplier.create": {
    done: "{title} added as {ref}",
    page: "/suppliers",
    outcome: {
      tone: "raise",
      eyebrow: "Supplier added",
      points: [
        "Added to your supplier list as {ref}, as a Prospective supplier",
        "Evaluate it to approve it: a score of 3 or more out of 5 approves it",
        "It needs these documents on file: {docs}",
        "{?email}Use Send upload link to ask for them: the supplier doesn't need to log in",
      ],
    },
  },
  "supplier.evaluate": {
    done: "{title} evaluated{next}",
    page: "/suppliers",
    outcome: {
      tone: "success",
      eyebrow: "Evaluation recorded",
      points: [
        "Scored {score} out of 5 on your weighted criteria",
        "{?conditional}{title} is Conditional until its missing or expired documents are on file",
        "Next evaluation due {nextDate}",
        "Your admins were notified",
        "Added to the supplier's trail",
      ],
    },
  },
  "supplier.approve": {
    done: "{title} approved",
    page: "/suppliers",
    outcome: {
      tone: "success",
      eyebrow: "Supplier approved",
      confetti: true,
      points: [
        "{title} passed its first evaluation with {score} out of 5",
        "It is now Approved on your supplier list",
        "Next evaluation due {nextDate}",
        "Your admins were notified",
      ],
    },
  },
  "supplier.evaluate.low": {
    done: "{title} scored {score}: incident raised",
    page: "/suppliers",
    outcome: {
      tone: "alert",
      eyebrow: "Low score",
      points: [
        "Scored {score} out of 5: below the pass mark of 3",
        "An incident was raised in Incidents so the low score is followed up",
        "{?conditional}{title} moved to Conditional until it scores 3 or more",
        "{?prospective}{title} stays Prospective: it is not approved",
        "Next evaluation due {nextDate}",
        "Your admins were notified",
      ],
    },
  },
  "supplier.evaluate.suspend": {
    done: "{title} suspended after scoring {score}",
    page: "/suppliers",
    outcome: {
      tone: "escalate",
      eyebrow: "Supplier suspended",
      points: [
        "Scored {score} out of 5: below 2, so {title} was suspended automatically",
        "An incident was raised in Incidents so the low score is followed up",
        "It stays Suspended: rules no longer change its status on their own",
        "Your admins were notified",
      ],
    },
  },
  "supplier.suspend": {
    confirm: "Suspend {title}? It stays on your list as Suspended, and rules stop changing its status.",
    confirmLabel: "Suspend",
    done: "{title} suspended",
    page: "/suppliers",
    outcome: {
      tone: "alert",
      eyebrow: "Supplier suspended",
      points: [
        "{title} is now Suspended on your supplier list",
        "Rules no longer change its status, even after a good evaluation",
        "Document chases and evaluation reminders carry on",
        "Added to the supplier's trail",
      ],
    },
  },
  "supplier.remove": {
    confirm: "Remove {title}? It is taken off your live supplier list. Its record and trail are kept.",
    confirmLabel: "Remove",
    confirmTone: "danger",
    done: "{title} removed",
    page: "/suppliers",
    outcome: {
      tone: "remove",
      eyebrow: "Supplier removed",
      points: [
        "{title} was taken off your live supplier list",
        "Document chases and evaluation reminders stop",
        "It is left out of auditor share links, and upload links can't be sent to it",
        "Its record and trail were kept",
      ],
    },
  },
  "supplier.reinstate": {
    confirm: "Reinstate {title}? It goes back on your live supplier list as {target}, and the app's rules set its status from there.",
    confirmLabel: "Reinstate",
    confirmTone: "default",
    done: "{title} reinstated as {status}",
    page: "/suppliers",
    outcome: {
      tone: "success",
      eyebrow: "Supplier reinstated",
      points: [
        "{title} is back on your live supplier list as {status}",
        "{?approved}Every required document is in date and the last evaluation scored 3 or more, so the rules made it Approved",
        "{?conditional}It stays Conditional until every required document is in date and an evaluation scores 3 or more",
        "{?prospective}It was never approved, so it needs an evaluation scoring 3 or more",
        "Document chases and evaluation reminders start again",
        "Added to the supplier's trail",
      ],
    },
  },
  "supplier.doc": {
    done: "{type} saved",
    page: "/suppliers",
    outcome: {
      tone: "success",
      eyebrow: "Document saved",
      once: true,
      points: [
        "{type} saved on {title}'s record{replaced}",
        "Expires {exp}: it shows as expiring {lead} days before",
        "{?email}Once it expires, the supplier is emailed for a new one automatically",
        "{?file}The file was filed in your document library",
        "{?conditional}{title} is still Conditional: other required documents are missing or out of date",
        "Added to the supplier's trail",
      ],
    },
  },
  "supplier.doc.update": { done: "{type} updated" },
  "supplier.doc.approved": {
    done: "{title} is Approved again",
    page: "/suppliers",
    outcome: {
      tone: "success",
      eyebrow: "All documents in place",
      confetti: true,
      points: [
        "{type} was saved on the record",
        "Every required document is now on file and in date",
        "{title} moved from Conditional to Approved",
        "Added to the supplier's trail",
      ],
    },
  },
  "supplier.doc.remove": {
    confirm: "Remove {type} from {title}? The copy in your document library is kept.",
    confirmLabel: "Remove",
    confirmTone: "danger",
    done: "{type} removed",
    page: "/suppliers",
    outcome: {
      tone: "remove",
      eyebrow: "Document removed",
      points: [
        "{type} was removed from {title}'s record",
        "{?conditional}{title} moved to Conditional: a required document is now missing",
        "The copy in your document library was kept",
        "Added to the supplier's trail",
      ],
    },
  },
  "supplier.notify": {
    done: "Upload link sent to {sentTo}",
    page: "/suppliers",
    outcome: {
      tone: "notify",
      eyebrow: "Upload link sent",
      points: [
        "{sent} emailed a secure upload link: no login needed",
        "{failed} not sent: {reasons}",
        "Uploads are saved straight onto the supplier's record",
        "Logged on the Comms tab",
        "If documents are still missing after {esc} days, an escalation task is created for your team",
      ],
    },
  },
  "supplier.notify.none": {
    done: "No upload link sent",
    page: "/suppliers",
    outcome: {
      tone: "alert",
      eyebrow: "Not sent",
      points: [
        "{failed} not sent: {reasons}",
        "{?noEmail}Add an email address to the supplier's record, then send again",
      ],
    },
  },
  "supplier.share": {
    done: "Share link created",
    outcome: {
      tone: "notify",
      eyebrow: "Auditor link ready",
      points: [
        "{?copied}A read-only link to your supplier list was copied to your clipboard",
        "Anyone with the link can view it until {expires}: no login needed",
        "It shows the live list, so it stays up to date",
        "Removed suppliers are left out",
      ],
    },
  },
  "task.create": {
    done: "Task {ref} created",
    page: "/tasks",
    outcome: {
      tone: "raise",
      eyebrow: "Task created",
      points: [
        "Added to Tasks as {ref}",
        "{?assignees}Sent to {assignees}: each one was notified and needs to accept it",
        "Due {due}, and added to the calendar",
        "{?source}Linked to the {source} it came from",
      ],
    },
  },
  "task.update": { done: "Task updated" },
  "task.accept": {
    done: "Task accepted: {title}",
    page: "/tasks",
    outcome: {
      tone: "success",
      eyebrow: "Task accepted",
      points: [
        "You're now working on this task",
        "The person who created it was told you accepted",
        "It stays in your open tasks until you mark it complete",
      ],
    },
  },
  "task.decline": {
    confirm: "Decline {title}? The person who created it is told.",
    confirmLabel: "Decline task",
    done: "Task declined: {title}",
    outcome: {
      tone: "remove",
      eyebrow: "Task declined",
      points: [
        "Your assignment was marked Declined",
        "The person who created it was told, so they can reassign it",
        "You won't get nudges for this task",
      ],
    },
  },
  "task.complete": {
    done: "Task completed",
    page: "/tasks",
    outcome: {
      tone: "success",
      eyebrow: "Task complete",
      confetti: true,
      points: [
        "Marked Complete, signed with your name and the time",
        "The person who created it was notified",
        "It moved out of your open tasks",
        "The task is now locked: it can be viewed but not edited",
      ],
    },
  },
  "task.nudge": {
    done: "Assignees nudged",
    outcome: {
      tone: "notify",
      eyebrow: "Assignees nudged",
      points: [
        "Everyone still on {ref} got a reminder notification",
        "People who declined it were left out",
        "You can nudge again in 24 hours",
      ],
    },
  },
  "task.delete": {
    done: "Task {ref} deleted",
    page: "/tasks",
    outcome: {
      tone: "remove",
      eyebrow: "Task deleted",
      points: [
        "{ref} was removed from Tasks",
        "Its due date was taken off the calendar",
        "Assignees no longer see it in their lists",
      ],
    },
  },
  "ofi.raise": {
    done: "Improvement {ref} raised",
    page: "/ofi",
    metrics: OFI_TILES,
    outcome: {
      tone: "raise",
      eyebrow: "Improvement raised",
      points: [
        "Added to Improvements as {ref}",
        "The owner was notified that it is theirs",
        "It starts as Pending and moves to In progress when work is logged against it",
        "Logged in the improvement's activity history",
      ],
    },
  },
  "ofi.update": { done: "Improvement {ref} updated", page: "/ofi", metrics: OFI_TILES },
  "ofi.implement": {
    confirm: "Mark improvement {ref} as implemented?",
    confirmLabel: "Mark implemented",
    done: "Improvement {ref} implemented",
    page: "/ofi",
    metrics: OFI_TILES,
    outcome: {
      tone: "success",
      eyebrow: "Improvement implemented",
      confetti: true,
      points: [
        "Status set to Implemented, signed with your name and today's date",
        "{?fromAudit}It closes the loop on the audit finding it came from",
        "Everyone in your organisation was notified",
        "It no longer counts as pending or in progress",
        "The improvement is now locked: it can't be edited or deleted",
      ],
    },
  },
  "ofi.nudge": {
    done: "Owner nudged",
    outcome: {
      tone: "notify",
      eyebrow: "Owner nudged",
      points: [
        "The owner got a pop-up reminder to look at {ref}",
        "You can nudge again in 24 hours",
        "Logged in the improvement's activity history",
      ],
    },
  },
  "ofi.delete": {
    done: "Improvement {ref} deleted",
    page: "/ofi",
    metrics: OFI_TILES,
    outcome: {
      tone: "remove",
      eyebrow: "Improvement deleted",
      points: [
        "{ref} was removed from Improvements",
        "Tasks raised from it were removed too",
        "Its links to compliance controls were cleared",
        "It no longer appears in your counts or reports",
      ],
    },
  },
  // R9: one click used to implement a clause with no confirmation.
  "compliance.implement": {
    confirm:
      "Mark {ref} {title} as implemented with {document} as evidence? It counts towards your compliance score.",
    done: "{ref} implemented",
  },
  "compliance.implement.section": {
    confirm:
      "Select and implement ALL controls within {ref} {title}, with {document} as evidence? They count towards your compliance score.",
    done: "Section {ref} selected and implemented",
  },
  "compliance.control.implement": {
    confirm:
      "Mark {ref} {title} as implemented? It counts towards your self-assessed controls score.",
    done: "{ref} implemented",
  },
  "document.review": {
    done: "{title} reviewed. Next review {next}",
    outcome: {
      tone: "success",
      eyebrow: "Review recorded",
      points: [
        "{title} was reviewed: no change needed, so the current version stays live",
        "Next review due {next}",
        "{?note}Your note was saved with the review",
        "Its owners are reminded when the next review comes up",
        "Logged in the document's audit trail",
      ],
    },
  },
  // ALICE proposal: several documents "reviewed, no change" in one click.
  // Each is read back; only those showing the new date are counted.
  "document.review.many": {
    done: "{count} marked reviewed. Next review {next}",
    outcome: {
      tone: "success",
      eyebrow: "Reviews recorded",
      points: [
        "{list}: reviewed with no change, so the current versions stay live",
        "Next review due {next}",
        "{?note}Your note was saved with each review",
        "Checked after saving: each one now shows the new review date",
        "Logged in each document's audit trail under your name",
      ],
    },
  },
  "document.review.many.partial": {
    done: "{reviewedN} of {total} documents marked reviewed",
    outcome: {
      tone: "success",
      eyebrow: "Some reviews recorded",
      points: [
        "{list}: reviewed with no change. Next review due {next}",
        "Checked after saving: only documents that now show the new date are counted",
        "Logged in each reviewed document's audit trail under your name",
      ],
    },
  },
  "task.create.many": {
    done: "{count} created for {ref}",
    page: "/tasks",
    outcome: {
      tone: "raise",
      eyebrow: "Corrective actions created",
      points: [
        "{list}: added to Tasks",
        "Each one is linked to {ref}, so it shows on its Tasks tab",
        "{?assignees}Assignees were notified and need to accept",
        "Due dates are on the calendar",
      ],
    },
  },
  "inventory.inspection.tasks": {
    done: "{count} created to book inspections",
    page: "/tasks",
    outcome: {
      tone: "raise",
      eyebrow: "Inspections booked",
      points: [
        "{list}: added to Tasks",
        "Each one is linked to its asset ({assets})",
        "{?assignees}Assignees were notified and need to accept",
        "Due dates are on the calendar",
        "When a check is done, record the result on the asset's Checks tab",
      ],
    },
  },
  "inventory.inspection.tasks.partial": {
    done: "{createdN} of {total} inspection tasks created",
    outcome: {
      tone: "raise",
      eyebrow: "Some inspections booked",
      points: [
        "{list}: added to Tasks and linked to their assets",
        "{?assignees}Assignees were notified and need to accept",
      ],
    },
  },
  "task.create.many.partial": {
    done: "{createdN} of {total} tasks created for {ref}",
    outcome: {
      tone: "raise",
      eyebrow: "Some tasks created",
      points: [
        "{list}: added to Tasks and linked to {ref}",
        "{?assignees}Assignees were notified and need to accept",
      ],
    },
  },
  "document.upload": {
    done: "{what} published",
    outcome: {
      tone: "raise",
      eyebrow: "Document published",
      points: [
        "{what} published as version 1, live for everyone with access to this repository",
        "Skipped {skipped}: a document with that name is already in this folder. Upload a new version of it instead",
        "Next review due {review}",
        "A SHA-256 fingerprint of the file was recorded, so any later change can be detected",
        "Logged in the document's audit trail",
      ],
    },
  },
  "document.upload.approval": {
    done: "{what} sent for approval",
    outcome: {
      tone: "progress",
      eyebrow: "Waiting for approval",
      points: [
        "{what} uploaded, waiting for approval: not published yet",
        "{?approver}{approver} was asked to approve it",
        "It goes live as version 1 once approved",
        "Skipped {skipped}: a document with that name is already in this folder. Upload a new version of it instead",
        "Logged in the document's audit trail",
      ],
    },
  },
  "document.upload.none": {
    done: "Nothing uploaded",
    outcome: {
      tone: "alert",
      eyebrow: "Nothing uploaded",
      points: [
        "Skipped {skipped}: a document with that name is already in this folder",
        "To change an existing document, open it and upload a new version",
      ],
    },
  },
  // R11: publishes, or goes to the approver while the old version stays live.
  "document.version": {
    confirm: "Upload version {version} of {title}? The old version is kept in history.",
    done: "Version {version} of {title} uploaded",
    outcome: {
      tone: "success",
      eyebrow: "New version live",
      points: [
        "Version {version} of {title} is now live",
        "Version {previous} was archived and kept in the version history",
        "Your change note was saved: {note}",
        "Logged in the document's audit trail",
      ],
    },
  },
  "document.version.approval": {
    done: "Version {version} of {title} sent for approval",
    outcome: {
      tone: "progress",
      eyebrow: "Waiting for approval",
      points: [
        "Version {version} of {title} was uploaded, waiting for approval",
        "{?approvers}{approvers} asked to approve it",
        "Version {previous} stays live until it is approved",
        "Your change note was saved: {note}",
      ],
    },
  },
  "document.revision": { done: "Pending document revised" },
  "document.approve": {
    confirm: "Approve {title}? Your name and the time are recorded against this version.",
    done: "{title} approved",
    outcome: {
      tone: "success",
      eyebrow: "Approved and published",
      confetti: true,
      points: [
        "Every approver has approved, so {title} is published as version {version}",
        "{?archived}The previous version was archived and kept in the version history",
        "Your name and the time were recorded against this version",
        "Its owners were notified",
      ],
    },
  },
  "document.approve.partial": {
    done: "Your approval of {title} was recorded",
    outcome: {
      tone: "progress",
      eyebrow: "Approval recorded",
      points: [
        "Your name and the time were recorded against this version",
        "{waiting} still to approve it before it goes live",
        "Its owners were notified",
      ],
    },
  },
  "document.approve.retro": {
    done: "{title} approved",
    outcome: {
      tone: "success",
      eyebrow: "Approval recorded",
      points: [
        "Your approval was recorded against the live version of {title}",
        "It comes off the published-without-approval report",
        "Its owners were notified",
      ],
    },
  },
  "document.reject": {
    confirm: "Reject {title}? It won't be published, and its owners are told.",
    confirmLabel: "Reject",
    confirmTone: "danger",
    done: "{title} rejected",
    outcome: {
      tone: "alert",
      eyebrow: "Rejected",
      points: [
        "This version of {title} was rejected and won't be published",
        "Its owners were notified, so they can upload a corrected file",
        "Your decision was logged in the document's audit trail",
      ],
    },
  },
  "document.reject.retro": {
    confirm: "Reject {title}? It stays published, and stays on the published-without-approval report.",
    confirmLabel: "Reject",
    confirmTone: "danger",
    done: "{title} rejected",
    outcome: {
      tone: "alert",
      eyebrow: "Rejected",
      points: [
        "Your rejection was recorded against the live version of {title}",
        "It stays published, and stays on the published-without-approval report",
        "Its owners were notified",
      ],
    },
  },
  "document.approval.request": {
    done: "Approval of {ref} requested",
    outcome: {
      tone: "notify",
      eyebrow: "Approval requested",
      points: [
        "{approver} was asked to approve {title}",
        "It stays published while they decide",
        "Once approved, it comes off the published-without-approval report",
      ],
    },
  },
  "document.delete": {
    confirm: "Move {title} to the bin? You can restore it for 30 days.",
    done: "{title} moved to the bin",
    outcome: {
      tone: "remove",
      eyebrow: "Moved to the bin",
      points: [
        "{title} was moved to the bin",
        "{?folder}Everything inside the folder went with it",
        "{?document}All its versions went with it",
        "You can restore it from the bin for {days} days",
        "Logged in the audit trail",
      ],
    },
  },
  "document.withdraw": {
    done: "{status} version of {title} withdrawn",
    outcome: {
      tone: "remove",
      eyebrow: "Version withdrawn",
      points: [
        "The {status} version of {title} was withdrawn to the bin",
        "The published version stays live",
        "You can restore it from the bin for {days} days",
      ],
    },
  },
  "document.restore": {
    done: "{title} restored",
    outcome: {
      tone: "success",
      eyebrow: "Restored",
      points: [
        "{title} is back in {place}",
        "{?folder}Everything that was inside it came back too",
        "{?document}Its versions came back with it",
        "Logged in the audit trail",
      ],
    },
  },
  "document.purge": {
    done: "{title} permanently deleted",
    outcome: {
      tone: "remove",
      eyebrow: "Permanently deleted",
      points: [
        "{title} was deleted for good{versions}",
        "Its stored files were removed",
        "This can't be undone",
      ],
    },
  },
  "document.repo.create": {
    done: "Repository {title} created",
    outcome: {
      tone: "raise",
      eyebrow: "Repository created",
      points: [
        "{title} was created as {ref}",
        "{access}",
        "{?people}{people} with access were notified",
        "Its owners are reminded to review it {interval}",
        "Upload documents or import a folder to fill it",
      ],
    },
  },
  "document.repo.bin": {
    done: "{title} moved to the bin",
    outcome: {
      tone: "remove",
      eyebrow: "Repository in the bin",
      points: [
        "{title} and everything in it were moved to the bin",
        "You can restore it from the bin for {days} days",
      ],
    },
  },
  "document.repo.restore": {
    done: "{title} restored",
    outcome: {
      tone: "success",
      eyebrow: "Repository restored",
      points: [
        "{title} is back in your repositories",
        "The documents and folders binned with it came back too",
      ],
    },
  },
  "document.repo.purge": {
    done: "{title} permanently deleted",
    outcome: {
      tone: "remove",
      eyebrow: "Permanently deleted",
      points: [
        "{title} and all its documents were deleted for good",
        "Their stored files were removed",
        "This can't be undone",
      ],
    },
  },
  "document.share": {
    done: "{title} shared with {count}",
    outcome: {
      tone: "notify",
      eyebrow: "Document shared",
      points: [
        "{who} emailed a link to view {title}",
        "Each link is personal and works for 2 days, until {expires}",
        "They don't need an account to open it",
        "Logged in the document's audit trail",
      ],
    },
  },
  "document.sign-request": {
    done: "Signature requested from {count}",
    outcome: {
      tone: "notify",
      eyebrow: "Signatures requested",
      points: [
        "{?internal}{internal} notified in the app to sign version {version}",
        "{?external}{external} emailed a signing link that works for 7 days",
        "Each signature is stamped at the {places} you marked",
        "Track replies on the Signatures tab",
      ],
    },
  },
  "document.sign": {
    confirm: "Sign {title}? This is your legal signature on this version.",
    done: "You signed {title}",
    outcome: {
      tone: "success",
      eyebrow: "Signed",
      confetti: true,
      points: [
        "Your signature was stamped onto {title}",
        "A signed copy was stored, with a fingerprint that proves it hasn't changed",
        "{?emailed}A copy was emailed to you",
        "The document's owners were notified",
      ],
    },
  },
  "document.sign.cancel": {
    confirm: "Cancel the signature request for {name}? Their signing link stops working.",
    confirmLabel: "Cancel request",
    confirmTone: "danger",
    done: "Signature request for {name} cancelled",
  },
  "tender.accept": { done: "Answer accepted" },
  "tender.signoff": {
    confirm: "Sign off {title}? Answers are locked and the bid can be exported.",
    done: "{title} signed off",
  },
} satisfies Record<string, ActionSpec>;

export type ActionType = keyof typeof ACTIONS;

/** Fill {placeholders}; missing values drop out cleanly ("Risk  raised" -> "Risk raised"). */
export function fillTemplate(template: string, record: Record<string, unknown> = {}): string {
  return template
    .replace(/\{(\w+)\}/g, (_, key: string) => {
      const value = record[key];
      return value === undefined || value === null ? "" : String(value);
    })
    .replace(/\s+/g, " ")
    .replace(/\s([,.:])/g, "$1")
    .trim();
}

export function specOf(type: ActionType): ActionSpec {
  return ACTIONS[type];
}

export function describeAction(
  type: ActionType,
  record: Record<string, unknown> = {}
): { confirm: string | null; done: string } {
  const spec: ActionSpec = ACTIONS[type];
  return {
    confirm: spec.confirm ? fillTemplate(spec.confirm, record) : null,
    done: fillTemplate(spec.done, record),
  };
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "" && value !== false;
}

/**
 * The "what happened" lines for an action's popup. A line whose
 * {placeholders} are not all known is left out rather than shown half-filled;
 * `{?flag}` keeps a line only when `flag` is truthy.
 */
export function outcomePoints(
  points: readonly string[],
  record: Record<string, unknown> = {}
): string[] {
  const out: string[] = [];
  for (const line of points) {
    const keys = [...line.matchAll(/\{\??(\w+)\}/g)].map((m) => m[1]!);
    if (!keys.every((key) => present(record[key]))) continue;
    out.push(fillTemplate(line.replace(/\{\?\w+\}/g, ""), record));
  }
  return out;
}
