-- 0.8.15 OKR 2.0 P1-b: 对齐视图(OKR-21: okr_objectives.level / team_id + okr27_alignments)、风险提醒推送去重(OKR-20: okr27_risk_pushes)。导出(OKR-22)不改表

-- AlterTable
ALTER TABLE `okr_objectives` ADD COLUMN `level` VARCHAR(10) NOT NULL DEFAULT 'PERSONAL',
    ADD COLUMN `team_id` BIGINT NULL;

-- CreateTable
CREATE TABLE `okr27_alignments` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `objective_id` BIGINT NOT NULL,
    `parent_objective_id` BIGINT NOT NULL,
    `created_by` BIGINT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `okr27_alignments_objective_id_key`(`objective_id`),
    INDEX `okr27_alignments_parent_objective_id_idx`(`parent_objective_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `okr27_risk_pushes` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `rule` VARCHAR(20) NOT NULL,
    `day` DATE NOT NULL,
    `detail` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `okr27_risk_pushes_day_idx`(`day`),
    UNIQUE INDEX `okr27_risk_pushes_user_id_rule_day_key`(`user_id`, `rule`, `day`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `okr_objectives_level_period_id_idx` ON `okr_objectives`(`level`, `period_id`);

