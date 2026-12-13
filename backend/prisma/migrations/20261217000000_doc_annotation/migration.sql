-- 0.7.0 P2-b 需求文档标注(需求 4.5): 选中正文 → 单色高亮, 只标不评论; 偏移 = 渲染后正文纯文字里的字符区间, quote 兜底重新定位
-- CreateTable
CREATE TABLE `doc_annotation` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `doc_id` BIGINT NOT NULL,
    `doc_version` INTEGER NOT NULL,
    `anchor_ref` VARCHAR(255) NULL,
    `quote` VARCHAR(1000) NOT NULL,
    `start_offset` INTEGER NOT NULL,
    `end_offset` INTEGER NOT NULL,
    `author_id` BIGINT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolved_at` DATETIME(3) NULL,
    `resolved_by` BIGINT NULL,

    INDEX `doc_annotation_doc_id_idx`(`doc_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

