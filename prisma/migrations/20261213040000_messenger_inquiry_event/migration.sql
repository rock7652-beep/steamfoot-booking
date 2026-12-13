CREATE TABLE "MessengerInquiryEvent" (
  "eventKey" VARCHAR(64) PRIMARY KEY,
  "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "contactKey" VARCHAR(64) NOT NULL,
  "kind" VARCHAR(12) NOT NULL CHECK ("kind" IN ('INQUIRY','REFERRAL')),
  "source" VARCHAR(32) NOT NULL CHECK ("source" IN ('ADS','SHORTLINK','CUSTOMER_CHAT_PLUGIN','UNKNOWN')),
  "adId" VARCHAR(32) CHECK ("source" = 'ADS' OR "adId" IS NULL),
  "occurredAt" TIMESTAMPTZ(3) NOT NULL
);
ALTER TABLE "MessengerInquiryEvent" ENABLE ROW LEVEL SECURITY;
CREATE INDEX "MessengerInquiryEvent_storeId_contactKey_occurredAt_idx"
  ON "MessengerInquiryEvent" ("storeId","contactKey","occurredAt");
CREATE INDEX "MessengerInquiryEvent_storeId_occurredAt_idx"
  ON "MessengerInquiryEvent" ("storeId","occurredAt");

-- Keep the original evidence immutable. A separate referral can inform only
-- the next inbound inquiry within 24h, even if webhooks arrived out of order.
CREATE VIEW "MessengerInquiry" WITH (security_invoker = true) AS
SELECT i."storeId", i."contactKey", i."eventKey", i."occurredAt" AS "inquiredAt",
  CASE WHEN i.source = 'UNKNOWN' THEN coalesce(r.source, 'UNKNOWN') ELSE i.source END AS source,
  CASE WHEN i.source = 'UNKNOWN' THEN r."adId" ELSE i."adId" END AS "adId",
  CASE WHEN i.source <> 'UNKNOWN' THEN 'DIRECT'
       WHEN r.source IS NOT NULL THEN 'INFERRED' ELSE 'UNKNOWN' END AS evidence
FROM "MessengerInquiryEvent" i
LEFT JOIN LATERAL (
  SELECT e.kind, e.source, e."adId" FROM "MessengerInquiryEvent" e
  WHERE e."storeId" = i."storeId" AND e."contactKey" = i."contactKey"
    AND e."occurredAt" >= i."occurredAt" - interval '24 hours'
    AND (e."occurredAt", e.kind = 'INQUIRY', e."eventKey")
      < (i."occurredAt", true, i."eventKey")
  ORDER BY e."occurredAt" DESC, (e.kind = 'INQUIRY') DESC, e."eventKey" DESC LIMIT 1
) r ON r.kind = 'REFERRAL'
WHERE i.kind = 'INQUIRY';
REVOKE ALL ON TABLE "MessengerInquiryEvent", "MessengerInquiry" FROM PUBLIC, anon, authenticated;
