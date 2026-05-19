import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePersistenceFoundation1747699200000 implements MigrationInterface {
  public name = 'CreatePersistenceFoundation1747699200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "action_ledger_action_type_enum" AS ENUM ('bet', 'win', 'rollback')`,
    );
    await queryRunner.query(
      `CREATE TYPE "action_ledger_state_enum" AS ENUM ('applied', 'noop_prerolled_back', 'reversed')`,
    );

    await queryRunner.query(`
      CREATE TABLE "player_wallets" (
        "user_id" text NOT NULL,
        "currency" text NOT NULL,
        "balance_minor" bigint NOT NULL DEFAULT 0,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "pk_player_wallets_user_currency" PRIMARY KEY ("user_id", "currency"),
        CONSTRAINT "chk_player_wallets_balance_non_negative" CHECK ("balance_minor" >= 0),
        CONSTRAINT "chk_player_wallets_user_id_not_empty" CHECK (char_length(trim("user_id")) > 0),
        CONSTRAINT "chk_player_wallets_currency_not_empty" CHECK (char_length(trim("currency")) > 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "game_rounds" (
        "game_id" text NOT NULL,
        "user_id" text NOT NULL,
        "currency" text NOT NULL,
        "game" text NOT NULL,
        "finished" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "pk_game_rounds_game_user_currency" PRIMARY KEY ("game_id", "user_id", "currency"),
        CONSTRAINT "chk_game_rounds_game_id_not_empty" CHECK (char_length(trim("game_id")) > 0),
        CONSTRAINT "chk_game_rounds_user_id_not_empty" CHECK (char_length(trim("user_id")) > 0),
        CONSTRAINT "chk_game_rounds_currency_not_empty" CHECK (char_length(trim("currency")) > 0),
        CONSTRAINT "chk_game_rounds_game_not_empty" CHECK (char_length(trim("game")) > 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "action_ledger" (
        "action_id" uuid NOT NULL,
        "tx_id" uuid NOT NULL,
        "user_id" text NOT NULL,
        "currency" text NOT NULL,
        "game_id" text NOT NULL,
        "game" text NOT NULL,
        "action_type" "action_ledger_action_type_enum" NOT NULL,
        "amount_minor" bigint,
        "original_action_id" uuid,
        "state" "action_ledger_state_enum" NOT NULL DEFAULT 'applied',
        "processed_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "rolled_back_by_action_id" uuid,
        CONSTRAINT "pk_action_ledger_action_id" PRIMARY KEY ("action_id"),
        CONSTRAINT "uq_action_ledger_tx_id" UNIQUE ("tx_id"),
        CONSTRAINT "chk_action_ledger_amount_non_negative" CHECK ("amount_minor" IS NULL OR "amount_minor" >= 0),
        CONSTRAINT "chk_action_ledger_user_id_not_empty" CHECK (char_length(trim("user_id")) > 0),
        CONSTRAINT "chk_action_ledger_currency_not_empty" CHECK (char_length(trim("currency")) > 0),
        CONSTRAINT "chk_action_ledger_game_id_not_empty" CHECK (char_length(trim("game_id")) > 0),
        CONSTRAINT "chk_action_ledger_game_not_empty" CHECK (char_length(trim("game")) > 0),
        CONSTRAINT "chk_action_ledger_action_payload" CHECK (
          (
            "action_type" = 'rollback'
            AND "amount_minor" IS NULL
            AND "original_action_id" IS NOT NULL
          )
          OR
          (
            "action_type" IN ('bet', 'win')
            AND "amount_minor" IS NOT NULL
            AND "original_action_id" IS NULL
          )
        )
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "pending_rollbacks" (
        "original_action_id" uuid NOT NULL,
        "rollback_action_id" uuid NOT NULL,
        "user_id" text NOT NULL,
        "currency" text NOT NULL,
        "game_id" text NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "pk_pending_rollbacks_original_action_id" PRIMARY KEY ("original_action_id"),
        CONSTRAINT "uq_pending_rollbacks_rollback_action_id" UNIQUE ("rollback_action_id"),
        CONSTRAINT "chk_pending_rollbacks_user_id_not_empty" CHECK (char_length(trim("user_id")) > 0),
        CONSTRAINT "chk_pending_rollbacks_currency_not_empty" CHECK (char_length(trim("currency")) > 0),
        CONSTRAINT "chk_pending_rollbacks_game_id_not_empty" CHECK (char_length(trim("game_id")) > 0)
      )
    `);

    await queryRunner.query(
      `CREATE INDEX "idx_action_ledger_processed_user_currency" ON "action_ledger" ("processed_at", "user_id", "currency")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_action_ledger_user_currency_processed" ON "action_ledger" ("user_id", "currency", "processed_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_action_ledger_game_processed" ON "action_ledger" ("game_id", "processed_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_action_ledger_original_action_id_not_null" ON "action_ledger" ("original_action_id") WHERE "original_action_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_action_ledger_rollback_original_action_id" ON "action_ledger" ("original_action_id") WHERE "action_type" = 'rollback'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_action_ledger_rolled_back_by_action_id" ON "action_ledger" ("rolled_back_by_action_id") WHERE "rolled_back_by_action_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_pending_rollbacks_user_currency_game" ON "pending_rollbacks" ("user_id", "currency", "game_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."idx_pending_rollbacks_user_currency_game"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."uq_action_ledger_rolled_back_by_action_id"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."uq_action_ledger_rollback_original_action_id"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_action_ledger_original_action_id_not_null"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_action_ledger_game_processed"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_action_ledger_user_currency_processed"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_action_ledger_processed_user_currency"`,
    );
    await queryRunner.query(`DROP TABLE "pending_rollbacks"`);
    await queryRunner.query(`DROP TABLE "action_ledger"`);
    await queryRunner.query(`DROP TABLE "game_rounds"`);
    await queryRunner.query(`DROP TABLE "player_wallets"`);
    await queryRunner.query(`DROP TYPE "public"."action_ledger_state_enum"`);
    await queryRunner.query(
      `DROP TYPE "public"."action_ledger_action_type_enum"`,
    );
  }
}
