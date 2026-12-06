import { View } from "react-native";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/text";

export function Notice({
  message,
  retry,
  kind = "info",
}: {
  message: string;
  retry?: () => void;
  kind?: "info" | "error";
}) {
  return (
    <View
      accessibilityLiveRegion="polite"
      className="p-4 bg-surface-secondary rounded-[10px] border border-foreground/[0.08] gap-3.5 my-3"
    >
      <Label
        className={cn(kind === "error" ? "text-danger" : "text-foreground")}
      >
        {message}
      </Label>
      {retry && <Button label="Retry" onPress={retry} />}
    </View>
  );
}
