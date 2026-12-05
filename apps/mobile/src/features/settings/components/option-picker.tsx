/** Modal single-choice list used by settings pages for language, region and source choices. */

import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useColors } from "@/shared/theme";
import { X } from "@/shared/ui/icons";
import { SettingsRow } from "@/features/settings/components/settings-row";

export interface OptionPickerState {
  title: string;
  description?: string;
  value: string;
  options: readonly [string, string][];
  onSelect: (value: string) => void;
}

/** Shows `picker` while set; choosing an option closes it, then calls `onSelect`. */
export function OptionPicker({
  picker,
  onClose,
}: {
  picker: OptionPickerState | null;
  onClose: () => void;
}) {
  const colors = useColors();
  return (
    <Modal
      visible={!!picker}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View className="flex-1 justify-center bg-black/70 p-6">
        <Pressable
          className="absolute inset-0"
          accessible={false}
          onPress={onClose}
        />
        <View
          accessibilityViewIsModal
          className="w-full max-w-[420px] max-h-full self-center overflow-hidden rounded-[18px] bg-overlay"
        >
          <View className="flex-row items-center gap-3 px-4 py-3 border-b border-border">
            <Text
              accessibilityRole="header"
              className="flex-1 text-[22px] font-archivo-bold text-foreground"
            >
              {picker?.title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close choices"
              onPress={onClose}
              className="h-12 w-12 items-center justify-center rounded-full bg-default"
            >
              <X size={22} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView className="max-h-[420px] shrink" showsVerticalScrollIndicator={false}>
            {picker?.description ? (
              <Text className="px-4 py-3 text-[13px] leading-5 font-archivo-regular text-muted">
                {picker.description}
              </Text>
            ) : null}
            {picker?.options.map(([value, title]) => (
              <SettingsRow
                key={value}
                title={title}
                selected={picker.value === value}
                onPress={() => {
                  onClose();
                  picker.onSelect(value);
                }}
              />
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
