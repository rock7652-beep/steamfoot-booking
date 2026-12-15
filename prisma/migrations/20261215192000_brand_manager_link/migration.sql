-- Manager identity only; never grant an entitlement, role or customer session.
CREATE TABLE "BrandManagerLink" (
  "userId" text PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE,
  "stamp" text NOT NULL,
  "nonce" text NOT NULL UNIQUE,
  "challenge" text UNIQUE,
  "expires" timestamptz,
  "sender" text,
  "proof" text,
  "linked" boolean NOT NULL DEFAULT false,
  "selected" text,
  CHECK (CASE WHEN linked THEN sender IS NOT NULL AND challenge IS NULL AND proof IS NULL AND expires IS NULL
              ELSE expires IS NOT NULL AND selected IS NULL AND
                ((challenge IS NOT NULL AND sender IS NULL AND proof IS NULL) OR
                 (challenge IS NULL AND sender IS NOT NULL AND proof IS NOT NULL)) END)
);
CREATE UNIQUE INDEX "BrandManagerLink_active_sender" ON "BrandManagerLink"(sender) WHERE linked;
ALTER TABLE "BrandManagerLink" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "BrandManagerLink" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON "BrandManagerLink" FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON "BrandManagerLink" FROM authenticated; END IF;
END $$;
