/**
 * Organisation industry (free text from the LinkedIn-style list in the
 * organisation form) → sector pack id. First matching rule wins; anything
 * unmatched gets the general pack only.
 */

const RULES: Array<[RegExp, string]> = [
  [/medical device|pharmaceutical|biotech|cosmetic/i, "manufacturing"],
  [/hospital(?!ity)|health care|healthcare|medical|mental health|alternative medicine|veterinary|individual & family|nursing|social care/i, "healthcare"],
  [/construction|civil engineering|architecture|building materials/i, "construction"],
  [/restaurant|hospitality|leisure|recreation|entertainment|events|gambling|casino|sports|fitness|wellness|museum|performing arts|retail|supermarket|consumer services|wine & spirits|hotel/i, "hospitality"],
  [/food|dairy|farming|fishery|ranching|beverage|agricultur/i, "food"],
  [/logistic|freight|package|warehous|transport|trucking|maritime|airline|import & export|shipping|courier|wholesale/i, "logistics"],
  [/primary\/secondary|higher education|education|e-learning|professional training|libraries|school/i, "education"],
  [/computer|software|internet|information technology|information services|network|telecommunication|online|games|wireless|semiconductor/i, "it"],
  [/oil & energy|energy|utilit|renewable|environmental services|water|waste/i, "energy"],
  [/facilities|maintenance|refurbishment|cleaning|security & investigations/i, "facilities"],
  [/machinery|manufactur|automotive|chemical|plastic|industrial|mechanical|electrical|electronic|aviation & aerospace|defen[cs]e|packaging|\bpaper|glass|textile|apparel|furniture|printing|shipbuilding|railroad|mining|metal|consumer goods|luxury goods|nanotech|tobacco|sporting goods|engineering/i, "manufacturing"],
  [/accounting|banking|financial|insurance|investment|venture capital|capital markets|legal|\blaw\b(?! enforcement)|judiciary|legislative|dispute resolution|public policy|international affairs|civic|program development|animation|music|motion pictures|consult|human resources|marketing|public relations|market research|design|staffing|recruit|executive office|outsourcing|government|real estate|translation|non-?profit|philanthropy|fundraising|religious|political|think tank|publishing|media|broadcast|newspaper|photography|writing/i, "office"],
];

export function sectorPackIdForIndustry(industry: string | null | undefined): string | null {
  const text = (industry ?? "").trim();
  if (!text) return null;
  for (const [re, id] of RULES) if (re.test(text)) return id;
  return null;
}
