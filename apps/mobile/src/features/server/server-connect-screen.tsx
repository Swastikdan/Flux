import { useRouter } from "expo-router";
import { useState } from "react";
import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useServer } from "@/core/server/server-provider";
import { serverLabel } from "@/core/server/server-client";
import { normalizeServerAddress } from "@/core/server/address";
import { certificateFor, trustCertificate, useServerDiscovery } from "@/core/server/lan";
import { fonts, useColors } from "@/shared/theme";
import { Button } from "@/shared/ui/button";
import { HardDrive, WifiOff } from "@/shared/ui/icons";
import { Notice } from "@/shared/ui/notice";
import { Screen } from "@/shared/ui/screen";
import { SecretInput } from "@/shared/ui/secret-input";

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  secureTextEntry?: boolean;
  keyboardType?: "default" | "url";
}) {
  const colors = useColors();
  return (
    <View className="gap-1.5">
      <Text className="font-archivo-medium text-[13px] text-muted">{label}</Text>
      {secureTextEntry ? (
        <SecretInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.quiet}
          className="rounded-[14px] bg-surface px-4 py-3.5 font-archivo-regular text-[16px] text-foreground"
          accessibilityLabel={label}
        />
      ) : (
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.quiet}
          keyboardType={keyboardType}
          autoCapitalize="none"
          autoCorrect={false}
          className="rounded-[14px] bg-surface px-4 py-3.5 font-archivo-regular text-[16px] text-foreground"
          accessibilityLabel={label}
        />
      )}
    </View>
  );
}

export function ServerConnectScreen() {
  const router = useRouter();
  const colors = useColors();
  const { session, server, status, error, connect, disconnect, retry } =
    useServer();
  const [address, setAddress] = useState(session?.address ?? "");
  const [auth, setAuth] = useState<"pairing" | "password">("pairing");
  const [code, setCode] = useState("");
  const [username, setUsername] = useState(session?.user.username ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const connected = status === "connected";
  const showForm = !connected;
  const found = useServerDiscovery(showForm);

  const submit = async () => {
    setLocalError("");
    setFingerprint("");
    setBusy(true);
    try {
      await connect(
        address,
        auth === "pairing"
          ? { kind: "pairing", code }
          : { kind: "password", username, password },
      );
      router.back();
    } catch (caught) {
      // Flux Server's LAN listener uses its own certificate: offer to trust it.
      const certificate = await certificateFor(
        (() => {
          try {
            return normalizeServerAddress(address);
          } catch {
            return "";
          }
        })(),
      );
      if (certificate && !certificate.trusted) {
        setFingerprint(certificate.fingerprint);
      } else {
        setLocalError(
          caught instanceof Error ? caught.message : "Could not connect to the server.",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title="Flux Server"
      subtitle="Connect this phone to the server running on your Mac or Linux machine."
      onBack={() => router.back()}
    >
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 18 }}
        keyboardShouldPersistTaps="handled"
       showsVerticalScrollIndicator={false}>
        {session && (
          <View className="gap-3 rounded-[18px] bg-surface p-4">
            <View className="flex-row items-center gap-3">
              <View className="h-10 w-10 items-center justify-center rounded-full bg-default">
                <HardDrive size={19} color={colors.ink} />
              </View>
              <View className="flex-1">
                <Text className="font-archivo-bold text-[16px] text-foreground">
                  {serverLabel(session)}
                </Text>
                <Text className="font-archivo-regular text-[13px] text-muted">
                  {session.user.username}
                  {server ? ` · ${server.version}` : ""}
                </Text>
              </View>
              <View
                className={`h-2.5 w-2.5 rounded-full ${
                  connected ? "bg-accent" : "bg-warning"
                }`}
              />
            </View>
            <Text className="font-archivo-regular text-[13px] leading-5 text-muted">
              {connected
                ? "Hybrid mode combines this server with folders on this device. The device copy is shown when a title exists in both places."
                : status === "revoked"
                  ? "The server session was revoked or expired. Sign in again to keep using its library."
                  : "The server is saved but not reachable right now. Device folders still work."}
            </Text>
            <View className="flex-row gap-2">
              {!connected && (
                <Button
                  label={status === "loading" ? "Checking…" : "Retry"}
                  disabled={status === "loading"}
                  onPress={() => void retry()}
                />
              )}
              <Button
                label="Disconnect"
                onPress={() => void disconnect()}
              />
            </View>
          </View>
        )}

        {showForm && (
          <View className="gap-4">
            {found.length > 0 && (
              <View className="gap-2">
                <Text className="font-archivo-medium text-[13px] text-muted">On this network</Text>
                {found.map((item) => {
                  const selected = address.trim() === item.address;
                  return (
                    <Pressable
                      key={item.address}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setAddress(item.address)}
                      className={`flex-row items-center gap-3 rounded-[14px] border-2 bg-surface px-4 py-3 ${
                        selected ? "border-foreground" : "border-transparent active:opacity-70"
                      }`}
                    >
                      <HardDrive size={18} color={colors.ink} />
                      <View className="flex-1">
                        <Text className="font-archivo-bold text-[15px] text-foreground" numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text className="font-archivo-regular text-[12px] text-muted" numberOfLines={1}>
                          {item.address.replace(/^https:\/\//, "")}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <Field
              label="Server address"
              value={address}
              onChangeText={setAddress}
              placeholder="https://192.168.1.20:8766"
              keyboardType="url"
            />
            {!!fingerprint && (
              <View className="gap-3 rounded-[18px] bg-surface p-4">
                <Text className="font-archivo-bold text-[16px] text-foreground">Trust this server?</Text>
                <Text className="font-archivo-regular text-[13px] leading-5 text-muted">
                  Check that this fingerprint matches the one in Flux Server.
                </Text>
                <Text selectable style={{ fontFamily: fonts.mono }} className="text-[12px] leading-[18px] text-foreground">
                  {fingerprint}
                </Text>
                <Button
                  primary
                  label="Trust and connect"
                  disabled={busy}
                  onPress={() => {
                    trustCertificate(fingerprint);
                    void submit();
                  }}
                />
              </View>
            )}

            <View className="flex-row gap-2 rounded-[14px] bg-surface p-1">
              {(
                [
                  ["pairing", "Pairing code"],
                  ["password", "Account"],
                ] as const
              ).map(([value, label]) => (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: auth === value }}
                  onPress={() => setAuth(value)}
                  className={`flex-1 rounded-[11px] px-3 py-2.5 ${
                    auth === value ? "bg-background" : "active:opacity-70"
                  }`}
                >
                  <Text
                    className={`text-center font-archivo-medium text-[13px] ${
                      auth === value ? "text-foreground" : "text-muted"
                    }`}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {auth === "pairing" ? (
              <>
                <Field
                  label="Pairing code"
                  value={code}
                  onChangeText={setCode}
                  placeholder="123456"
                />
                <Text className="font-archivo-regular text-[12px] leading-[18px] text-muted">
                  Create a code in the server’s Settings → Devices panel.
                </Text>
              </>
            ) : (
              <>
                <Field
                  label="Username"
                  value={username}
                  onChangeText={setUsername}
                  placeholder="owner"
                />
                <Field
                  label="Password"
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Password"
                  secureTextEntry
                />
              </>
            )}

            {(!!localError || !!error) && (
              <Notice message={localError || error || ""} />
            )}

            <Button
              primary
              label={busy ? "Connecting…" : "Connect"}
              disabled={
                busy ||
                !address.trim() ||
                (auth === "pairing" ? !code.trim() : !username.trim() || !password)
              }
              onPress={() => void submit()}
            />
          </View>
        )}

        {connected && (
          <View className="flex-row items-start gap-3 rounded-[18px] bg-surface p-4">
            <WifiOff size={18} color={colors.quiet} />
            <Text className="flex-1 font-archivo-regular text-[12px] leading-[18px] text-muted">
              Switching servers keeps each account’s watch state and downloads
              separate. Disconnect before handing the phone to a different
              account.
            </Text>
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}
