DO $migration$
BEGIN
CREATE TABLE "SharedBookingConfirmation" (
  "scope" TEXT PRIMARY KEY,
  "tokenHash" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "previewHash" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
ALTER TABLE "SharedBookingConfirmation" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "SharedBookingConfirmation" FROM PUBLIC;
IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
  REVOKE ALL ON TABLE "SharedBookingConfirmation" FROM anon;
END IF;
IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
  REVOKE ALL ON TABLE "SharedBookingConfirmation" FROM authenticated;
END IF;
END;
$migration$;
