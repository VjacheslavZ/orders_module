-- Product ids become native uuid columns too, like every other id
-- (see 20261204201945_native_uuid_ids).
--
-- Existing values that are already UUIDs are cast as they are. Any other value (the
-- original seed codes such as prd_oak_desk) maps to md5(value)::uuid, a stable UUID.
-- products.id and order_items.product_id use the same function, so order lines keep
-- pointing at their products.

CREATE FUNCTION "migration_text_to_uuid"(value text) RETURNS uuid
  LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT CASE
      WHEN value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN value::uuid
      ELSE md5(value)::uuid
    END
  $$;

-- Both sides of a foreign key must have the same type: drop, convert, re-create.
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_product_id_fkey";

ALTER TABLE "products"
  ALTER COLUMN "id" SET DATA TYPE UUID USING "migration_text_to_uuid"("id");

ALTER TABLE "order_items"
  ALTER COLUMN "product_id" SET DATA TYPE UUID USING "migration_text_to_uuid"("product_id");

ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP FUNCTION "migration_text_to_uuid"(text);
