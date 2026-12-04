import { cn } from "@/lib/utils";
import { getBadge, type BadgeDef } from "@/lib/badges";

export function BadgeChip({
  badge,
  size = "md",
  className,
}: {
  badge: BadgeDef;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <span className={cn("ff-title-badge", `is-${badge.tone}`, `cut-${badge.cut}`, size === "sm" && "is-sm", size === "lg" && "is-lg", className)}>
      {badge.title}
    </span>
  );
}

/** Reviewer name with their title (color + banner) beside it. Name only when they have no title. */
export function ReviewerByline({
  name,
  titleId,
  titleLabel,
  className,
}: {
  name: string;
  titleId?: string | null;
  titleLabel?: string | null;
  className?: string;
}) {
  const badge = getBadge(titleId);
  return (
    <p className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[0.75rem] font-medium", className)}>
      <span className="min-w-0 max-w-full break-words">{name}</span>
      {badge ? (
        <BadgeChip badge={badge} size="sm" className="ff-review-title" />
      ) : titleLabel ? (
        <span className="text-[0.6875rem] font-medium tracking-wide text-primary">{titleLabel}</span>
      ) : null}
      <span className="font-normal text-subtle">· Verified</span>
    </p>
  );
}
