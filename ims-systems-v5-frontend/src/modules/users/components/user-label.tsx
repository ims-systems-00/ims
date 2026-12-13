import { useUserQuery } from "../hooks/use-users";
import { displayUserLabel } from "../lib/display-user";

const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;

type UserLabelProps = {
  userId?: string | null;
  /** Shown when there is no user (default "Unassigned"). */
  emptyLabel?: string;
  className?: string;
};

/** Resolve a user id to a display name (never show a raw ObjectId). */
export function UserLabel({ userId, emptyLabel, className }: UserLabelProps) {
  const valid = Boolean(userId && OBJECT_ID_RE.test(userId));
  const query = useUserQuery(valid ? userId! : undefined, valid);
  const label = displayUserLabel({
    userId,
    name: query.data?.user.name,
    email: query.data?.user.email,
    loading: valid && query.isLoading,
    missing: query.isError,
    emptyLabel,
  });
  return (
    <span
      className={!userId ? `text-muted-foreground ${className ?? ""}`.trim() : className}
      title={query.data?.user.email || undefined}
    >
      {label}
    </span>
  );
}
