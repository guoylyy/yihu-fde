-- 0.8.11 OKR 2.0(okr27) P0-b1: 工时自动匹配(OKR-11)+ 自动达成计算与月结(OKR-12)+ 我的 OKR 树(OKR-14)
-- ① tasks.verified_at: 转 VERIFIED 时写(AUTO_FEATURES 按验收时间落到周期里); 存量 VERIFIED 从活动记录(activities action=verified)回填, 回填不了的取 updated_at
-- ② okr27_kr_snapshots: 月 / 季 / 年结算快照(次月 5 日 02:00), 结算后数字固定; detail = 参与计算的工时 id / 功能 id
-- ③ okr27_plan_suggestions: 计划外工时「加入下周规划」先存成下周建议(完整的下周建议是 OKR-10, 0.8.12)

-- AlterTable
ALTER TABLE `tasks` ADD COLUMN `verified_at` DATETIME(3) NULL;
CREATE INDEX `tasks_verified_at_idx` ON `tasks`(`verified_at`);

-- Backfill
UPDATE `tasks` t
LEFT JOIN (
    SELECT `entity_id`, MAX(`created_at`) AS `at` FROM `activities`
    WHERE `entity` = 'task' AND `action` = 'verified' GROUP BY `entity_id`
) a ON a.`entity_id` = t.`id`
SET t.`verified_at` = COALESCE(a.`at`, t.`updated_at`)
WHERE t.`status` = 'VERIFIED' AND t.`verified_at` IS NULL;

-- CreateTable
CREATE TABLE `okr27_kr_snapshots` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `kr_id` BIGINT NOT NULL,
    `period_id` BIGINT NOT NULL,
    `owner_id` BIGINT NOT NULL,
    `kind` VARCHAR(10) NOT NULL DEFAULT 'SETTLED',
    `value` DOUBLE NULL,
    `target` DOUBLE NULL,
    `progress` DOUBLE NULL,
    `detail` JSON NULL,
    `computed_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `okr27_kr_snapshots_kr_id_period_id_kind_key`(`kr_id`, `period_id`, `kind`),
    INDEX `okr27_kr_snapshots_period_id_idx`(`period_id`),
    INDEX `okr27_kr_snapshots_owner_id_idx`(`owner_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `okr27_plan_suggestions` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `period_id` BIGINT NOT NULL,
    `target_key` VARCHAR(40) NOT NULL,
    `kind` VARCHAR(10) NOT NULL,
    `task_id` BIGINT NULL,
    `project_id` BIGINT NULL,
    `work_category` VARCHAR(20) NULL,
    `source_timesheet_id` BIGINT NULL,
    `source_week` VARCHAR(10) NULL,
    `hours` DECIMAL(5, 2) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `okr27_plan_suggestions_user_id_period_id_target_key_key`(`user_id`, `period_id`, `target_key`),
    INDEX `okr27_plan_suggestions_period_id_idx`(`period_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
