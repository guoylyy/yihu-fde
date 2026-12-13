-- 0.7.0 P1-b2 行级评论: 选中原文片段 + @ 到的人(只存关系, 本期不发通知)
ALTER TABLE `doc_comment` ADD COLUMN `anchor_quote` VARCHAR(500) NULL,
    ADD COLUMN `mentioned_user_ids` JSON NULL;
