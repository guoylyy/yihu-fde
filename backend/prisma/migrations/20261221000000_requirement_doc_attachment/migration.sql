-- 0.8.2 需求文档辅助附件(html / pdf / excel 等): 每个文档最多 20 个, 单个 20 MB; 文档硬删时级联删除, 附件自身软删(deleted_at)
-- CreateTable
CREATE TABLE `requirement_doc_attachment` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `doc_id` BIGINT NOT NULL,
    `file_name` VARCHAR(255) NOT NULL,
    `mime` VARCHAR(120) NOT NULL,
    `size_bytes` INTEGER NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `storage_key` VARCHAR(500) NOT NULL,
    `uploaded_by` BIGINT NOT NULL,
    `uploaded_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,
    `deleted_by` BIGINT NULL,

    INDEX `requirement_doc_attachment_doc_id_idx`(`doc_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `requirement_doc_attachment` ADD CONSTRAINT `requirement_doc_attachment_doc_id_fkey` FOREIGN KEY (`doc_id`) REFERENCES `requirement_doc`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

