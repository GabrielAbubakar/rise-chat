import { generateUUID } from "@/shared/utils";
import { createMMKV } from "react-native-mmkv";

// Kept in its own MMKV instance so it survives logout: the installation ID
// identifies this app install, not the user session.
const storage = createMMKV({ id: "installation-storage" });
const INSTALLATION_ID_KEY = "installation-id";

let cached: string | null = null;

/** Stable random per-install UUID. Not a hardware identifier. */
export function getInstallationId(): string {
  if (cached) return cached;

  let id = storage.getString(INSTALLATION_ID_KEY);
  if (!id) {
    id = generateUUID();
    storage.set(INSTALLATION_ID_KEY, id);
  }
  cached = id;
  return id;
}
