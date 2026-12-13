/**
 * Xero and QuickBooks: read revenue and EBITDA by financial year for Business
 * value. Off until the app keys are set (Growth setup shows what is missing);
 * tokens are encrypted at rest. Figures are offered to the owner to check and
 * save, never written straight in.
 */
import { randomBytes } from "node:crypto";
import { AppError, NotFoundError, ValidationAppError } from "../../../shared";
import { AccountingModel, ValueModel, type AccountingRow } from "../repositories/engine.models";
import { actorName, type EngineContext, type MaybeIdentity } from "./engine-context";

export type Provider = "xero" | "quickbooks";
type Tokens = { access: string; refresh: string };

const XERO = {
  authorize: "https://login.xero.com/identity/connect/authorize",
  token: "https://identity.xero.com/connect/token",
  connections: "https://api.xero.com/connections",
  api: "https://api.xero.com/api.xro/2.0",
};
const QBO = {
  authorize: "https://appcenter.intuit.com/connect/oauth2",
  token: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",
  api: (env: string) => (env === "production" ? "https://quickbooks.api.intuit.com" : "https://sandbox-quickbooks.api.intuit.com"),
};

/** Rows that sit below EBITDA: added back to net profit. */
const ADD_BACK = /depreciation|amorti[sz]ation|interest|corporation tax|income tax|tax on profit/i;
const REVENUE_SECTION = /^(income|revenue|sales|turnover|trading income|operating income)$/i;

const num = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/* --------------------------------------------------------- report parsing */

type XeroRow = { RowType?: string; Title?: string; Cells?: Array<{ Value?: string }>; Rows?: XeroRow[] };

/** Revenue and EBITDA from a Xero ProfitAndLoss report. */
export function readXeroPnl(report: { Reports?: Array<{ Rows?: XeroRow[] }> }): { revenue: number; ebitda: number | null } {
  const rows = report.Reports?.[0]?.Rows ?? [];
  let revenue = 0;
  let net: number | null = null;
  let addBack = 0;
  for (const sec of rows) {
    if (sec.RowType !== "Section") continue;
    const title = (sec.Title ?? "").trim();
    for (const r of sec.Rows ?? []) {
      const label = r.Cells?.[0]?.Value ?? "";
      const value = num(r.Cells?.[1]?.Value);
      if (REVENUE_SECTION.test(title) && r.RowType === "SummaryRow") revenue += value;
      if (/^net (profit|loss)/i.test(label)) net = value;
      if (r.RowType === "Row" && ADD_BACK.test(label) && !REVENUE_SECTION.test(title)) addBack += value;
    }
  }
  return { revenue: Math.round(revenue), ebitda: net === null ? null : Math.round(net + addBack) };
}

type QboRow = { type?: string; group?: string; ColData?: Array<{ value?: string }>; Summary?: { ColData?: Array<{ value?: string }> }; Header?: { ColData?: Array<{ value?: string }> }; Rows?: { Row?: QboRow[] } };

/** Revenue and EBITDA from a QuickBooks ProfitAndLoss report. */
export function readQboPnl(report: { Rows?: { Row?: QboRow[] } }): { revenue: number; ebitda: number | null } {
  const top = report.Rows?.Row ?? [];
  const summary = (g: string) => {
    const r = top.find((x) => x.group === g);
    return r ? num(r.Summary?.ColData?.[1]?.value) : null;
  };
  let addBack = 0;
  const walk = (rows: QboRow[] = [], inIncome = false) => {
    for (const r of rows) {
      const income = inIncome || r.group === "Income" || r.group === "OtherIncome";
      if (r.type === "Data" && !income && ADD_BACK.test(r.ColData?.[0]?.value ?? "")) addBack += num(r.ColData?.[1]?.value);
      if (r.Rows?.Row) walk(r.Rows.Row, income);
    }
  };
  walk(top);
  const net = summary("NetIncome");
  return { revenue: Math.round(summary("Income") ?? 0), ebitda: net === null ? null : Math.round(net + addBack) };
}

/** The last `count` complete financial years ending in `endMonth` (1-12), newest last. */
export function financialYears(endMonth: number, count: number, now: Date) {
  const y = now.getUTCFullYear();
  // Last day of endMonth this year; step back until it is in the past.
  let end = new Date(Date.UTC(y, endMonth, 0));
  while (end >= now) end = new Date(Date.UTC(end.getUTCFullYear() - 1, endMonth, 0));
  const out: Array<{ year: string; from: string; to: string }> = [];
  for (let i = count - 1; i >= 0; i--) {
    const e = new Date(Date.UTC(end.getUTCFullYear() - i, endMonth, 0));
    const f = new Date(Date.UTC(e.getUTCFullYear() - 1, endMonth, 1));
    const label = endMonth === 12 ? String(e.getUTCFullYear()) : `${f.getUTCFullYear()}/${String(e.getUTCFullYear()).slice(2)}`;
    out.push({ year: label, from: f.toISOString().slice(0, 10), to: e.toISOString().slice(0, 10) });
  }
  return out;
}

/* ---------------------------------------------------------------- service */

export function createAccountingService(ctx: EngineContext) {
  const { deps, now, require } = ctx;
  const http = (...a: Parameters<typeof fetch>) => (deps.fetch ?? fetch)(...a);
  const cfg = (p: Provider) => (ctx.proofsOn && deps.setup?.appUrl ? deps.setup?.[p] ?? null : null);
  const redirectUri = (p: Provider) => ctx.appLink(`/growth/value/connect/${p}`);
  const basic = (p: Provider) => {
    const c = cfg(p)!;
    return `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64")}`;
  };
  const fail = (p: Provider, what: string) =>
    new AppError({ statusCode: 502, code: "ACCOUNTING_UNAVAILABLE", message: `${p === "xero" ? "Xero" : "QuickBooks"} ${what}. Try again in a minute.` });

  function available(p: Provider) {
    const c = cfg(p);
    if (!c) throw new NotFoundError(`${p === "xero" ? "Xero" : "QuickBooks"} is not set up on this server`);
    return c;
  }

  async function status(identity: MaybeIdentity) {
    const { organizationId } = await require(identity, "read");
    const rows = await AccountingModel().find({ organizationId }).lean<AccountingRow[]>();
    const one = (p: Provider) => {
      const r = rows.find((x) => x.provider === p);
      return { available: !!cfg(p), connected: !!r, name: r?.tenantName ?? null, connectedAt: r?.connectedAt ?? null };
    };
    return { xero: one("xero"), quickbooks: one("quickbooks") };
  }

  async function start(identity: MaybeIdentity, p: Provider) {
    const { organizationId } = await require(identity, "manage");
    const c = available(p);
    const body = Buffer.from(JSON.stringify({ o: organizationId, p, n: randomBytes(8).toString("hex"), e: +now() + 15 * 60_000 })).toString("base64url");
    const state = `${body}.${ctx.sign(body)}`;
    const q =
      p === "xero"
        ? new URLSearchParams({
            response_type: "code",
            client_id: c.clientId,
            redirect_uri: redirectUri(p),
            scope: `openid profile email offline_access ${(c as { scopes: string }).scopes}`,
            state,
          })
        : new URLSearchParams({
            client_id: c.clientId,
            response_type: "code",
            scope: "com.intuit.quickbooks.accounting",
            redirect_uri: redirectUri(p),
            state,
          });
    return { url: `${p === "xero" ? XERO.authorize : QBO.authorize}?${q}` };
  }

  async function tokenRequest(p: Provider, form: Record<string, string>) {
    const res = await http(p === "xero" ? XERO.token : QBO.token, {
      method: "POST",
      headers: { Authorization: basic(p), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form),
    });
    if (!res.ok) throw fail(p, `refused the sign-in (${res.status})`);
    const j = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
    return { tokens: { access: j.access_token, refresh: j.refresh_token }, expiresAt: new Date(+now() + (j.expires_in - 60) * 1000).toISOString() };
  }

  async function callback(identity: MaybeIdentity, p: Provider, input: { code: string; state: string; realmId?: string }) {
    const { identity: id, organizationId } = await require(identity, "manage");
    const c = available(p);
    void c;
    const [body, sig] = input.state.split(".");
    if (!body || !sig || !ctx.safeEqual(ctx.sign(body), sig)) throw new ValidationAppError("This sign-in link is not valid. Start again from Business value.");
    const st = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { o: string; p: string; e: number };
    if (st.o !== organizationId || st.p !== p) throw new ValidationAppError("This sign-in was started for another organisation.");
    if (st.e < +now()) throw new ValidationAppError("The sign-in took too long. Start again from Business value.");

    const { tokens, expiresAt } = await tokenRequest(p, { grant_type: "authorization_code", code: input.code, redirect_uri: redirectUri(p) });
    let tenantId = "";
    let tenantName = "";
    if (p === "xero") {
      const res = await http(XERO.connections, { headers: { Authorization: `Bearer ${tokens.access}`, Accept: "application/json" } });
      if (!res.ok) throw fail(p, "didn’t list your organisations");
      const list = (await res.json()) as Array<{ tenantId: string; tenantName: string; tenantType: string }>;
      const org = list.find((x) => x.tenantType === "ORGANISATION") ?? list[0];
      if (!org) throw new ValidationAppError("No Xero organisation was shared. Connect again and choose your organisation.");
      tenantId = org.tenantId;
      tenantName = org.tenantName;
    } else {
      if (!input.realmId) throw new ValidationAppError("QuickBooks didn’t say which company to use. Connect again.");
      tenantId = input.realmId;
      const res = await http(`${QBO.api(deps.setup!.quickbooks!.environment)}/v3/company/${tenantId}/companyinfo/${tenantId}?minorversion=75`, {
        headers: { Authorization: `Bearer ${tokens.access}`, Accept: "application/json" },
      });
      tenantName = res.ok ? ((await res.json()) as { CompanyInfo?: { CompanyName?: string } }).CompanyInfo?.CompanyName ?? "" : "";
    }
    await AccountingModel().updateOne(
      { organizationId, provider: p },
      { $set: { tenantId, tenantName, tokens: ctx.seal(JSON.stringify(tokens)), expiresAt, connectedBy: actorName(id), connectedAt: now().toISOString() } },
      { upsert: true }
    );
    return status(identity);
  }

  async function accessToken(row: AccountingRow): Promise<string> {
    const t = JSON.parse(ctx.unseal(row.tokens)) as Tokens;
    if (row.expiresAt > now().toISOString()) return t.access;
    try {
      const next = await tokenRequest(row.provider, { grant_type: "refresh_token", refresh_token: t.refresh });
      await AccountingModel().updateOne(
        { organizationId: row.organizationId, provider: row.provider },
        { $set: { tokens: ctx.seal(JSON.stringify(next.tokens)), expiresAt: next.expiresAt } }
      );
      return next.tokens.access;
    } catch {
      throw new ValidationAppError(`The connection to ${row.provider === "xero" ? "Xero" : "QuickBooks"} has expired. Connect again.`);
    }
  }

  /** Reads the figures; the owner checks and saves them in the figures form. */
  async function importFigures(identity: MaybeIdentity, p: Provider, input: { yearEndMonth: number; years: number }) {
    const { organizationId } = await require(identity, "manage");
    available(p);
    const row = await AccountingModel().findOne({ organizationId, provider: p }).lean<AccountingRow>();
    if (!row) throw new NotFoundError(`Connect ${p === "xero" ? "Xero" : "QuickBooks"} first`);
    const token = await accessToken(row);
    const out: Array<{ year: string; revenue: number; ebitda: number | null }> = [];
    for (const fy of financialYears(input.yearEndMonth, input.years, now())) {
      const url =
        p === "xero"
          ? `${XERO.api}/Reports/ProfitAndLoss?fromDate=${fy.from}&toDate=${fy.to}`
          : `${QBO.api(deps.setup!.quickbooks!.environment)}/v3/company/${row.tenantId}/reports/ProfitAndLoss?start_date=${fy.from}&end_date=${fy.to}&minorversion=75`;
      const res = await http(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(p === "xero" ? { "xero-tenant-id": row.tenantId } : {}) },
      });
      if (res.status === 401 || res.status === 403)
        throw new ValidationAppError(`${p === "xero" ? "Xero" : "QuickBooks"} didn’t allow reading the profit and loss report. Connect again and allow access to reports.`);
      if (!res.ok) throw fail(p, `didn’t return the ${fy.year} figures (${res.status})`);
      const j = await res.json();
      const r = p === "xero" ? readXeroPnl(j as never) : readQboPnl(j as never);
      if (r.revenue > 0) out.push({ year: fy.year, ...r });
    }
    if (!out.length) throw new ValidationAppError("No revenue was found for those years. Check the year-end month.");
    await ValueModel().updateOne(
      { organizationId },
      { $set: { lastImport: { provider: p, at: now().toISOString(), years: out }, yearEndMonth: input.yearEndMonth } },
      { upsert: true }
    );
    return { provider: p, name: row.tenantName, years: out };
  }

  async function disconnect(identity: MaybeIdentity, p: Provider) {
    const { organizationId } = await require(identity, "manage");
    await AccountingModel().deleteOne({ organizationId, provider: p });
    await ValueModel().updateOne({ organizationId, source: p }, { $set: { source: "manual" } });
    return status(identity);
  }

  return { status, start, callback, importFigures, disconnect };
}

export type AccountingService = ReturnType<typeof createAccountingService>;
