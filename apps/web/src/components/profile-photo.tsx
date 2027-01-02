/// Profile photo editor. Images are centre-cropped and compressed in the
/// browser before upload, so the server only ever stores a small avatar.
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert as AlertCircle, Camera, Bin2 as Trash2 } from "@keyline-icons/react";
import { Button } from "@heroui/react";
import { accountRequest, type AccountUser } from "@/auth";
import { UserAvatar } from "@/components/user-avatar";

const AVATAR_SIZE = 256;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;

async function prepareAvatar(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Choose an image file.");
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error("Choose an image smaller than 12 MB.");
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That image could not be read. Try a JPEG or PNG.");
  }
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare the image.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    // JPEG has no alpha; fill white so transparent PNGs do not crop to black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    context.drawImage(
      bitmap,
      Math.floor((bitmap.width - side) / 2),
      Math.floor((bitmap.height - side) / 2),
      side,
      side,
      0,
      0,
      AVATAR_SIZE,
      AVATAR_SIZE,
    );
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    bitmap.close();
  }
}

export function ProfilePhotoEditor({ user }: { user?: AccountUser }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async (avatar: string | null) => {
    setBusy(true);
    setError("");
    try {
      const result = await accountRequest<{ user: AccountUser }>("/avatar", { avatar }, "PUT");
      queryClient.setQueryData(["account"], (current: { user?: AccountUser } | undefined) =>
        current?.user ? { ...current, user: result.user } : current,
      );
      await queryClient.invalidateQueries({ queryKey: ["users"] });
      await queryClient.invalidateQueries({ queryKey: ["account"] });
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not save the profile photo. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const choose = async (file: File | undefined) => {
    if (!file || busy) return;
    setError("");
    try {
      const avatar = await prepareAvatar(file);
      await save(avatar);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not read that image. Try a JPEG or PNG.",
      );
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <UserAvatar user={user} size={56} className="rounded-2xl" />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-bold tracking-[-0.015em] text-foreground">
              {user?.username ?? "…"}
            </p>
            <p className="text-[12px] text-muted">Profile photo</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(event) => void choose(event.target.files?.[0])}
          />
          <Button
            size="sm"
            variant="secondary"
            isDisabled={busy}
            onPress={() => inputRef.current?.click()}
          >
            <Camera size={14} />
            {busy ? "Saving…" : user?.avatar ? "Change photo" : "Upload photo"}
          </Button>
          {user?.avatar && (
            <Button size="sm" variant="ghost" isDisabled={busy} onPress={() => void save(null)}>
              <Trash2 size={14} />
              Remove photo
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 text-[12px] leading-relaxed text-danger-soft-foreground"
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}
