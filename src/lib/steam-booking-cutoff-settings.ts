import { z } from "zod";
export const steamCutoffValues = z.object({ minutes: z.number().int().min(0).max(43200) });
export const savedSteamCutoff = z.object({ values: steamCutoffValues, revision: z.string() });
export const steamCutoffSaveInput = z.object({ values: steamCutoffValues, expectedStoreId: z.string().min(1).max(100), expectedRevision: z.string().max(100), requestKey: z.string().uuid() });
