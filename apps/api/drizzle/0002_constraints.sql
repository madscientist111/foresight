-- Custom SQL migration file, put your code below! --
-- Exclusion constraints Drizzle cannot express (btree_gist comes from 0000_extensions).
-- All are DEFERRABLE INITIALLY DEFERRED, so a correction can insert and supersede in one
-- transaction in any order; ranges are daterange(valid_from, valid_to) with [) bounds and a null
-- valid_to is open-ended. The API maps these constraint names to typed errors.
ALTER TABLE "category_defaults" ADD CONSTRAINT "category_defaults_no_overlap"
  EXCLUDE USING gist ("company_id" WITH =, "category_id" WITH =, daterange("valid_from", "valid_to") WITH &&)
  WHERE ("superseded_at" IS NULL)
  DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "employee_versions" ADD CONSTRAINT "employee_versions_no_overlap"
  EXCLUDE USING gist ("company_id" WITH =, "employee_id" WITH =, daterange("valid_from", "valid_to") WITH &&)
  WHERE ("superseded_at" IS NULL)
  DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "group_memberships" ADD CONSTRAINT "group_memberships_no_overlap"
  EXCLUDE USING gist ("company_id" WITH =, "group_id" WITH =, "employee_id" WITH =, daterange("valid_from", "valid_to") WITH &&)
  WHERE ("superseded_at" IS NULL)
  DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_no_overlap"
  EXCLUDE USING gist ("company_id" WITH =, "rule_id" WITH =, daterange("valid_from", "valid_to") WITH &&)
  WHERE ("superseded_at" IS NULL)
  DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "overrides" ADD CONSTRAINT "overrides_no_overlap_per_policy"
  EXCLUDE USING gist ("company_id" WITH =, "employee_id" WITH =, "policy_id" WITH =, daterange("valid_from", "valid_to") WITH &&)
  WHERE ("superseded_at" IS NULL)
  DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "overrides" ADD CONSTRAINT "overrides_one_pin_per_category"
  EXCLUDE USING gist ("company_id" WITH =, "employee_id" WITH =, "category_id" WITH =, daterange("valid_from", "valid_to") WITH &&)
  WHERE ("superseded_at" IS NULL AND "kind" = 'pin' AND "single")
  DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "policy_assignments" ADD CONSTRAINT "policy_assignments_one_per_category"
  EXCLUDE USING gist ("company_id" WITH =, "employee_id" WITH =, "category_id" WITH =, daterange("valid_from", "valid_to") WITH &&)
  WHERE ("single")
  DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "policy_assignments" ADD CONSTRAINT "policy_assignments_no_overlap_per_policy"
  EXCLUDE USING gist ("company_id" WITH =, "employee_id" WITH =, "policy_id" WITH =, daterange("valid_from", "valid_to") WITH &&)
  DEFERRABLE INITIALLY DEFERRED;
