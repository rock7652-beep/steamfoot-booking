CREATE TABLE "SharedBookingConfirmation" (
  "scope" TEXT PRIMARY KEY,
  "tokenHash" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "previewHash" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
