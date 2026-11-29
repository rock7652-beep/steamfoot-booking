import { steamCutoffSaveInput } from "@/lib/steam-booking-cutoff-settings";
import { saveSteamBookingCutoff } from "@/server/services/steam-booking-cutoff-save";
import { settingsSavePOST } from "@/server/services/settings-save-route";
export const POST = settingsSavePOST(steamCutoffSaveInput, saveSteamBookingCutoff);
