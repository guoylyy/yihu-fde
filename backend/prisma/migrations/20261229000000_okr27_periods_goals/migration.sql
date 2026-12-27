-- 0.8.9 OKR 2.0(2027, okr27) P0-a1: 四层周期 + 年 / 季 / 月目标 + 自动 KR 类型
-- okr_objectives.cycle_id 改可空(年 / 季 / 月 O 挂 period_id); metric_type 加宽到 20(AUTO_FEATURES 13 个字符)
-- AlterTable
ALTER TABLE `okr_objectives` ADD COLUMN `parent_objective_id` BIGINT NULL,
    ADD COLUMN `period_id` BIGINT NULL,
    MODIFY `cycle_id` BIGINT NULL;

-- AlterTable
ALTER TABLE `okr_key_results` ADD COLUMN `auto_computed_at` DATETIME(3) NULL,
    ADD COLUMN `auto_progress` DOUBLE NULL,
    ADD COLUMN `auto_value` DOUBLE NULL,
    ADD COLUMN `parent_kr_id` BIGINT NULL,
    ADD COLUMN `rollup_weight` DOUBLE NULL,
    MODIFY `metric_type` VARCHAR(20) NOT NULL DEFAULT 'BINARY';

-- AlterTable
ALTER TABLE `okr_plan_changes` ADD COLUMN `period_id` BIGINT NULL,
    MODIFY `cycle_id` BIGINT NULL;

-- AlterTable
ALTER TABLE `okr_plan_audit` ADD COLUMN `period_id` BIGINT NULL,
    MODIFY `cycle_id` BIGINT NULL;

-- CreateTable
CREATE TABLE `okr27_periods` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `type` VARCHAR(10) NOT NULL,
    `year` INTEGER NOT NULL,
    `seq` INTEGER NOT NULL,
    `start_date` DATE NOT NULL,
    `end_date` DATE NOT NULL,
    `parent_id` BIGINT NULL,
    `month_of_week` INTEGER NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'UPCOMING',
    `settled_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `okr27_periods_parent_id_idx`(`parent_id`),
    UNIQUE INDEX `okr27_periods_type_year_seq_key`(`type`, `year`, `seq`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `okr27_goal_states` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `period_id` BIGINT NOT NULL,
    `owner_id` BIGINT NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    `submitted_at` DATETIME(3) NULL,
    `submitted_by` BIGINT NULL,
    `confirmed_at` DATETIME(3) NULL,
    `confirmed_by` BIGINT NULL,
    `locked_at` DATETIME(3) NULL,
    `locked_by` BIGINT NULL,
    `operator_id` BIGINT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `okr27_goal_states_owner_id_idx`(`owner_id`),
    UNIQUE INDEX `okr27_goal_states_period_id_owner_id_key`(`period_id`, `owner_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `okr_objectives_period_id_owner_id_idx` ON `okr_objectives`(`period_id`, `owner_id`);

-- CreateIndex
CREATE INDEX `okr_key_results_parent_kr_id_idx` ON `okr_key_results`(`parent_kr_id`);

-- CreateIndex
CREATE INDEX `okr_plan_changes_period_id_owner_id_status_idx` ON `okr_plan_changes`(`period_id`, `owner_id`, `status`);

-- CreateIndex
CREATE INDEX `okr_plan_audit_period_id_owner_id_created_at_idx` ON `okr_plan_audit`(`period_id`, `owner_id`, `created_at`);

-- AddForeignKey
ALTER TABLE `okr_objectives` ADD CONSTRAINT `okr_objectives_period_id_fkey` FOREIGN KEY (`period_id`) REFERENCES `okr27_periods`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- app_settings: 新体系起始日(OKR-16 切换开关用, 本单只登记默认值)
INSERT IGNORE INTO `app_settings` (`key`, `value`, `updated_at`) VALUES ('okr27.startDate', '2027-01-01', CURRENT_TIMESTAMP(3));
