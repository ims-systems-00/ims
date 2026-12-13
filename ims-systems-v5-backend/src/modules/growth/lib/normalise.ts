/**
 * OCDS release → notice. Pure; tested against responses saved from both APIs.
 */
import { createHash } from "node:crypto";
import type { NoticeDocument, NoticeSourceId, NoticeUpdate } from "../types";
import { regionCodes } from "./regions";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string =>
  typeof v === "string"
    ? v.replace(/\r\n?/g, "\n").trim()
    : typeof v === "number"
      ? String(v)
      : "";
const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

/** Only http(s): notice URLs end up in links and downloads. */
export function safeUrl(v: unknown): string {
  try {
    const u = new URL(str(v));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch {
    return "";
  }
}

const CF_ATTACHMENT =
  /^https:\/\/www\.contractsfinder\.service\.gov\.uk\/Notice\/Attachment\/[0-9a-f-]{36}$/i;
export const isDownloadable = (url: string): boolean => CF_ATTACHMENT.test(url);

const isoDate = (v: unknown): string | null => {
  const t = Date.parse(str(v));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/**
 * Buyers sometimes describe the pack in text; the first link there is the
 * best portal link when no document gives one.
 */
const linkIn = (text: string): string =>
  safeUrl(text.match(/https?:\/\/[^\s<>"')]+/)?.[0]?.replace(/[.,;]+$/, ""));

const gbp = (v: unknown): number | null => {
  const o = obj(v);
  return typeof o.amount === "number" &&
    o.amount > 0 &&
    (!o.currency || o.currency === "GBP")
    ? o.amount
    : null;
};

function criteria(scope: Json): string[] {
  return arr(obj(scope.selectionCriteria).criteria).flatMap((c) => [
    str(c.description),
    str(c.minimum),
  ]);
}

export function normaliseRelease(
  source: NoticeSourceId,
  raw: unknown
): NoticeUpdate | null {
  const r = obj(raw);
  const t = obj(r.tender);
  const ocid = str(r.ocid);
  const releasedAt = isoDate(r.date);
  const tags = Array.isArray(r.tag) ? r.tag.map(String) : [];
  if (!ocid || !releasedAt) return null;

  // Cancellations and awards carry almost no fields: only close the notice.
  if (
    tags.some((x) => x === "tenderCancellation" || /^(award|contract)/.test(x))
  ) {
    return { kind: "close", source, ocid, releasedAt };
  }
  if (
    !tags.some((x) =>
      ["tender", "tenderUpdate", "tenderAmendment"].includes(x)
    )
  ) {
    return null;
  }

  const title = str(t.title);
  const buyer = str(obj(r.buyer).name);
  if (!title || !buyer) return null;
  const lots = arr(t.lots);
  const items = arr(t.items);

  const cpvSeen = new Map<string, string>();
  for (const c of [
    obj(t.classification),
    ...arr(t.additionalClassifications),
    ...items.flatMap((i) => [
      obj(i.classification),
      ...arr(i.additionalClassifications),
    ]),
  ]) {
    const id = str(c.id).slice(0, 8);
    if (str(c.scheme) === "CPV" && /^\d{8}$/.test(id) && !cpvSeen.has(id)) {
      cpvSeen.set(id, str(c.description));
    }
  }

  const areas = items.flatMap((i) => arr(i.deliveryAddresses)).map((a) =>
    regionCodes(str(a.region))
  );
  // One UK-wide area makes the whole notice UK-wide.
  const regions =
    areas.length && areas.every((a) => a.length) ? uniq(areas.flat()) : [];

  const documents: NoticeDocument[] = [];
  let noticeUrl = "";
  for (const d of arr(t.documents)) {
    const url = safeUrl(d.url);
    if (!url) continue;
    if (/\/Notice\/[\w-]+$/.test(url) && /service\.gov\.uk\//.test(url)) {
      noticeUrl ||= url;
      continue;
    }
    documents.push({
      title: str(d.description).slice(0, 200) || str(d.title) || "Document",
      url,
      format: str(d.format) || null,
      downloadable: isDownloadable(url),
    });
  }
  if (!noticeUrl && source === "find-a-tender") {
    noticeUrl = `https://www.find-tender.service.gov.uk/Notice/${encodeURIComponent(str(r.id))}`;
  }
  const portalUrl =
    safeUrl(t.submissionMethodDetails) ||
    linkIn(str(t.submissionMethodDetails)) ||
    documents.find((d) => !d.downloadable)?.url ||
    noticeUrl;

  const lotSum = lots.map((l) => gbp(l.value));
  const value =
    gbp(t.value) ??
    (lotSum.length && lotSum.every((v) => v !== null)
      ? (lotSum as number[]).reduce((a, b) => a + b, 0)
      : null);

  const deadline = isoDate(obj(t.tenderPeriod).endDate);
  const contractStart =
    isoDate(obj(t.contractPeriod).startDate) ??
    isoDate(obj(obj(lots[0]).contractPeriod).startDate);

  const criteriaText = uniq(
    [t, ...lots].flatMap((s) => criteria(s)).filter(Boolean)
  ).join("\n");
  const description = uniq(
    [str(t.description), str(r.description), ...lots.map((l) => str(l.description))]
  )
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 20_000);

  const notice = {
    source,
    ocid,
    releaseId: str(r.id),
    releasedAt,
    title,
    buyer,
    description,
    reference: str(t.id),
    value,
    deadline,
    contractStart,
    cpv: [...cpvSeen].map(([id, d]) => ({ id, description: d })).slice(0, 60),
    regions,
    criteriaText: criteriaText.slice(0, 30_000),
    noticeUrl,
    portalUrl,
    documents: documents.slice(0, 40),
    status: (["cancelled", "complete", "withdrawn", "unsuccessful"].includes(
      str(t.status)
    )
      ? "closed"
      : "open") as "open" | "closed",
    dedupeKey: [buyer, title, deadline?.slice(0, 10) ?? ""]
      .map((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ""))
      .join("|"),
  };
  return {
    kind: "upsert",
    notice: {
      ...notice,
      contentHash: createHash("sha256")
        .update(JSON.stringify([title, description, notice.criteriaText]))
        .digest("hex"),
    },
  };
}
