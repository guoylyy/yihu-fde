-- 0.8.16 OKR 2.0 P2: 目标 / 规划模板(OKR-24: okr_templates 加 kind / is_public / role_tag / content_json / updated_at)。
-- 价值折算(OKR-23)不建表: 口径存 app_settings okr27.valueMethod(没有 = C), 数字实时算; 上次重算记在 okr27.valueRecalc

-- AlterTable
ALTER TABLE `okr_templates` ADD COLUMN `kind` VARCHAR(20) NOT NULL DEFAULT 'WEEKLY_OKR',
    ADD COLUMN `is_public` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `role_tag` VARCHAR(50) NULL,
    ADD COLUMN `content_json` JSON NULL,
    ADD COLUMN `updated_at` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `okr_templates_kind_is_public_idx` ON `okr_templates`(`kind`, `is_public`);
