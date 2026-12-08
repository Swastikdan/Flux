/// Password and secret-token field with a show/hide toggle.
import { useState, type ComponentProps } from "react";
import { Input } from "@heroui/react";
import { Eye, EyeOff } from "@keyline-icons/react";
import { cx } from "@/lib/cx";

export function PasswordInput({
  className,
  wrapperClassName,
  ...props
}: Omit<ComponentProps<typeof Input>, "type"> & { wrapperClassName?: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <span className={cx("relative block", props.fullWidth && "w-full", wrapperClassName)}>
      <Input
        {...props}
        type={visible ? "text" : "password"}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className={cx("pr-10", className)}
      />
      <button
        type="button"
        onClick={() => setVisible((value) => !value)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        title={visible ? "Hide" : "Show"}
        className="absolute inset-y-0 right-1 my-auto flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
      >
        {visible ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
      </button>
    </span>
  );
}
