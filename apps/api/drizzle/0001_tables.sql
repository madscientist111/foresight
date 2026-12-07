CREATE TYPE "public"."actor_type" AS ENUM('user', 'system');--> statement-breakpoint
CREATE TYPE "public"."assignment_source" AS ENUM('rule', 'override', 'default');--> statement-breakpoint
CREATE TYPE "public"."cardinality" AS ENUM('one', 'many');--> statement-breakpoint
CREATE TYPE "public"."condition_group_kind" AS ENUM('include', 'exclude');--> statement-breakpoint
CREATE TYPE "public"."employment_type" AS ENUM('full_time', 'part_time', 'contractor', 'intern');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'done', 'failed', 'merged');--> statement-breakpoint
CREATE TYPE "public"."member_role" AS ENUM('owner', 'hr_admin', 'employee');--> statement-breakpoint
CREATE TYPE "public"."override_kind" AS ENUM('pin', 'block');--> statement-breakpoint
CREATE TYPE "public"."pay_type" AS ENUM('salaried', 'hourly');--> statement-breakpoint
CREATE TYPE "public"."position_type" AS ENUM('ic', 'manager');--> statement-breakpoint
CREATE TYPE "public"."work_mode" AS ENUM('remote', 'office', 'hybrid');--> statement-breakpoint
CREATE TABLE "employee_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"employment_type" "employment_type" NOT NULL,
	"pay_type" "pay_type" NOT NULL,
	"country" char(2) NOT NULL,
	"state" text,
	"department_id" uuid NOT NULL,
	"work_location_id" uuid,
	"position_type" "position_type" NOT NULL,
	"position_level" integer NOT NULL,
	"work_mode" "work_mode" NOT NULL,
	"manager_id" uuid,
	"hire_date" date NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone,
	"recorded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_versions_valid_range_ck" CHECK ("employee_versions"."valid_to" is null or "employee_versions"."valid_to" > "employee_versions"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"user_id" text,
	"full_name" text NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_memberships" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"group_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"recorded_at" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_memberships_valid_range_ck" CHECK ("group_memberships"."valid_to" is null or "group_memberships"."valid_to" > "group_memberships"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "overrides" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"single" boolean NOT NULL,
	"kind" "override_kind" NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"reason" text NOT NULL,
	"created_by" text,
	"recorded_at" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "overrides_valid_range_ck" CHECK ("overrides"."valid_to" is null or "overrides"."valid_to" > "overrides"."valid_from"),
	CONSTRAINT "overrides_block_not_single_ck" CHECK (not ("overrides"."kind" = 'block' and "overrides"."single"))
);
--> statement-breakpoint
CREATE TABLE "rule_condition_groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"rule_version_id" uuid NOT NULL,
	"kind" "condition_group_kind" NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rule_conditions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"group_id" uuid NOT NULL,
	"rule_version_id" uuid NOT NULL,
	"field" text NOT NULL,
	"operator" text NOT NULL,
	"values" jsonb NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rule_version_policies" (
	"rule_version_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"company_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_version_policies_pkey" PRIMARY KEY("rule_version_id","policy_id")
);
--> statement-breakpoint
CREATE TABLE "rule_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"rule_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"priority" integer,
	"recorded_at" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_versions_valid_range_ck" CHECK ("rule_versions"."valid_to" is null or "rule_versions"."valid_to" > "rule_versions"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignment_changes" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "assignment_changes_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"company_id" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"effective_date" date NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"job_id" uuid,
	"cause_event_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policy_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"single" boolean NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"source" "assignment_source" NOT NULL,
	"reason" jsonb NOT NULL,
	"job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_assignments_valid_range_ck" CHECK ("policy_assignments"."valid_to" is null or "policy_assignments"."valid_to" > "policy_assignments"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"cardinality" "cardinality" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "category_defaults" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"category_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"recorded_at" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_defaults_valid_range_ck" CHECK ("category_defaults"."valid_to" is null or "category_defaults"."valid_to" > "category_defaults"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_locations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"name" text NOT NULL,
	"country" char(2) NOT NULL,
	"state" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor_id" text,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nightly_runs" (
	"company_id" text NOT NULL,
	"run_date" date NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nightly_runs_pkey" PRIMARY KEY("company_id","run_date")
);
--> statement-breakpoint
CREATE TABLE "recompute_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"scope" jsonb NOT NULL,
	"scope_key" text,
	"batch_of" uuid,
	"cause_event_id" uuid,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"run_after" timestamp with time zone NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by" text,
	"error" text,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "employee_versions" ADD CONSTRAINT "employee_versions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_versions" ADD CONSTRAINT "employee_versions_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_versions" ADD CONSTRAINT "employee_versions_work_location_id_work_locations_id_fk" FOREIGN KEY ("work_location_id") REFERENCES "public"."work_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_versions" ADD CONSTRAINT "employee_versions_manager_id_employees_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_memberships" ADD CONSTRAINT "group_memberships_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_memberships" ADD CONSTRAINT "group_memberships_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overrides" ADD CONSTRAINT "overrides_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overrides" ADD CONSTRAINT "overrides_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overrides" ADD CONSTRAINT "overrides_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_condition_groups" ADD CONSTRAINT "rule_condition_groups_rule_version_id_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_conditions" ADD CONSTRAINT "rule_conditions_group_id_rule_condition_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."rule_condition_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_conditions" ADD CONSTRAINT "rule_conditions_rule_version_id_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_version_policies" ADD CONSTRAINT "rule_version_policies_rule_version_id_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_version_policies" ADD CONSTRAINT "rule_version_policies_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_changes" ADD CONSTRAINT "assignment_changes_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_changes" ADD CONSTRAINT "assignment_changes_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_changes" ADD CONSTRAINT "assignment_changes_job_id_recompute_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."recompute_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_changes" ADD CONSTRAINT "assignment_changes_cause_event_id_events_id_fk" FOREIGN KEY ("cause_event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_assignments" ADD CONSTRAINT "policy_assignments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_assignments" ADD CONSTRAINT "policy_assignments_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_assignments" ADD CONSTRAINT "policy_assignments_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_assignments" ADD CONSTRAINT "policy_assignments_job_id_recompute_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."recompute_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_defaults" ADD CONSTRAINT "category_defaults_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_defaults" ADD CONSTRAINT "category_defaults_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recompute_jobs" ADD CONSTRAINT "recompute_jobs_batch_of_recompute_jobs_id_fk" FOREIGN KEY ("batch_of") REFERENCES "public"."recompute_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recompute_jobs" ADD CONSTRAINT "recompute_jobs_cause_event_id_events_id_fk" FOREIGN KEY ("cause_event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_versions_employee_from_idx" ON "employee_versions" USING btree ("company_id","employee_id","valid_from");--> statement-breakpoint
CREATE INDEX "employee_versions_manager_idx" ON "employee_versions" USING btree ("company_id","manager_id");--> statement-breakpoint
CREATE INDEX "employee_versions_hire_date_idx" ON "employee_versions" USING btree ("company_id","hire_date");--> statement-breakpoint
CREATE INDEX "employee_versions_current_valid_to_idx" ON "employee_versions" USING btree ("company_id","valid_to") WHERE "employee_versions"."superseded_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "employees_company_email_uq" ON "employees" USING btree ("company_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_company_user_uq" ON "employees" USING btree ("company_id","user_id") WHERE "employees"."user_id" is not null;--> statement-breakpoint
CREATE INDEX "group_memberships_employee_from_idx" ON "group_memberships" USING btree ("company_id","employee_id","valid_from");--> statement-breakpoint
CREATE INDEX "group_memberships_current_valid_to_idx" ON "group_memberships" USING btree ("company_id","valid_to") WHERE "group_memberships"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "overrides_employee_from_idx" ON "overrides" USING btree ("company_id","employee_id","valid_from");--> statement-breakpoint
CREATE INDEX "overrides_current_valid_to_idx" ON "overrides" USING btree ("company_id","valid_to") WHERE "overrides"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "rule_conditions_field_idx" ON "rule_conditions" USING btree ("company_id","field");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_versions_rule_version_uq" ON "rule_versions" USING btree ("company_id","rule_id","version");--> statement-breakpoint
CREATE INDEX "rule_versions_current_valid_to_idx" ON "rule_versions" USING btree ("company_id","valid_to") WHERE "rule_versions"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "assignment_changes_seq_idx" ON "assignment_changes" USING btree ("company_id","seq");--> statement-breakpoint
CREATE INDEX "assignment_changes_effective_idx" ON "assignment_changes" USING btree ("company_id","effective_date");--> statement-breakpoint
CREATE INDEX "assignment_changes_employee_category_idx" ON "assignment_changes" USING btree ("company_id","employee_id","category_id");--> statement-breakpoint
CREATE INDEX "policy_assignments_employee_from_idx" ON "policy_assignments" USING btree ("company_id","employee_id","valid_from");--> statement-breakpoint
CREATE INDEX "policy_assignments_policy_from_idx" ON "policy_assignments" USING btree ("company_id","policy_id","valid_from");--> statement-breakpoint
CREATE UNIQUE INDEX "categories_company_key_uq" ON "categories" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "departments_live_name_uq" ON "departments" USING btree ("company_id","name") WHERE "departments"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "groups_live_name_uq" ON "groups" USING btree ("company_id","name") WHERE "groups"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "policies_live_name_uq" ON "policies" USING btree ("company_id","category_id","name") WHERE "policies"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "work_locations_live_name_uq" ON "work_locations" USING btree ("company_id","name") WHERE "work_locations"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "events_entity_idx" ON "events" USING btree ("company_id","entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "events_created_idx" ON "events" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "recompute_jobs_claim_idx" ON "recompute_jobs" USING btree ("status","run_after","id");--> statement-breakpoint
CREATE INDEX "recompute_jobs_batch_of_idx" ON "recompute_jobs" USING btree ("company_id","batch_of");--> statement-breakpoint
CREATE UNIQUE INDEX "recompute_jobs_queued_scope_uq" ON "recompute_jobs" USING btree ("company_id","scope_key") WHERE "recompute_jobs"."status" = 'queued';