-- 0.8.7 需求文档验收: 验收通过时间与人(requirement_doc) + 附件分档(requirement_doc_attachment.kind: FILE 辅助附件 / ACCEPTANCE 签字验收件)
ALTER TABLE `requirement_doc` ADD COLUMN `accepted_at` DATETIME(3) NULL,
    ADD COLUMN `accepted_by` BIGINT NULL;

ALTER TABLE `requirement_doc_attachment` ADD COLUMN `kind` VARCHAR(20) NOT NULL DEFAULT 'FILE';

CREATE INDEX `requirement_doc_attachment_doc_id_kind_idx` ON `requirement_doc_attachment`(`doc_id`, `kind`);
