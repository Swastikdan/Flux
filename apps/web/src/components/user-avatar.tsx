/// Profile identity mark used in the header, settings dashboard, and user
/// roster. Renders the uploaded photo when there is one, and falls back to the
/// account's initial so every surface has the same calm, consistent shape.
import { cx } from "@/lib/cx";
import { firstInitial } from "@/lib/format";
import { LoadingImage } from "@/components/loading-image";

export function UserAvatar({
  user,
  size = 32,
  className,
}: {
  user?: { username: string; avatar?: string | null } | null;
  size?: number;
  className?: string;
  alt?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface-secondary font-sans font-bold uppercase text-foreground",
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
    >
      <LoadingImage
        src={user?.avatar}
        alt=""
        loading="lazy"
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover"
        fallback={<span aria-hidden>{firstInitial(user?.username)}</span>}
      />
    </span>
  );
}
