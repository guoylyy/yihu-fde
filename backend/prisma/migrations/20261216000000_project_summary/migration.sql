-- 0.7.0 P2-b 项目总结: 只存人写的一句话结论 / 补充说明; 同一项目同一期间(YYYY-MM)唯一, 覆盖保存(改动进 audit_logs)
-- CreateTable
CREATE TABLE `project_summary` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `project_id` BIGINT NOT NULL,
    `period` VARCHAR(7) NOT NULL,
    `headline` VARCHAR(200) NOT NULL DEFAULT '',
    `note` TEXT NULL,
    `created_by` BIGINT NOT NULL,
    `updated_by` BIGINT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `project_summary_project_id_period_key`(`project_id`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

