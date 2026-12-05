import NetInfo from "@react-native-community/netinfo";
import { createConnectivityState } from "@/shared/lib/connectivity-state";

export const connectivity = createConnectivityState(NetInfo);
