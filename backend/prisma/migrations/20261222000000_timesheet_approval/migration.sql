-- 0.8.5 工时审批台: 最近一次驳回留痕 + 提交时间 + 回复表
-- AlterTable
ALTER TABLE `timesheets` ADD COLUMN `last_reject_reason` VARCHAR(500) NULL,
    ADD COLUMN `last_rejected_by` BIGINT NULL,
    ADD COLUMN `last_rejected_at` DATETIME(3) NULL,
    ADD COLUMN `submitted_at` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `timesheets_status_work_date_idx` ON `timesheets`(`status`, `work_date`);

-- CreateTable
CREATE TABLE `timesheet_comment` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `timesheet_id` BIGINT NOT NULL,
    `author_id` BIGINT NOT NULL,
    `content` VARCHAR(1000) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,

    INDEX `timesheet_comment_timesheet_id_created_at_idx`(`timesheet_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `timesheet_comment` ADD CONSTRAINT `timesheet_comment_timesheet_id_fkey` FOREIGN KEY (`timesheet_id`) REFERENCES `timesheets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
