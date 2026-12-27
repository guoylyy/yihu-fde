-- 0.8.21 功能(task)验收材料: 图片 / 视频验收证据。任务硬删时级联删除; 材料自身软删(deleted_at), 文件留在私有存储
-- CreateTable
CREATE TABLE `task_acceptance_file` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `task_id` BIGINT NOT NULL,
    `kind` VARCHAR(10) NOT NULL,
    `file_name` VARCHAR(255) NOT NULL,
    `mime` VARCHAR(100) NOT NULL,
    `size_bytes` BIGINT NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `storage_key` VARCHAR(500) NOT NULL,
    `uploaded_by` BIGINT NOT NULL,
    `uploaded_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,
    `deleted_by` BIGINT NULL,

    INDEX `task_acceptance_file_task_id_idx`(`task_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `task_acceptance_file` ADD CONSTRAINT `task_acceptance_file_task_id_fkey` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
