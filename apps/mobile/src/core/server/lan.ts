import { useEffect, useState } from "react";
import { requireOptionalNativeModule } from "expo";

/** A Flux Server advertising its LAN HTTPS listener over Bonjour (`_flux._tcp`). */
export interface FoundServer {
  name: string;
  address: string;
  serverId: string | null;
}

/** The certificate a server presents, and whether this app trusts it yet. */
export interface ServerCertificate {
  fingerprint: string;
  trusted: boolean;
}

interface FluxLanModule {
  addListener(
    event: "onServers",
    listener: (event: { servers: FoundServer[] }) => void,
  ): { remove(): void };
  start(): void;
  stop(): void;
  trust(fingerprint: string): void;
  certificate(url: string): Promise<ServerCertificate | null>;
}

const lan = requireOptionalNativeModule<FluxLanModule>("FluxLan");

/** Servers on the local network while `enabled`; browsing stops otherwise. */
export function useServerDiscovery(enabled: boolean): FoundServer[] {
  const [servers, setServers] = useState<FoundServer[]>([]);
  useEffect(() => {
    if (!enabled || !lan) return;
    const subscription = lan.addListener("onServers", (event) =>
      setServers(event.servers),
    );
    lan.start();
    return () => {
      subscription.remove();
      lan.stop();
      setServers([]);
    };
  }, [enabled]);
  return servers;
}

/** Reads the certificate at `address` without trusting it. */
export async function certificateFor(
  address: string,
): Promise<ServerCertificate | null> {
  return lan ? lan.certificate(address).catch(() => null) : null;
}

/** Trusts a server's LAN certificate app-wide after the user confirmed it. */
export function trustCertificate(fingerprint: string) {
  lan?.trust(fingerprint);
}
