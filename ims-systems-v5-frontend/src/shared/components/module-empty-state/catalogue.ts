/**
 * Empty-state copy catalogue — iMS OS empty states handover v1.0 (27 Nov 2026).
 * Source: src/assets/ims-os-empty-states-handover/ims-os-empty-states.html
 *
 * All wording lives here so product can change words without touching layout.
 */

export type EmptyStateModule =
  | "risks"
  | "incidents"
  | "audits"
  | "training"
  | "inventory"
  | "documents"
  | "compliance"
  | "reviews"
  | "tasks"
  | "tender"
  | "suppliers";

export type EmptyStateArt =
  | EmptyStateModule
  | "done"
  | "noresults"
  | "noaccess"
  | "dashboard";

export type EmptyStateDoneData = { count?: number | string; next?: string };

export type EmptyStateCatalogueEntry = {
  name: string;
  art: EmptyStateArt;
  title: string;
  line: string;
  clause: string | null;
  primary: { label: string };
  /** Handover marks this module as importable from a spreadsheet. */
  import: boolean;
  alice: { label: string; prompt: string } | null;
  example: { cols: string[]; rows: string[][] } | null;
  done: (d: EmptyStateDoneData) => [title: string, line: string];
};

export const EMPTY_STATE_CATALOGUE: Record<
  EmptyStateModule,
  EmptyStateCatalogueEntry
> = {
  risks: {
    name: "Risks",
    art: "risks",
    title: "No risks recorded yet",
    line: "Your risk register is where you record what could go wrong and how you control it.",
    clause: "ISO 9001, 14001 and 45001 · clause 6.1",
    primary: { label: "Raise a risk" },
    import: true,
    alice: {
      label: "Suggest starter risks for my sector",
      prompt:
        "Suggest a starter risk register for my sector, scored, for me to approve.",
    },
    example: {
      cols: ["Ref", "Risk", "L × C", "Score"],
      rows: [
        ["R-01", "Slips and trips, warehouse", "3 × 2", "6"],
        ["R-02", "Manual handling, despatch", "3 × 3", "9"],
        ["R-03", "Fire, kitchen", "2 × 4", "8"],
      ],
    },
    done: (d) => [
      "No risks need attention",
      `iMS OS is watching your ${d.count ?? ""} risks.${d.next ? ` Next review: ${d.next}.` : ""}`,
    ],
  },
  incidents: {
    name: "Incidents",
    art: "incidents",
    title: "No incidents logged",
    line: "Good news, or just not recorded yet? Logging near misses as well as injuries helps prevent the next one.",
    clause: "ISO 45001 · clause 10.2",
    primary: { label: "Log an incident" },
    import: true,
    alice: {
      label: "Set up categories and RIDDOR screening",
      prompt:
        "Set up incident categories, investigation levels and RIDDOR screening questions for my organisation.",
    },
    example: {
      cols: ["Ref", "Date", "Type", "Status"],
      rows: [
        ["INC-001", "12 Nov", "Near miss", "Investigating"],
        ["INC-002", "18 Nov", "Minor injury", "Actions open"],
        ["INC-003", "21 Nov", "Property damage", "Closed"],
      ],
    },
    done: (d) => [
      "No open incidents",
      `Every incident has been investigated and closed.${d.next ? ` ${d.next}` : ""}`,
    ],
  },
  audits: {
    name: "Internal audits",
    art: "audits",
    title: "No audits scheduled",
    line: "Plan internal audits so every clause is checked during each cycle.",
    clause: "ISO 9001, 14001 and 45001 · clause 9.2",
    primary: { label: "Schedule an audit" },
    import: false,
    alice: {
      label: "Build my 12-month audit programme",
      prompt:
        "Build a 12-month internal audit programme covering every clause in scope, with auditors who are independent of the area.",
    },
    example: {
      cols: ["Ref", "Audit", "Auditor", "Date"],
      rows: [
        ["AUD-01", "ISO 9001 clauses 4 to 6", "S. Ahmed", "14 Jan"],
        ["AUD-02", "Operations, Plant B", "L. Grant", "11 Mar"],
        ["AUD-03", "ISO 45001 clauses 8 to 10", "S. Ahmed", "6 May"],
      ],
    },
    done: (d) => [
      "Audit programme on track",
      `No audits overdue.${d.next ? ` Next audit: ${d.next}.` : ""}`,
    ],
  },
  training: {
    name: "Training matrix",
    art: "training",
    title: "No roles or training yet",
    line: "Set what each role needs and record who has it, so you can show everyone is competent.",
    clause: "ISO 9001, 14001 and 45001 · clause 7.2",
    primary: { label: "Add a role" },
    import: true,
    alice: {
      label: "Suggest competencies for my roles",
      prompt:
        "Suggest the competencies, refresh intervals and mandatory flags for each of my roles.",
    },
    example: {
      cols: ["Person", "Role", "CSCS", "First aid"],
      rows: [
        ["Sam Patel", "Operator", "Valid to 2028", "Valid to 2027"],
        ["Priya Shah", "Supervisor", "Valid to 2027", "Due 14 Dec"],
        ["Tom Reid", "Engineer", "Valid to 2029", "n/a"],
      ],
    },
    done: (d) => [
      "Everyone is in date",
      `No training expires in the next 30 days.${d.next ? ` Next expiry: ${d.next}.` : ""}`,
    ],
  },
  inventory: {
    name: "Inventory",
    art: "inventory",
    title: "No equipment added",
    line: "Track inspections, servicing and calibration so nothing is used out of date.",
    clause: "ISO 9001 7.1.5 · ISO 45001 8.1 · LOLER, PUWER",
    primary: { label: "Add an asset" },
    import: true,
    alice: {
      label: "Import my asset list and build schedules",
      prompt:
        "Read my asset list and create inspection and calibration schedules with the regulation behind each.",
    },
    example: {
      cols: ["Asset", "Type", "Next inspection"],
      rows: [
        ["Forklift FL-01", "LOLER thorough examination", "12 Feb"],
        ["Air receiver AR-01", "PSSR written scheme", "1 May"],
        ["Torque wrench TW-02", "Calibration", "20 Jan"],
      ],
    },
    done: (d) => [
      "All equipment in date",
      `Nothing is due for inspection in the next 30 days.${d.next ? ` Next: ${d.next}.` : ""}`,
    ],
  },
  documents: {
    name: "Documents",
    art: "documents",
    title: "No published documents",
    line: "Keep your policies, procedures and records controlled, versioned and reviewed on time.",
    clause: "ISO 9001, 14001 and 45001 · clause 7.5",
    primary: { label: "Upload a document" },
    import: false,
    alice: {
      label: "Draft my core policies from templates",
      prompt:
        "Draft my core policies (health and safety, quality, environmental) from templates sized to my organisation.",
    },
    example: {
      cols: ["Document", "Version", "Review date"],
      rows: [
        ["Health & Safety Policy", "v3", "Mar 2027"],
        ["Lone Working Procedure", "v2", "Jun 2027"],
        ["Quality Policy", "v5", "Jan 2027"],
      ],
    },
    done: (d) => [
      "All documents current",
      `No reviews are due in the next 30 days.${d.next ? ` Next review: ${d.next}.` : ""}`,
    ],
  },
  compliance: {
    name: "Compliance",
    art: "compliance",
    title: "No controls selected yet",
    line: "Choose the controls that apply to you, then link evidence to show each one is in place.",
    clause: "Framework score: 0% until controls are selected",
    primary: { label: "Select controls" },
    import: false,
    alice: {
      label: "Which controls apply to us?",
      prompt:
        "Recommend which controls in this framework apply to my organisation and why.",
    },
    example: {
      cols: ["Control", "Status", "Evidence"],
      rows: [
        ["4.1 Context of the organisation", "Implemented", "Issues register"],
        ["5.2 Policy", "Implemented", "H&S Policy v3"],
        ["9.2 Internal audit", "In progress", "Audit programme 2027"],
      ],
    },
    done: (d) => [
      "Every selected control is implemented",
      `Evidence is current for all controls.${d.next ? ` Next evidence review: ${d.next}.` : ""}`,
    ],
  },
  reviews: {
    name: "Management reviews",
    art: "reviews",
    title: "No management review held yet",
    line: "Top management reviews how the system is performing and decides what to improve, at planned intervals.",
    clause: "ISO 9001, 14001 and 45001 · clause 9.3",
    primary: { label: "Schedule a review" },
    import: false,
    alice: {
      label: "Build the input pack from my modules",
      prompt:
        "Build the management review input pack from my modules, covering every required input.",
    },
    example: {
      cols: ["Review", "Date", "Inputs ready"],
      rows: [
        ["Management review 2027", "15 Jan", "9 of 9"],
        ["Mid-year review", "10 Jul", "7 of 9"],
      ],
    },
    done: (d) => [
      "Reviews and actions on track",
      `No review actions are open.${d.next ? ` Next review: ${d.next}.` : ""}`,
    ],
  },
  tasks: {
    name: "Tasks",
    art: "tasks",
    title: "Nothing on your list",
    line: "Tasks from risks, audits, incidents and reviews will appear here as they are raised.",
    clause: null,
    primary: { label: "Add a task" },
    import: false,
    alice: null,
    example: {
      cols: ["Task", "Owner", "Due"],
      rows: [
        ["Replace guard interlock, Press 2", "M. Ahmed", "5 Dec"],
        ["Book first aid refresher", "P. Shah", "9 Dec"],
      ],
    },
    done: (d) => [
      "You're all caught up",
      `No open tasks.${d.next ? ` Next due: ${d.next}.` : ""}`,
    ],
  },
  tender: {
    name: "Tender",
    art: "tender",
    title: "No tenders yet",
    line: "Upload a tender pack and ALICE drafts every answer from your approved library.",
    clause: null,
    primary: { label: "Upload a tender" },
    import: false,
    alice: {
      label: "Build my answer library from my records",
      prompt:
        "Build my tender answer library from my certificates, policies, services and case studies in iMS OS.",
    },
    example: {
      cols: ["Tender", "Deadline", "Answers"],
      rows: [
        ["Severn Trent Water · maintenance framework", "8 Dec", "38 of 42 drafted"],
        ["Leeds City Council · FM lot 2", "15 Jan", "12 of 28 drafted"],
      ],
    },
    done: (d) => [
      "No tenders in progress",
      `All bids are submitted.${d.next ? ` ${d.next}` : ""}`,
    ],
  },
  suppliers: {
    name: "Suppliers",
    art: "suppliers",
    title: "No suppliers added",
    line: "Keep approved suppliers with their insurance, certificates and checks in one place.",
    clause: "ISO 9001 8.4 · ISO 45001 8.1.4",
    primary: { label: "Add a supplier" },
    import: true,
    alice: {
      label: "Set up my supplier approval checklist",
      prompt:
        "Create a supplier approval checklist for my sector: insurance, certificates and checks to request.",
    },
    example: {
      cols: ["Supplier", "Category", "Insurance"],
      rows: [
        ["Lift Safe Ltd", "LOLER inspection", "To Jun 2027"],
        ["Metro Electrical", "Electrical", "To Mar 2027"],
      ],
    },
    done: (d) => [
      "All suppliers approved and in date",
      `No insurance or certificates expire in the next 30 days.${d.next ? ` Next: ${d.next}.` : ""}`,
    ],
  },
};
