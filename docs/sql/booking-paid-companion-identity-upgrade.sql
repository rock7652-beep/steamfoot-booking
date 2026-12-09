-- Apply to the isolated database before enabling this change in production.
-- Preserve the original anonymous receipt and authorize only an audited
-- null-to-customer link on its own pending participant.
BEGIN;
DO $upgrade$
DECLARE
  definition TEXT;
  old_identity TEXT := 'IF payment_customer IS DISTINCT FROM NEW."customerId"';
  old_receipt TEXT := 'WHERE p.id = NEW."unregisteredParticipantId" AND p."customerId" IS NULL';
BEGIN
  SELECT pg_get_functiondef(to_regprocedure('public.booking_participant_identity_guard()')) INTO definition;
  IF position('app.booking_paid_companion_identity' IN COALESCE(definition, '')) = 0 THEN
    IF position(old_identity IN COALESCE(definition, '')) = 0 THEN
      RAISE EXCEPTION 'Unrecognized participant identity guard; apply the unregistered payment upgrade first';
    END IF;
    EXECUTE replace(definition, old_identity, $predicate$IF payment_customer IS DISTINCT FROM NEW."customerId"
      AND NOT (
        TG_OP = 'UPDATE' AND payment_customer IS NULL
        AND OLD."collectionTransactionId" = NEW."collectionTransactionId"
        AND EXISTS (
          SELECT 1 FROM public."Transaction" t
          WHERE t.id = NEW."collectionTransactionId" AND t."storeId" = NEW."storeId"
            AND t."unregisteredParticipantId" = NEW.id
        )
        AND (
          OLD."customerId" IS NOT DISTINCT FROM NEW."customerId"
          OR (OLD."customerId" IS NULL AND OLD.status = 'PENDING' AND NEW.status = 'PENDING'
            AND NEW.revision = OLD.revision + 1 AND EXISTS (
              SELECT 1 FROM public."AuditLog" a
              WHERE a.id = current_setting('app.booking_paid_companion_identity', true)
                AND a."storeId" = NEW."storeId" AND a."targetType" = 'BookingParticipant'
                AND a."targetId" = NEW.id AND a.action = 'LINK_PAID_BOOKING_COMPANION'
                AND a."beforeJson"->>'revision' = OLD.revision::text
                AND a."afterJson"->>'customerId' = NEW."customerId"
                AND a."afterJson"->>'collectionTransactionId' = NEW."collectionTransactionId"
            ))
        )
      )$predicate$);
  END IF;

  SELECT pg_get_functiondef(to_regprocedure('public.booking_unregistered_receipt_guard()')) INTO definition;
  IF position('paid_companion_identity' IN COALESCE(definition, '')) = 0 THEN
    IF position(old_receipt IN COALESCE(definition, '')) = 0 THEN
      RAISE EXCEPTION 'Unrecognized unregistered receipt guard; review before upgrading';
    END IF;
    EXECUTE replace(definition, old_receipt, $predicate$WHERE p.id = NEW."unregisteredParticipantId"
        AND (p."customerId" IS NULL OR (TG_OP = 'UPDATE'
          AND OLD."unregisteredParticipantId" = NEW."unregisteredParticipantId")) -- paid_companion_identity$predicate$);
  END IF;
END;
$upgrade$;
COMMIT;
