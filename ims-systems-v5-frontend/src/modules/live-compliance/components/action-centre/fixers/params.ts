/** Helpers for guided fixers: read fix params, dates. */
import { formatDay } from "../../../lib/health";
import type { FixParamValue, TopIssue } from "../../../types";

export function param(issue: TopIssue, key: string): string {
  const value: FixParamValue | undefined = issue.fix.params[key];
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

export function flag(issue: TopIssue, key: string): boolean {
  return issue.fix.params[key] === true;
}

export function todayValue(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function day(iso: string | null | undefined): string {
  return iso ? formatDay(iso) : "";
}
