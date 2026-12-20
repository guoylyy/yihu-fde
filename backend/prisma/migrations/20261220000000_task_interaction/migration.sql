-- 0.8.1 需求文档每个功能必须带「交互要求」: 功能落库时写 interaction_requirement(原文);
-- 入库时显式豁免(confirm waiveInteraction=true)的功能 interaction_waived=true, 列表 / 详情显示「交互待补」灰标
-- AlterTable
ALTER TABLE `tasks` ADD COLUMN `interaction_requirement` TEXT NULL,
    ADD COLUMN `interaction_waived` BOOLEAN NOT NULL DEFAULT false;
