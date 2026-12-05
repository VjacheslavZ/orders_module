-- Generated ids (and every column referencing them) become native uuid columns:
-- 16 bytes instead of 36+ characters, validated by Postgres, faster indexes and joins.
-- products.id stays text: product ids are catalogue codes from the existing data.
--
-- Existing values that are already UUIDs are cast as they are. Any other value (the
-- original seed slugs such as cus_gb_alice) maps to md5(value)::uuid, a stable UUID.
-- Keys and references use the same function, so every relation survives.

CREATE FUNCTION "migration_text_to_uuid"(value text) RETURNS uuid
  LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT CASE
      WHEN value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN value::uuid
      ELSE md5(value)::uuid
    END
  $$;

-- Both sides of a foreign key must have the same type: drop, convert, re-create.
ALTER TABLE "customer_coupons" DROP CONSTRAINT "customer_coupons_customer_id_fkey";
ALTER TABLE "orders" DROP CONSTRAINT "orders_customer_id_fkey";
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_order_id_fkey";
ALTER TABLE "payment_attempts" DROP CONSTRAINT "payment_attempts_order_id_fkey";
ALTER TABLE "refunds" DROP CONSTRAINT "refunds_order_id_fkey";
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_order_id_fkey";

ALTER TABLE "customers"
  ALTER COLUMN "id" SET DATA TYPE UUID USING "migration_text_to_uuid"("id");

ALTER TABLE "customer_coupons"
  ALTER COLUMN "id" SET DATA TYPE UUID USING "migration_text_to_uuid"("id"),
  ALTER COLUMN "customer_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("customer_id"),
  ALTER COLUMN "reserved_by_order_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("reserved_by_order_id"),
  ALTER COLUMN "redeemed_by_order_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("redeemed_by_order_id");

ALTER TABLE "orders"
  ALTER COLUMN "id" SET DATA TYPE UUID USING "migration_text_to_uuid"("id"),
  ALTER COLUMN "customer_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("customer_id"),
  ALTER COLUMN "coupon_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("coupon_id");

ALTER TABLE "order_items"
  ALTER COLUMN "id" SET DATA TYPE UUID USING "migration_text_to_uuid"("id"),
  ALTER COLUMN "order_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("order_id");

ALTER TABLE "payment_attempts"
  ALTER COLUMN "id" SET DATA TYPE UUID USING "migration_text_to_uuid"("id"),
  ALTER COLUMN "order_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("order_id");

ALTER TABLE "refunds"
  ALTER COLUMN "id" SET DATA TYPE UUID USING "migration_text_to_uuid"("id"),
  ALTER COLUMN "order_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("order_id");

ALTER TABLE "notifications"
  ALTER COLUMN "id" SET DATA TYPE UUID USING "migration_text_to_uuid"("id"),
  ALTER COLUMN "order_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("order_id");

ALTER TABLE "customer_coupons" ADD CONSTRAINT "customer_coupons_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP FUNCTION "migration_text_to_uuid"(text);
