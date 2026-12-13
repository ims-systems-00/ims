const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;

/**
 * The words shown for a person (L17 / L25, release 4 Dec 2026): their name,
 * "Former user" when the id no longer resolves, "Unassigned" when there is
 * none, and never a raw id.
 */
export function displayUserLabel(input: {
  userId?: string | null;
  name?: string | null;
  email?: string | null;
  loading?: boolean;
  missing?: boolean;
  emptyLabel?: string;
}): string {
  const id = input.userId?.trim();
  if (!id) return input.emptyLabel ?? "Unassigned";
  // Older rows hold a name (or an email) rather than an id: show it as text.
  if (!OBJECT_ID_RE.test(id)) return id;
  const name = input.name?.trim();
  if (name) return name;
  if (input.loading) return "Loading…";
  const email = input.email?.trim();
  if (email && !input.missing) return email;
  return "Former user";
}
