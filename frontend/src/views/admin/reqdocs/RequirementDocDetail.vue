<template>
  <div class="rdd-page" :class="{ 'is-voided': doc?.voided }" data-test="rdd-page">
    <div class="rdd-crumb">
      <router-link :to="backTo" class="rdd-back"><el-icon><ArrowLeft /></el-icon>{{ $t('reqdoc.back_list') }}</router-link>
      <span v-if="project" class="rdd-proj">{{ project.code }} {{ project.name }}</span>
    </div>

    <el-skeleton v-if="loading && !doc" :rows="8" animated />
    <el-result v-else-if="loadError" icon="warning" :title="loadError">
      <template #extra><el-button @click="load">{{ $t('common.retry') }}</el-button></template>
    </el-result>

    <template v-else-if="doc">
      <!-- 0.7.7 已作废: 顶部红条「已作废 · 原因 · 时间 · 操作人」, 文档只读 -->
      <div v-if="doc.voided" class="rdd-void-bar" role="status" data-test="rdd-voided-bar">
        <b class="rdd-void-label">{{ $t('reqdoc.voided_label') }}</b>
        <span class="rdd-void-reason" data-test="rdd-voided-reason">{{ doc.voidReason }}</span>
        <span class="rdd-void-meta">{{ fmtTime(doc.voidedAt) }} · {{ $t('reqdoc.voided_by', { name: doc.voidedByName || '—' }) }}</span>
        <span class="rdd-void-meta">{{ $t(`reqdoc.voided_handle.${doc.voidHandleFunctions || 'DETACH'}`) }}</span>
      </div>
      <!-- 0.7.7 作废审批中: 黄条(申请人 / 时间 / 原因 / 功能处理) + 审批人可批 / 驳 -->
      <div v-else-if="doc.voidRequest" class="rdd-voidreq-bar" role="status" data-test="rdd-void-pending-bar">
        <div class="rdd-voidreq-text">
          <b>{{ $t('reqdoc.void_pending_label') }}</b>
          <span>{{ $t('reqdoc.void_pending_who', { name: doc.voidRequest.requestedByName || '—', time: fmtTime(doc.voidRequest.requestedAt) }) }}</span>
          <span>{{ $t(`reqdoc.void_handle_opt.${doc.voidRequest.handleFunctions}`) }}</span>
          <div class="rdd-voidreq-reason" data-test="rdd-void-pending-reason">「{{ doc.voidRequest.reason }}」</div>
        </div>
        <div v-if="doc.viewer?.canDecideVoid" class="rdd-voidreq-acts">
          <el-button type="danger" size="small" :loading="busy === 'void-approve'" data-test="rdd-void-approve" @click="doApproveVoid">
            {{ doc.viewer.selfDecideVoid ? $t('reqdoc.btn_void_approve_self') : $t('reqdoc.btn_void_approve') }}
          </el-button>
          <el-button size="small" :loading="busy === 'void-reject'" data-test="rdd-void-reject" @click="doRejectVoid">{{ $t('reqdoc.btn_void_reject') }}</el-button>
        </div>
      </div>
      <!-- 头部: 标题 / 状态 / 版本 / 人 + 按钮 -->
      <header class="rdd-head" data-test="rdd-head">
        <div class="rdd-head-main">
          <div class="rdd-title-row">
            <span class="rdd-no">{{ doc.docNo }}</span>
            <h1 class="rdd-title" data-test="rdd-title">{{ doc.title }}</h1>
          </div>
          <div class="rdd-badges">
            <el-tag :type="statusTag(doc.status)" effect="light" data-test="rdd-status">{{ $t(statusKey(doc.status)) }}</el-tag>
            <el-tag type="info" effect="plain">{{ $t('reqdoc.version', { v: doc.version }) }}</el-tag>
            <el-tag v-if="doc.docType !== 'MD'" type="info" effect="plain">{{ $t(`reqdoc.doc_type.${doc.docType}`) }}</el-tag>
            <span class="rdd-people">
              <span v-if="!doc.submittedByName || doc.submittedByName !== doc.createdByName" data-test="rdd-creator">{{ $t('reqdoc.created_by', { name: doc.createdByName || '—' }) }}</span>
              <!-- 0.8.8 提交人 / 批准人挪到下面的信息行; 这里只留创建人与驳回人 -->
              <span v-if="lastDecision && lastDecision.action === 'REJECT'" data-test="rdd-decider">{{ $t('reqdoc.rejected_by', { name: lastDecision.operatorName, time: fmtTime(lastDecision.decidedAt) }) }}</span>
            </span>
          </div>
          <!-- 0.8.8 信息行: 提交人 · 批准人(日期) · 负责人(可改派) · 执行状态 + 标记已上线 / 撤回上线 -->
          <ReqDocExecRow :doc="doc" @changed="reload" @need-acceptance="focusAcceptance" />
          <!-- 0.8.6 时间跨度: 提出 X · 开始 Y · 上线 Z(跨度 N 天 · 进行中 / 未开始 / 已逾期 N 天); 老文档「未填」+ 补录入口 -->
          <div class="rdd-timeline" :class="{ unset: !tl.filled }" data-test="rdd-timeline">
            <template v-if="tl.filled">
              <span class="rdd-tl-dates" data-test="rdd-tl-dates">{{ $t('reqdocTime.head_line', { p: tl.proposedAt, s: tl.startedAt, l: tl.launchAt }) }}</span>
              <span class="rdd-tl-span">（{{ $t('reqdocTime.head_span', { n: tl.spanDays }) }}<template v-if="tlBadge"> · <span :class="`rdd-tl-phase tone-${tlBadge.tone}`" data-test="rdd-tl-phase">{{ $t(tlBadge.key, tlBadge.params) }}</span></template>）</span>
            </template>
            <span v-else class="rdd-tl-unset" data-test="rdd-tl-unset">{{ $t('reqdocTime.head_unset') }}</span>
            <el-button v-if="doc.viewer?.canEditTimeline" link type="primary" size="small" class="rdd-tl-edit" data-test="rdd-tl-edit" @click="timelineOpen = true">
              {{ $t(tl.filled ? 'reqdocTime.btn_edit' : 'reqdocTime.btn_backfill') }}
            </el-button>
          </div>
          <div v-if="acts.waitingReview" class="rdd-wait">{{ $t('reqdoc.waiting_review') }}</div>
          <div v-if="acts.selfApprove" class="rdd-self-hint" data-test="rdd-self-hint">{{ $t('reqdoc.self_approve_hint') }}</div>
          <div v-if="doc.status === 'REJECTED' && lastDecision?.comment" class="rdd-reject-note">「{{ lastDecision.comment }}」</div>
          <div v-if="doc.status === 'APPROVED'" class="rdd-readonly" data-test="rdd-readonly">{{ $t('reqdoc.approved_readonly') }}</div>
        </div>
        <div class="rdd-actions" data-test="rdd-actions">
          <el-button v-if="acts.edit" :icon="Edit" data-test="rdd-edit" @click="editOpen = true">{{ $t('reqdoc.btn_edit') }}</el-button>
          <el-button v-else-if="acts.editLocked" :icon="Edit" data-test="rdd-edit-locked" @click="explainNewVersion">{{ $t('reqdoc.btn_edit') }}</el-button>
          <el-tooltip v-if="acts.submit && submitBlocked" :content="$t('reqdocCheck.submit_blocked_tip')" placement="bottom">
            <span><el-button type="primary" data-test="rdd-submit" disabled>{{ $t('reqdoc.btn_submit') }}</el-button></span>
          </el-tooltip>
          <el-button v-else-if="acts.submit" type="primary" data-test="rdd-submit" :loading="busy === 'submit'" @click="doSubmit">{{ $t('reqdoc.btn_submit') }}</el-button>
          <el-tooltip v-if="acts.approve && acts.selfApprove" :content="$t('reqdoc.self_approve_hint')" placement="bottom">
            <el-button type="success" data-test="rdd-approve" data-self="1" :loading="busy === 'approve'" @click="doApprove">{{ $t('reqdoc.btn_approve_self') }}</el-button>
          </el-tooltip>
          <el-button v-else-if="acts.approve" type="success" data-test="rdd-approve" :loading="busy === 'approve'" @click="doApprove">{{ $t('reqdoc.btn_approve') }}</el-button>
          <el-button v-if="acts.reject" type="danger" plain data-test="rdd-reject" :loading="busy === 'reject'" @click="doReject">{{ $t('reqdoc.btn_reject') }}</el-button>
          <el-button v-if="acts.revoke" data-test="rdd-revoke" :loading="busy === 'revoke'" @click="doRevoke">{{ $t('reqdoc.btn_revoke') }}</el-button>
          <el-tooltip v-if="acts.reparseDocx" :content="$t('reqdoc.reparse_docx_tip')" placement="bottom">
            <el-button :icon="Refresh" data-test="rdd-reparse-docx" :loading="busy === 'reparse-docx'" @click="doReparseDocx">{{ $t('reqdoc.btn_reparse_docx') }}</el-button>
          </el-tooltip>
          <el-tooltip v-if="acts.reparseImages" :content="$t('reqdoc.reparse_images_tip')" placement="bottom">
            <el-button :icon="Refresh" data-test="rdd-reparse-images" :loading="busy === 'reparse-images'" @click="doReparseImages">{{ $t('reqdoc.btn_reparse_images') }}</el-button>
          </el-tooltip>
          <a v-if="acts.download" :href="doc.originalUrl" target="_blank" rel="noopener" :download="doc.originalName || ''" class="rdd-link-btn" data-test="rdd-download">
            <el-button :icon="Download">{{ $t('reqdoc.btn_download') }}</el-button>
          </a>
          <el-button :icon="Share" data-test="rdd-export" :loading="busy === 'export'" @click="doExport">{{ $t('reqdoc.btn_export') }}</el-button>
          <!-- 0.7.7 移除 / 作废 -->
          <el-button v-if="doc.viewer?.canDelete" type="danger" plain :icon="Delete" data-test="rdd-delete" :loading="busy === 'delete'" @click="doDelete">{{ $t('reqdoc.btn_delete') }}</el-button>
          <el-button v-if="doc.viewer?.canRequestVoid" type="danger" plain data-test="rdd-void" @click="voidOpen = true">{{ $t('reqdoc.btn_void') }}</el-button>
        </div>
      </header>

      <!-- 0.8.0 提交评审前按当前正文校验(与上传同一套规则): 红 = 提交按钮禁用; 黄 = 建议; 绿 = 已识别 N 个功能 -->
      <ReqDocCheckPanel v-if="acts.submit && docCheck" class="rdd-check" :result="docCheck" context="submit" />

      <div class="rdd-grid" :class="{ 'no-toc': !showTocColumn }">
        <!-- 正文 -->
        <section class="rdd-doc" data-test="rdd-doc">
          <template v-if="isPdf">
            <iframe :src="doc.originalUrl" class="rdd-pdf" :title="doc.title" data-test="rdd-pdf"></iframe>
            <a :href="doc.originalUrl" target="_blank" rel="noopener" class="rdd-pdf-open">{{ $t('reqdoc.pdf_open') }}</a>
          </template>
          <template v-else>
            <!-- 窄屏: 目录折叠在正文上方 -->
            <details v-if="!showTocColumn && toc.length" class="rdd-toc-inline" data-test="rdd-toc-inline">
              <summary>{{ $t('reqdoc.toc') }}</summary>
              <a v-for="h in toc" :key="h.id" :href="`#${h.id}`" :class="`d${h.depth}`" @click.prevent="jump(h.id)">{{ h.text }}</a>
            </details>
            <!-- 0.7.0 P2-b 标注: 有高亮时显示计数 / 显示已解决 / 定位不到的提示 -->
            <div v-if="contentHtml && annotations.length" class="rdd-ann-bar" data-test="rdd-ann-bar">
              <span class="rdd-ann-swatch"></span>
              <span data-test="rdd-ann-count">{{ $t('reqdoc.ann_count', { n: annStats.open }) }}</span>
              <span v-if="annStats.resolved" class="rdd-muted">· {{ $t('reqdoc.ann_resolved_count', { n: annStats.resolved }) }}</span>
              <span v-if="annStats.unplaced" class="rdd-ann-lost" data-test="rdd-ann-lost">· {{ $t('reqdoc.ann_unplaced', { n: annStats.unplaced }) }}</span>
              <el-checkbox v-if="annStats.resolved" v-model="showResolvedAnn" size="small" class="rdd-ann-toggle" data-test="rdd-ann-show-resolved">{{ $t('reqdoc.ann_show_resolved') }}</el-checkbox>
            </div>
            <div v-if="contentHtml" ref="bodyRef" class="rd-md rdd-md" data-test="rdd-md" @mouseup="onBodyMouseUp" @click="onBodyClick" v-html="contentHtml"></div>
            <div v-if="contentHtml" v-show="!doc.voided" class="rdd-sel-tip">{{ $t(isMobile ? 'reqdoc.select_tip_mobile' : 'reqdoc.select_tip') }}</div>
            <el-empty v-else :description="$t('reqdoc.no_content')" :image-size="80" />
          </template>
        </section>

        <!-- 目录(宽屏吸顶) -->
        <nav v-if="showTocColumn" class="rdd-toc" data-test="rdd-toc">
          <div class="rdd-toc-inner">
            <div class="rdd-toc-title">{{ $t('reqdoc.toc') }}</div>
            <a
              v-for="h in toc" :key="h.id" :href="`#${h.id}`" :class="[`d${h.depth}`, { active: activeHead === h.id }]"
              @click.prevent="jump(h.id)"
            >{{ h.text }}</a>
            <div v-if="!toc.length" class="rdd-muted">{{ $t('reqdoc.no_toc') }}</div>
          </div>
        </nav>

        <!-- 右栏: 附件(0.8.2) + 功能清单 / 评论 / 审批轨迹 -->
        <aside class="rdd-side" data-test="rdd-side">
          <ReqDocAttachments :doc-id="String(doc.id)" :voided="!!doc.voided" />
          <ReqDocAcceptance ref="acceptanceRef" :doc="doc" @changed="reload" />
          <el-tabs v-model="sideTab" class="rdd-tabs">
            <el-tab-pane name="functions">
              <template #label><span data-test="rdd-tab-functions">{{ $t('reqdoc.tab_functions') }} <em class="rdd-count" data-test="rdd-fn-total">{{ doc.functionCount }}</em></span></template>
              <div class="rdd-fn-bar">
                <span
                  v-if="!drafts && doc.functionCount" class="rdd-fn-rate" :title="$t('reqdoc.functions_rate_hint')" data-test="rdd-fn-done"
                >{{ $t('reqdoc.functions_rate', { d: fnStats.done, n: fnStats.total, r: fnStats.rate }) }}</span>
                <span class="rdd-spacer"></span>
                <template v-if="acts.extract">
                  <el-button v-if="drafts" size="small" @click="drafts = null">{{ $t('reqdoc.cancel_draft') }}</el-button>
                  <el-button v-if="!isPdf || doc.contentMd" size="small" :loading="busy === 'extract'" data-test="rdd-extract" @click="doExtract">
                    {{ drafts || doc.functionCount ? $t('reqdoc.extract_again') : $t('reqdoc.extract') }}
                  </el-button>
                  <el-button v-if="drafts" size="small" type="primary" :disabled="!drafts.length" :loading="busy === 'confirm'" data-test="rdd-confirm" @click="doConfirm">{{ $t('reqdoc.confirm_import') }}</el-button>
                </template>
              </div>
              <!-- 0.7.9 历史功能回填(ADMIN): 重新解析正文, 只给空着的 描述 / 验收 / 编号 / 排序 / 优先级 补值 -->
              <div v-if="canBackfill" class="rdd-backfill" data-test="rdd-backfill-bar">
                <el-button size="small" type="warning" plain :loading="busy === 'backfill'" data-test="rdd-backfill" @click="doBackfill">{{ $t('reqdoc.backfill_btn') }}</el-button>
                <span v-if="backfillResult" class="rdd-backfill-res" data-test="rdd-backfill-result">{{ $t('reqdoc.backfill_done', backfillResult) }}</span>
              </div>
              <!-- 0.7.9 不阻断的提示: 没有验收标准列 -->
              <el-alert
                v-for="w in draftWarnings" :key="w.code" type="warning" :closable="false" show-icon class="rdd-draft-alert"
                :title="$t(`reqdoc.warn_${w.code}`)" data-test="rdd-extract-warning"
              />
              <!-- 0.7.2 解析来源: 从哪个章节、按表格还是列表; 跳过了哪些章节 -->
              <div v-if="drafts && (extractSrcLine || drafts.length)" data-test="rdd-extract-src">
                <el-alert type="info" :closable="false" show-icon class="rdd-draft-alert" :title="extractSrcLine || $t('reqdoc.extract_draft_tip')">
                  <template v-if="extractSrcLine" #default>
                    <div>{{ $t('reqdoc.extract_draft_tip') }}</div>
                    <div v-if="skippedLine" class="rdd-extract-skipped" data-test="rdd-extract-skipped">{{ skippedLine }}</div>
                  </template>
                </el-alert>
              </div>
              <!-- 0.7.2 一条都没解析出来: 不只报错, 给三条能做的路 -->
              <div v-if="drafts && !drafts.length" class="rdd-zero" data-test="rdd-extract-zero">
                <div class="rdd-zero-title">{{ $t('reqdoc.extract_zero_title') }}</div>
                <div v-if="extractFail" class="rdd-muted">{{ $t('reqdoc.extract_zero_reason') }}</div>
                <ol class="rdd-zero-ways">
                  <li data-test="rdd-zero-way-heading">
                    <span class="rdd-zero-no">①</span><span>{{ $t('reqdoc.extract_way_heading') }}</span>
                    <el-button v-if="acts.edit" link type="primary" size="small" data-test="rdd-zero-edit" @click="editOpen = true">{{ $t('reqdoc.extract_edit_doc') }}</el-button>
                  </li>
                  <li data-test="rdd-zero-way-table"><span class="rdd-zero-no">②</span><span>{{ $t('reqdoc.extract_way_table') }}</span></li>
                  <li data-test="rdd-zero-way-manual">
                    <span class="rdd-zero-no">③</span><span>{{ $t('reqdoc.extract_way_manual') }}</span>
                    <el-button link type="primary" size="small" data-test="rdd-add-manual" @click="addManual">{{ $t('reqdoc.extract_add_manual') }}</el-button>
                  </li>
                </ol>
                <details v-if="extractFail" class="rdd-zero-heads" data-test="rdd-zero-headings">
                  <summary>{{ $t('reqdoc.extract_headings', { n: extractFail.skippedHeadings.length }) }}</summary>
                  <div v-for="h in extractFail.skippedHeadings" :key="h.line" class="rdd-zero-head">
                    <span class="rd-mono">{{ h.title }}</span><span class="rdd-muted"> · {{ $t(`reqdoc.extract_reason.${h.reason}`) }}</span>
                  </div>
                  <div v-if="!extractFail.skippedHeadings.length" class="rdd-muted">{{ $t('reqdoc.extract_no_headings') }}</div>
                </details>
              </div>
              <el-progress
                v-if="!drafts && doc.functionCount" :percentage="fnStats.rate" :stroke-width="4" :show-text="false"
                :color="fnStats.rate === 100 ? '#2e7d4f' : '#d2521e'" class="rdd-fn-progress"
              />
              <div v-if="showingDetached" class="rdd-detached-tip" data-test="rdd-detached-tip">{{ $t('reqdoc.voided_detached_tip', { n: fnRows.length }) }}</div>
              <div v-if="arranging && fnRows.length > 1" class="rdd-arrange-tip">{{ $t('reqdoc.arrange_tip') }}</div>
              <!-- 拖拽: 手柄 draggable, 行上的 dragover / drop 冒泡到这层统一处理(el-table 的 tr 不能直接挂事件) -->
              <div
                v-if="fnRows.length" class="rdd-fn-wrap" :class="{ dragging: dragFrom != null }"
                @dragover="onDragOver" @drop="onDrop" @dragleave="onDragLeave"
              >
              <el-table
                :key="fnTableKey" :data="fnRows" size="small" class="rdd-fn-table" data-test="rdd-fn-table"
                :row-key="r => r._key" :row-class-name="fnRowClass"
              >
                <el-table-column v-if="arranging" :label="''" width="30" class-name="rdd-fn-order-col">
                  <template #default="{ row, $index }">
                    <button
                      type="button" class="rdd-fn-handle" draggable="true" :data-index="$index" :aria-label="$t('reqdoc.drag_handle')" :title="$t('reqdoc.drag_handle')"
                      data-test="rdd-fn-handle" @dragstart="onDragStart($index, $event)" @dragend="onDragEnd" @keydown="onHandleKey($index, $event)"
                    ><svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true"><circle cx="2.5" cy="3" r="1.4" /><circle cx="7.5" cy="3" r="1.4" /><circle cx="2.5" cy="8" r="1.4" /><circle cx="7.5" cy="8" r="1.4" /><circle cx="2.5" cy="13" r="1.4" /><circle cx="7.5" cy="13" r="1.4" /></svg></button>
                    <span class="rdd-fn-move">
                      <button type="button" class="rdd-fn-mv" :disabled="$index === 0" :aria-label="$t('reqdoc.move_up')" data-test="rdd-fn-up" @click="moveFn($index, $index - 1)">↑</button>
                      <button type="button" class="rdd-fn-mv" :disabled="$index === fnRows.length - 1" :aria-label="$t('reqdoc.move_down')" data-test="rdd-fn-down" @click="moveFn($index, $index + 1)">↓</button>
                    </span>
                    <span class="rdd-sr" :data-row-id="row.id"></span>
                  </template>
                </el-table-column>
                <el-table-column :label="$t('reqdoc.f_no')" width="50">
                  <template #default="{ row }"><span class="rd-mono">{{ row.itemNo || '—' }}</span></template>
                </el-table-column>
                <!-- 0.8.20 手机上名称列放宽到 132: 标题一行、「评论 / 打开功能」一行, 各自 44px 高还能并排 -->
                <el-table-column :label="$t('reqdoc.f_name')" :min-width="isMobile ? 132 : 88" class-name="rdd-fn-name-col">
                  <template #default="{ row }">
                    <!-- 0.7.6 点标题 = 就地弹功能详情(URL 不变、不跳页、不丢滚动); 草稿行还没落成功能, 只显示文字 -->
                    <button
                      v-if="!drafts && row.id" type="button" class="rdd-fn-name rdd-fn-name-btn" :title="$t('reqdoc.open_function_hint')"
                      data-test="rdd-fn-title" @click="openFunction(row)"
                    >{{ row.name }}</button>
                    <span v-else class="rdd-fn-name">{{ row.name }}</span>
                    <!-- 0.7.9 草稿里预览说明首句(说明来自表格说明列 / 「### F1 xxx」小节) -->
                    <div v-if="drafts && row.description" class="rdd-fn-desc" :title="row.detailTitle ? $t('reqdoc.draft_detail_from', { title: row.detailTitle }) : ''" data-test="rdd-draft-desc">{{ firstSentence(row.description, 40) }}</div>
                    <!-- 0.8.1 交互要求(必填): 草稿里有就预览首句, 点了可改; 没有就红字「缺交互要求 · 补写」 -->
                    <template v-if="drafts">
                      <button
                        v-if="row.interaction" type="button" class="rdd-fn-ix" :title="row.interaction" data-test="rdd-draft-ix" @click="editDraftInteraction(row)"
                      ><b>{{ $t('reqdoc.ix_short') }}</b>{{ firstSentence(row.interaction, 40) }}</button>
                      <button v-else type="button" class="rdd-ix-miss" data-test="rdd-draft-ix-missing" @click="editDraftInteraction(row)">{{ $t('reqdoc.ix_missing_fill') }}</button>
                    </template>
                    <span
                      v-else-if="row.id && row.interactionPending" class="rdd-ix-pending" :title="row.interactionWaived ? $t('tasks.interaction_pending_waived') : $t('tasks.interaction_pending_hint')"
                      data-test="rdd-fn-ix-pending"
                    >{{ $t('tasks.interaction_pending') }}</span>
                    <el-button
                      v-if="!drafts && !doc.voided" link size="small" class="rdd-fn-cmt" :title="$t('reqdoc.comment_function')" data-test="rdd-fn-comment"
                      @click="openFunctionComposer(row, $event)"
                    ><el-icon><ChatDotRound /></el-icon></el-button>
                    <!-- 0.7.4 双向导航: 清单这一行 → 功能详情; 0.7.6 改成弹窗(之前跳到功能页) -->
                    <button
                      v-if="!drafts && row.id" type="button" class="rdd-fn-open" :title="$t('reqdoc.open_function_hint')" data-test="rdd-fn-open"
                      @click="openFunction(row)"
                    >{{ $t('reqdoc.open_function') }} →</button>
                  </template>
                </el-table-column>
                <el-table-column v-if="!drafts" :label="$t('reqdoc.f_plan')" width="66">
                  <template #default="{ row }">
                    <el-dropdown v-if="arranging" trigger="click" @command="c => onPlanCommand(row, c)">
                      <button
                        type="button" class="rdd-plan" :class="{ empty: !hasPlan(row), busy: busy === `plan-${row.id}` }" :title="$t('reqdoc.plan.hint')"
                        data-test="rdd-fn-plan"
                      >{{ planText(row) }}</button>
                      <template #dropdown>
                        <el-dropdown-menu>
                          <el-dropdown-item
                            v-for="b in PLAN_BUCKETS" :key="b" :command="b" :class="{ 'rdd-plan-on': row.planBucket === b }" :data-test="`rdd-plan-${b}`"
                          >{{ $t(`reqdoc.plan.${b}`) }}</el-dropdown-item>
                          <el-dropdown-item command="DATE" divided data-test="rdd-plan-DATE">{{ $t('reqdoc.plan.pick_date') }}</el-dropdown-item>
                          <el-dropdown-item command="CLEAR" :disabled="!hasPlan(row)" data-test="rdd-plan-CLEAR">{{ $t('reqdoc.plan.clear') }}</el-dropdown-item>
                        </el-dropdown-menu>
                      </template>
                    </el-dropdown>
                    <span v-else class="rdd-plan-ro" :class="{ empty: !hasPlan(row) }">{{ planText(row) }}</span>
                  </template>
                </el-table-column>
                <!-- P2-a: 负责人并到状态下面一行, 给「计划」腾位置(右栏 ≤520px 放不下 8 列) -->
                <el-table-column :label="$t('reqdoc.f_status')" width="76">
                  <template #default="{ row }">
                    <el-tag v-if="drafts" size="small" type="info" effect="plain">{{ $t('reqdoc.draft_tag') }}</el-tag>
                    <template v-else>
                      <div :class="{ 'rdd-done': row.done }">{{ taskStatusLabel(row.status) }}</div>
                      <div class="rdd-fn-owner" :title="$t('reqdoc.f_assignee')" data-test="rdd-fn-owner">{{ row.assigneeName || assigneeName(row.assigneeId) }}</div>
                    </template>
                  </template>
                </el-table-column>
                <el-table-column :label="$t('reqdoc.f_priority')" width="50">
                  <template #default="{ row }"><el-tag size="small" :type="PRIORITY_TAG[row.priority] || undefined" effect="plain">{{ priorityLabel(row.priority) }}</el-tag></template>
                </el-table-column>
                <el-table-column :label="$t('reqdoc.f_ac')" min-width="100">
                  <template #default="{ row }"><span class="rdd-ac">{{ row.acceptanceCriteria || '—' }}</span></template>
                </el-table-column>
                <el-table-column v-if="drafts" label="" width="36">
                  <template #default="{ $index }">
                    <el-button link type="danger" size="small" :title="$t('reqdoc.f_remove')" @click="drafts.splice($index, 1)"><el-icon><Delete /></el-icon></el-button>
                  </template>
                </el-table-column>
              </el-table>
              </div>
              <div v-if="drafts && drafts.length && acts.extract" class="rdd-add-row">
                <el-button link type="primary" size="small" data-test="rdd-add-manual-more" @click="addManual">+ {{ $t('reqdoc.extract_add_manual') }}</el-button>
              </div>
              <div v-if="!fnRows.length && !drafts" class="rdd-empty-tab">{{ $t(doc.voided ? 'reqdoc.voided_no_functions' : 'reqdoc.no_functions') }}</div>
              <div class="rdd-sr" aria-live="polite">{{ liveMsg }}</div>
            </el-tab-pane>

            <el-tab-pane name="comments">
              <template #label><span data-test="rdd-tab-comments">{{ $t('reqdoc.tab_comments') }} <em class="rdd-count" :title="$t('reqdoc.comments_open_title', { n: openCommentCount })" data-test="rdd-comment-count">{{ comments.length }}</em></span></template>
              <div class="rdd-comments" data-test="rdd-comments">
                <div
                  v-for="c in sortedComments" :key="c.id" class="rdd-comment" :class="{ resolved: c.resolved, flash: flashComment === String(c.id) }"
                  :data-comment-id="c.id" data-test="rdd-comment"
                >
                  <div class="rdd-comment-head">
                    <b class="rdd-comment-author">{{ c.authorName || '—' }}</b>
                    <span class="rdd-muted">{{ fmtTime(c.createdAt) }}</span>
                    <span class="rdd-spacer"></span>
                    <el-tag size="small" :type="c.resolved ? 'success' : 'warning'" effect="plain" data-test="rdd-comment-status">{{ c.resolved ? $t('reqdoc.comment_resolved') : $t('reqdoc.comment_open') }}</el-tag>
                  </div>
                  <a v-if="c.anchorType && c.anchorType !== 'DOC'" href="#" class="rdd-anchor" data-test="rdd-comment-anchor" @click.prevent="jumpToAnchor(c)">
                    <el-icon><Location /></el-icon>{{ anchorLabel(c) }}
                  </a>
                  <span v-else class="rdd-anchor plain" data-test="rdd-comment-anchor-doc">{{ anchorLabel(c) }}</span>
                  <div v-if="c.anchorQuote && c.anchorType !== 'FUNCTION'" class="rdd-comment-quote">「{{ c.anchorQuote }}」</div>
                  <!-- eslint-disable-next-line vue/no-v-html -->
                  <div class="rdd-comment-body" v-html="commentHtml(c)"></div>
                  <div class="rdd-comment-foot">
                    <span class="rdd-muted">{{ $t('reqdoc.comment_version', { v: c.docVersion }) }}</span>
                    <span v-if="c.resolved && c.resolvedByName" class="rdd-muted">{{ $t('reqdoc.resolved_by', { name: c.resolvedByName }) }}</span>
                    <span class="rdd-spacer"></span>
                    <el-button
                      link size="small" :type="c.resolved ? 'warning' : 'success'" :loading="busy === `resolve-${c.id}`" data-test="rdd-comment-toggle"
                      @click="toggleResolved(c)"
                    >{{ c.resolved ? $t('reqdoc.reopen') : $t('reqdoc.mark_resolved') }}</el-button>
                  </div>
                </div>
                <div v-if="!comments.length" class="rdd-empty-tab">{{ $t('reqdoc.no_comments_hint') }}</div>
              </div>
              <div v-if="doc.voided" class="rdd-empty-tab" data-test="rdd-comment-voided">{{ $t('reqdoc.voided_no_comment') }}</div>
              <div v-else class="rdd-comment-new">
                <div class="rdd-comment-new-label">{{ $t('reqdoc.comment_doc_level') }}</div>
                <ReqDocCommentBox ref="docBoxRef" :team="team" :busy="busy === 'comment'" @submit="sendComment" />
              </div>
            </el-tab-pane>

            <el-tab-pane name="approvals">
              <template #label><span data-test="rdd-tab-approvals">{{ $t('reqdoc.tab_approvals') }} <em class="rdd-count">{{ doc.approvals.length }}</em></span></template>
              <el-timeline v-if="doc.approvals.length" class="rdd-trail" data-test="rdd-trail">
                <el-timeline-item
                  v-for="a in doc.approvals" :key="a.id" :timestamp="fmtTime(a.decidedAt)" :type="ACTION_DOT[a.action]" placement="top"
                  data-test="rdd-trail-item"
                >
                  <div class="rdd-trail-line">
                    {{ $t('reqdoc.approval_line', { name: a.operatorName || '—', v: a.docVersion, action: $t(actionKey(a.action)) }) }}
                    <el-tag v-if="a.selfApproved" size="small" type="warning" effect="plain" class="rdd-self-tag" data-test="rdd-trail-self">{{ $t('reqdoc.self_approved_tag') }}</el-tag>
                  </div>
                  <div v-if="a.comment" class="rdd-trail-comment">{{ a.comment }}</div>
                </el-timeline-item>
              </el-timeline>
              <div v-else class="rdd-empty-tab">{{ $t('reqdoc.no_approvals') }}</div>
            </el-tab-pane>
          </el-tabs>
        </aside>
      </div>

      <ReqDocEditorDialog v-model="editOpen" :doc="doc" @saved="onSaved" />
      <!-- 0.8.3 正文图片点击放大 -->
      <el-image-viewer v-if="imgViewer" :url-list="imgViewer.urls" :initial-index="imgViewer.index" hide-on-click-modal teleported @close="imgViewer = null" />
      <VoidRequestDialog v-model="voidOpen" :doc="doc" :function-count="doc.functionCount || 0" @submitted="reload" />
      <ReqDocTimelineDialog v-model="timelineOpen" :doc="doc" @saved="reload" />
      <!-- 0.7.6 功能详情弹窗(与项目规划 / 看板同一个组件); 弹窗里改了状态等 → 静默刷新清单 -->
      <TaskDetailDialog v-model="fnDialog.open" :task-id="fnDialog.id" @changed="onFunctionChanged" />

      <el-dialog v-model="planDialog.open" :title="$t('reqdoc.plan.date_title')" width="min(360px, 92vw)" append-to-body data-test="rdd-plan-dialog">
        <div class="rdd-plan-dlg-label">{{ planDialog.row?.itemNo ? `${planDialog.row.itemNo} ` : '' }}{{ planDialog.row?.name }}</div>
        <div class="rdd-plan-dlg-label rdd-muted">{{ $t('reqdoc.plan.date_label') }}</div>
        <div data-test="rdd-plan-date">
          <el-date-picker
            v-model="planDialog.date" type="date" value-format="YYYY-MM-DD" :placeholder="$t('reqdoc.plan.date_ph')" style="width: 100%"
          />
        </div>
        <template #footer>
          <el-button @click="planDialog.open = false">{{ $t('common.cancel') }}</el-button>
          <el-button type="primary" :disabled="!planDialog.date" :loading="busy === `plan-${planDialog.row?.id}`" data-test="rdd-plan-date-ok" @click="confirmPlanDate">{{ $t('common.confirm') }}</el-button>
        </template>
      </el-dialog>

      <Teleport to="body">
        <div v-if="selBtn && !composer" class="rdd-sel-bar" :style="{ top: `${selBtn.top}px`, left: `${selBtn.left}px` }">
          <button
            type="button" class="rdd-sel-btn"
            data-test="rdd-sel-comment" @mousedown.prevent @touchstart.prevent="openSelectionComposer" @click="openSelectionComposer"
          >💬 {{ $t('reqdoc.comment_btn') }}</button>
          <!-- 0.7.0 P2-b 标注: 只标不评论, 单一高亮色 -->
          <button
            type="button" class="rdd-sel-btn rdd-sel-hl" :disabled="busy === 'highlight'"
            data-test="rdd-sel-highlight" @mousedown.prevent @touchstart.prevent="addHighlight" @click="addHighlight"
          ><span class="rdd-ann-swatch"></span>{{ $t('reqdoc.highlight_btn') }}</button>
        </div>
        <!-- 0.7.0 P2-b 点高亮: 谁标的、何时、标记已解决 / 重新打开 -->
        <div
          v-if="annPop && annPopItems.length" class="rdd-ann-pop" :class="{ sheet: isMobile }"
          :style="isMobile ? {} : { top: `${annPop.top}px`, left: `${annPop.left}px` }" data-test="rdd-ann-pop"
        >
          <button type="button" class="rdd-ann-close" :aria-label="$t('common.close')" @click="annPop = null">×</button>
          <div v-for="a in annPopItems" :key="a.id" class="rdd-ann-item" data-test="rdd-ann-item">
            <div class="rdd-ann-who"><b>{{ a.authorName || '—' }}</b> {{ $t('reqdoc.ann_marked_at', { at: fmtTime(a.createdAt) }) }}</div>
            <div class="rdd-ann-quote">{{ a.quote }}</div>
            <div class="rdd-ann-foot">
              <span v-if="a.resolved" class="rdd-ann-done" data-test="rdd-ann-done">✓ {{ $t('reqdoc.ann_resolved_by', { who: a.resolvedByName || '—', at: fmtTime(a.resolvedAt) }) }}</span>
              <span v-else-if="a.stale" class="rdd-muted">{{ $t('reqdoc.ann_old_version', { v: a.docVersion }) }}</span>
              <el-button
                size="small" :type="a.resolved ? 'default' : 'primary'" plain :loading="busy === `ann-${a.id}`"
                :data-test="a.resolved ? 'rdd-ann-reopen' : 'rdd-ann-resolve'" @click="toggleAnnotation(a)"
              >{{ a.resolved ? $t('reqdoc.ann_reopen') : $t('reqdoc.ann_resolve') }}</el-button>
            </div>
          </div>
        </div>
        <div
          v-if="composer" class="rdd-composer" :class="{ sheet: isMobile }" :style="isMobile ? {} : { top: `${composer.top}px`, left: `${composer.left}px` }"
          data-test="rdd-composer"
        >
          <div class="rdd-composer-head">
            <el-icon><Location /></el-icon><span>{{ anchorLabel(composer.anchor) }}</span>
          </div>
          <ReqDocCommentBox
            ref="anchorBoxRef" :team="team" :quote="composer.anchor.anchorType === 'FUNCTION' ? '' : composer.anchor.anchorQuote"
            :busy="busy === 'comment-anchor'" cancelable @submit="submitAnchored" @cancel="composer = null"
          />
        </div>
      </Teleport>
    </template>
  </div>
</template>

<script setup>
// 0.7.0 P1-b1 需求文档详情: 头部(状态 / 版本 / 人 / 按状态与权限的按钮) + 正文(Markdown 渲染 + 目录锚点; PDF 内嵌原件)
// + 右栏 Tabs(功能清单: 解析 → 草稿核对 → 确认入库; 评论; 审批轨迹)。
// 宽屏三栏(正文 / 目录 / 右栏), <1280 目录折进正文上方, 手机单列
// P1-b2 行级评论: 正文选中一段 / 标题旁 💬 / 功能行 💬 → 就地输入框; 锚点 SECTION|LINE|FUNCTION(存法见 reqDocComments.js);
// 右栏评论按时间正序, 锚点可点回正文; 已解决 ⇄ 重新打开, 无删除; 输入 @ 弹本项目团队, 记 mentionedUserIds(本期不发通知)
// P2-a 功能清单: 拖拽手柄(原生 HTML5 drag) / 手柄聚焦后 ↑↓ 键 / 触屏 ↑↓ 按钮 调顺序, 先改本地再存, 存失败回滚到上次存好的顺序;
// 每行「计划」= 本周 / 下周 / 本月 或 指定日期(二选一); 草稿 / 已驳回 / 已批准可改, 评审中与 LEGACY 只读
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, Edit, Download, Share, Delete, ChatDotRound, Location, Refresh } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { taskStatusLabel } from '@/utils/labels.js'
import { fde } from '@/api/index.js'
import { firstSentence } from '@/utils/quickEdit.js'   // 0.7.9 草稿说明首句
import { can } from '@/api/permissions.js'
import { renderSafeMarkdown, renderMentionText } from '@/utils/safeMarkdown.js'
import { useResponsive } from '@/composables/useResponsive.js'
import ReqDocEditorDialog from './ReqDocEditorDialog.vue'
import TaskDetailDialog from '@/components/admin/TaskDetailDialog.vue'   // 0.7.6 清单里点功能就地弹详情
import VoidRequestDialog from './VoidRequestDialog.vue'
import { confirmDeleteDoc } from './reqDocRemove.js'
import ReqDocCommentBox from './ReqDocCommentBox.vue'
import ReqDocCheckPanel from './ReqDocCheckPanel.vue'
import ReqDocAttachments from './ReqDocAttachments.vue'   // 0.8.2 辅助附件
import ReqDocAcceptance from './ReqDocAcceptance.vue'     // 0.8.7 验收清单 / 签字件 / 标记验收
import ReqDocTimelineDialog from './ReqDocTimelineDialog.vue'
import ReqDocExecRow from './ReqDocExecRow.vue'   // 0.8.6 改时间 / 补录
import { timelineOf, phaseBadge } from './reqDocTimeline.js'
import { checkFromError, checkTone } from './reqDocCheck.js'
import { squash, anchorFromSelection, anchorFromFunction, anchorText, sectionOfLine, sortComments } from './reqDocComments.js'
import { placeAnnotations, toSegments, visibleAnnotations, annotationStats, rangeOffsets, unwrapMarks, applyMarks } from './reqDocAnnotations.js'
import {
  statusKey, statusTag, actionKey, ACTION_DOT, PRIORITY_TAG, fmtTime, docActions, tocFromHeadings,
  exportFilename, filenameFromDisposition,
  PLAN_BUCKETS, moveItem, dropTarget, planLabel, hasPlan, planBody, functionStats, sameOrder,
  extractSourceText, extractFailure, manualDraft, interactionFailure,
  reparseDocxMessage, imagePreview
} from './reqDocUtils.js'

const route = useRoute()
const router = useRouter()
const voidOpen = ref(false)
// 0.8.6 时间跨度
const timelineOpen = ref(false)
const tl = computed(() => timelineOf(doc.value))
const tlBadge = computed(() => phaseBadge(doc.value))
const { width } = useResponsive()
const me = (() => { try { return JSON.parse(localStorage.getItem('fde_internal_user') || 'null') } catch { return null } })()

const doc = ref(null)
const project = ref(null)
const loading = ref(false)
const loadError = ref('')
const busy = ref('')
const sideTab = ref('functions')
const drafts = ref(null)
const extractResult = ref(null)   // 0.7.2 解析成功: {strategy, sectionTitle, tableHeader, total, skippedHeadings}
const extractFail = ref(null)     // 0.7.2 422 NO_FUNCTION_TABLE: {headings, skippedHeadings, suggestion}
let manualSeq = 0
const comments = ref([])
const editOpen = ref(false)
const bodyRef = ref(null)
const toc = ref([])
const activeHead = ref('')
const team = ref([])            // 能 @ 的人(本项目团队)
const selBtn = ref(null)        // 选区旁浮出的「评论」按钮 { top, left }(页面坐标)
const composer = ref(null)      // 就地输入框 { anchor, top, left }
const flashComment = ref('')
const docBoxRef = ref(null)
const anchorBoxRef = ref(null)
const isMobile = computed(() => width.value < 768)

const isPdf = computed(() => doc.value?.docType === 'PDF' && !!doc.value?.originalUrl)
const showTocColumn = computed(() => !isPdf.value && width.value >= 1280)
const contentHtml = computed(() => (doc.value?.contentMd ? renderSafeMarkdown(doc.value.contentMd) : ''))
const lastDecision = computed(() => [...(doc.value?.approvals || [])].reverse().find(a => a.action === 'APPROVE' || a.action === 'REJECT') || null)
const acts = computed(() => docActions(doc.value, {
  userId: me?.id, role: me?.role, managerId: project.value?.managerId, can,
  canSelfApprove: doc.value?.viewerSelfApprove ? !!doc.value.viewerSelfApprove.allowed : undefined
}))
const fnStats = computed(() => functionStats(doc.value?.functions || []))
const arranging = computed(() => !drafts.value && !!acts.value.arrange)
const backTo = computed(() => ({ path: '/admin/requirement-docs', query: doc.value ? { projectId: String(doc.value.projectId) } : {} }))

// 0.7.7 作废(DETACH)后功能已解除绑定: 清单改列「当时挂在这份文档下」的功能(只读)
// 列集合变了(排序列 / 草稿删除列 / 计划列 进出)就重建表格: el-table 原地增删 v-if 列时单元格会错位留空
// (0.7.7 实测: 已批准 → 批准作废后, 编号列整列空白)
const fnTableKey = computed(() => `${arranging.value ? 'arr' : 'ro'}-${drafts.value ? 'draft' : 'fn'}`)
const showingDetached = computed(() => !drafts.value && !!doc.value?.voided && !(doc.value?.functions || []).length && (doc.value?.detachedFunctions || []).length > 0)
const fnRows = computed(() => (drafts.value
  ? drafts.value.map((d, i) => ({ ...d, _key: `d${i}-${d.line}` }))
  : (showingDetached.value ? doc.value.detachedFunctions : (doc.value?.functions || [])).map(f => ({ ...f, _key: `f${f.id}` }))))

const PRIORITY_KEYS = { URGENT: 'common.urgent', HIGH: 'common.high', MEDIUM: 'common.medium', LOW: 'common.low' }
const priorityLabel = p => (PRIORITY_KEYS[p] ? $t(PRIORITY_KEYS[p]) : p || '—')

const engineerNames = computed(() => {
  const m = new Map()
  for (const mem of project.value?.members || []) {
    if (mem.engineer?.id) m.set(String(mem.engineer.id), mem.engineer.user?.name || mem.user?.name || '')
  }
  return m
})
const assigneeName = id => (id ? engineerNames.value.get(String(id)) || `#${id}` : $t('reqdoc.unassigned'))

// ---------------- 加载 ----------------
async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const d = await fde.requirementDocs.detail(route.params.id)
    setDoc(d)
    loadProject(d.projectId)
    loadComments()
    loadAnnotations()
    loadTeam()
  } catch (e) {
    loadError.value = e.message
  } finally {
    loading.value = false
  }
}
async function loadProject(pid) {
  if (project.value && String(project.value.id) === String(pid)) return
  try {
    // 列表接口带 managerId 与在岗成员(工程师 id → 姓名), 比详情轻
    const r = await fde.projects.list({ page_size: 200 })
    project.value = (r.list || []).find(p => String(p.id) === String(pid)) || null
  } catch { project.value = null }
}
async function loadComments() {
  try {
    const r = await fde.requirementDocs.comments(route.params.id)
    comments.value = r.list || []
  } catch { /* 评论加载失败不挡正文 */ }
}
async function loadTeam() {
  try {
    const r = await fde.requirementDocs.mentionable(route.params.id)
    team.value = r.list || []
  } catch { team.value = [] }
}
async function reload() {
  const d = await fde.requirementDocs.detail(route.params.id)
  setDoc(d)
}
// 0.8.22 标记已上线前没有验收材料: 滚到「验收」区并闪一下, 让人知道在哪传
const acceptanceRef = ref(null)
function focusAcceptance() {
  acceptanceRef.value?.focus?.()
}
// 0.8.0 草稿 / 已驳回: 拉一次当前正文的校验结果(GET /:id/validation), 提交按钮据此禁用
const docCheck = ref(null)
const submitBlocked = computed(() => checkTone(docCheck.value) === 'reject')
let checkSeq = 0
async function loadCheck() {
  const d = doc.value
  const seq = ++checkSeq
  if (!d || d.deleted || !['DRAFT', 'REJECTED'].includes(d.status)) { docCheck.value = null; return }
  try {
    const r = await fde.requirementDocs.validation(d.id)
    if (seq === checkSeq) docCheck.value = r
  } catch { if (seq === checkSeq) docCheck.value = null }
}
// 0.7.6 功能弹窗: 打开不改 URL、不动滚动; 关掉回到原位置
const fnDialog = reactive({ open: false, id: null })
function openFunction(row) { fnDialog.id = String(row.id); fnDialog.open = true }
async function onFunctionChanged() {
  if (drafts.value) return   // 正在审拆解草稿时不刷, 免得冲掉草稿
  const y = window.scrollY
  try { await reload() } catch { /* 刷新失败不影响弹窗 */ }
  await nextTick()
  window.scrollTo({ top: y })
}
function setDoc(d) {
  const changed = !doc.value || String(doc.value.id) !== String(d.id) || doc.value.status !== d.status || doc.value.updatedAt !== d.updatedAt
  doc.value = d
  savedOrder = (d.functions || []).map(f => String(f.id))
  if (changed) loadCheck()
}

// ---------------- 目录 ----------------
let observer = null
function buildToc() {
  observer?.disconnect()
  const root = bodyRef.value
  if (!root) { toc.value = []; return }
  const nodes = [...root.querySelectorAll('h1, h2, h3')]
  nodes.forEach((n, i) => {
    n.id = `rd-h-${i + 1}`
    if (!n.querySelector('.rdd-h-cmt')) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'rdd-h-cmt'
      b.title = $t('reqdoc.comment_section')
      b.setAttribute('aria-label', $t('reqdoc.comment_section'))
      b.setAttribute('data-test', 'rdd-h-comment')
      n.appendChild(b)
    }
  })
  toc.value = tocFromHeadings(nodes.map(n => ({ tag: n.tagName, text: n.textContent, id: n.id })))
  if (typeof IntersectionObserver !== 'undefined' && nodes.length) {
    observer = new IntersectionObserver((entries) => {
      const vis = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      if (vis[0]) activeHead.value = vis[0].target.id
    }, { rootMargin: '-70px 0px -70% 0px' })
    nodes.forEach(n => observer.observe(n))
  }
}
watch(contentHtml, () => nextTick(buildToc))
function jump(id) {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  activeHead.value = id
}

// ---------------- 状态迁移 ----------------
async function run(kind, fn, okKey) {
  busy.value = kind
  try {
    await fn()
    ElMessage.success($t(okKey))
    await reload()
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || String(e))
  } finally {
    busy.value = ''
  }
}
async function doSubmit() {
  try { await ElMessageBox.confirm($t('reqdoc.submit_confirm'), $t('reqdoc.btn_submit'), { type: 'info' }) } catch { return }
  // 0.8.0 服务端提交时再校验: 被拒(422 + details) → 红条 + 按钮禁用, 不弹一句话了事
  busy.value = 'submit'
  try {
    await fde.requirementDocs.submit(doc.value.id)
    ElMessage.success($t('reqdoc.done_submit'))
    await reload()
  } catch (e) {
    const rejected = checkFromError(e)
    if (rejected) {
      checkSeq++
      docCheck.value = rejected
      ElMessage.error($t('reqdocCheck.submit_rejected'))
    } else if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || String(e))
  } finally {
    busy.value = ''
  }
}
async function doApprove() {
  let comment = ''
  try {
    const self = !!acts.value.selfApprove
    const btn = $t(self ? 'reqdoc.btn_approve_self' : 'reqdoc.btn_approve')
    const msg = self ? `${$t('reqdoc.self_approve_hint')} ${$t('reqdoc.approve_prompt')}` : $t('reqdoc.approve_prompt')
    const r = await ElMessageBox.prompt(msg, btn, { inputType: 'textarea', confirmButtonText: btn })
    comment = r.value || ''
  } catch { return }
  run('approve', () => fde.requirementDocs.approve(doc.value.id, comment.trim()), 'reqdoc.done_approve')
}
async function doReject() {
  let comment = ''
  try {
    const r = await ElMessageBox.prompt($t('reqdoc.reject_prompt'), $t('reqdoc.btn_reject'), {
      inputType: 'textarea', confirmButtonText: $t('reqdoc.btn_reject'), confirmButtonClass: 'el-button--danger',
      inputValidator: v => (String(v || '').trim() ? true : $t('reqdoc.reject_required'))
    })
    comment = r.value
  } catch { return }
  run('reject', () => fde.requirementDocs.reject(doc.value.id, comment.trim()), 'reqdoc.done_reject')
}
// ---------------- 0.7.7 删除 / 作废审批 ----------------
async function doDelete() {
  if (!(await confirmDeleteDoc(doc.value))) return
  busy.value = 'delete'
  try {
    await fde.requirementDocs.remove(doc.value.id)
    ElMessage.success($t('reqdoc.done_delete'))
    router.push(backTo.value)
  } catch (e) {
    ElMessage.error(e.message || String(e))
  } finally {
    busy.value = ''
  }
}
async function doApproveVoid() {
  const vr = doc.value?.voidRequest
  if (!vr) return
  let comment = ''
  try {
    const self = !!doc.value.viewer?.selfDecideVoid
    const btn = $t(self ? 'reqdoc.btn_void_approve_self' : 'reqdoc.btn_void_approve')
    const impact = $t(vr.handleFunctions === 'ARCHIVE' ? 'reqdoc.void_impact_archive' : 'reqdoc.void_impact_detach', { n: doc.value.functionCount || 0 })
    const r = await ElMessageBox.prompt(`${impact} ${$t('reqdoc.void_approve_prompt')}`, btn, {
      inputType: 'textarea', confirmButtonText: btn, confirmButtonClass: 'el-button--danger'
    })
    comment = r.value || ''
  } catch { return }
  run('void-approve', () => fde.requirementDocs.approveVoid(doc.value.id, vr.id, comment.trim()), 'reqdoc.done_void_approve')
}
async function doRejectVoid() {
  const vr = doc.value?.voidRequest
  if (!vr) return
  let comment = ''
  try {
    const r = await ElMessageBox.prompt($t('reqdoc.void_reject_prompt'), $t('reqdoc.btn_void_reject'), {
      inputType: 'textarea', confirmButtonText: $t('reqdoc.btn_void_reject'),
      inputValidator: v => (String(v || '').trim() ? true : $t('reqdoc.reject_required'))
    })
    comment = r.value
  } catch { return }
  run('void-reject', () => fde.requirementDocs.rejectVoid(doc.value.id, vr.id, comment.trim()), 'reqdoc.done_void_reject')
}
async function doRevoke() {
  try { await ElMessageBox.confirm($t('reqdoc.revoke_confirm'), $t('reqdoc.btn_revoke'), { type: 'warning' }) } catch { return }
  run('revoke', () => fde.requirementDocs.revoke(doc.value.id), 'reqdoc.done_revoke')
}

// ---------------- 功能清单 ----------------
// 0.7.2 草稿收起(放弃 / 入库 / 切文档)时, 解析来源一起清掉
watch(drafts, v => { if (!v) { extractResult.value = null; extractFail.value = null } })
const extractSrcLine = computed(() => {
  const s = extractSourceText(extractResult.value)
  return s ? $t(s.key, { ...s.params, how: $t(s.how) }) : ''
})
const skippedLine = computed(() => {
  const list = (extractResult.value?.skippedHeadings || []).map(h => h.title)
  return list.length ? $t('reqdoc.extract_skipped', { list: list.join('、') }) : ''
})
// 0.7.9 解析结果里的不阻断提示(没有验收标准列); 草稿取消 / 入库后消失
const draftWarnings = computed(() => (drafts.value && drafts.value.length ? (extractResult.value?.warnings || []) : []))

// 0.7.9 历史功能回填: 只有 ADMIN 见按钮; 二次确认写清「只填空」
const canBackfill = computed(() => me?.role === 'ADMIN' && !!doc.value && !doc.value.voided && !doc.value.deleted && !drafts.value && (doc.value.functionCount || 0) > 0)
const backfillResult = ref(null)
async function doBackfill() {
  try {
    await ElMessageBox.confirm($t('reqdoc.backfill_confirm'), $t('reqdoc.backfill_title'), { type: 'warning', confirmButtonText: $t('reqdoc.backfill_ok'), cancelButtonText: $t('common.cancel') })
  } catch { return }
  busy.value = 'backfill'
  try {
    const r = await fde.requirementDocs.backfillFunctions(doc.value.id)
    backfillResult.value = { matched: r.matched, filled: r.filled, skipped: r.skipped }
    ElMessage.success($t('reqdoc.backfill_done', backfillResult.value))
    if (r.unmatchedItems?.length) {
      ElMessage.warning({ message: $t('reqdoc.backfill_unmatched', { n: r.unmatchedItems.length, list: r.unmatchedItems.map(i => [i.itemNo, i.name].filter(Boolean).join(' ')).join('、') }), duration: 5000 })
    }
    await reload()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}

async function doExtract() {
  busy.value = 'extract'
  try {
    const { items, ...meta } = await fde.requirementDocs.extract(doc.value.id)
    drafts.value = items || []
    extractResult.value = meta
    extractFail.value = null
    sideTab.value = 'functions'
  } catch (e) {
    const fail = extractFailure(e)
    if (!fail) { ElMessage.error(e.message); return }
    drafts.value = []
    extractResult.value = null
    extractFail.value = fail
    sideTab.value = 'functions'
  } finally {
    busy.value = ''
  }
}
async function addManual() {
  let name
  try {
    const r = await ElMessageBox.prompt($t('reqdoc.extract_add_prompt'), $t('reqdoc.extract_add_manual'), {
      inputPlaceholder: $t('reqdoc.extract_add_ph'),
      inputValidator: v => (String(v || '').trim() ? true : $t('reqdoc.extract_add_prompt'))
    })
    name = r.value
  } catch { return }
  const d = manualDraft(name, manualSeq++)
  if (d) drafts.value = [...(drafts.value || []), d]
}
async function doConfirm() {
  busy.value = 'confirm'
  try {
    const items = drafts.value.map(({ itemNo, name, description, interaction, acceptanceCriteria, priority }) => ({ itemNo, name, description, interaction, acceptanceCriteria, priority }))
    let r
    try {
      r = await fde.requirementDocs.confirmFunctions(doc.value.id, items)
    } catch (e) {
      // 0.8.1 有功能没写交互要求 → 422: 说清第几条, 让人选「去补写」或「仍然生成（标交互待补）」
      const fail = interactionFailure(e)
      if (!fail) throw e
      if (!(await askWaiveInteraction(fail))) return
      r = await fde.requirementDocs.confirmFunctions(doc.value.id, items, { waiveInteraction: true })
    }
    ElMessage.success($t('reqdoc.imported', { c: r.created, u: r.updated }))
    if (r.interactionWaived) ElMessage.warning({ message: $t('reqdoc.ix_waived_done', { n: r.interactionWaived }), duration: 5000 })
    for (const w of r.warnings || []) ElMessage.warning({ message: $t(`reqdoc.warn_${w.code}`), duration: 4000 })
    drafts.value = null
    await reload()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}

// 0.8.1 422 INTERACTION_REQUIRED 的二次确认: 取消 = 留在草稿里去补(第一条缺的那行闪一下); 确认 = 显式豁免
async function askWaiveInteraction(fail) {
  const list = fail.missing.slice(0, 8).map(m => $t('reqdoc.ix_missing_item', { i: m.index, name: m.name })).join('\n')
  const more = fail.missing.length > 8 ? `\n${$t('reqdoc.ix_missing_more', { n: fail.missing.length })}` : ''
  try {
    await ElMessageBox.confirm(`${fail.message}\n\n${list}${more}\n\n${$t('reqdoc.ix_waive_explain')}`, $t('reqdoc.ix_required_title'), {
      type: 'warning', confirmButtonText: $t('reqdoc.ix_waive_btn'), cancelButtonText: $t('reqdoc.ix_go_fill'),
      distinguishCancelAndClose: true, customClass: 'rdd-ix-box'
    })
    return true
  } catch (action) {
    const first = fail.missing[0]
    if (action === 'cancel' && first && drafts.value?.[first.index - 1]) editDraftInteraction(drafts.value[first.index - 1])
    return false
  }
}

// 0.8.1 草稿里补写 / 修改一条的交互要求(只改本地草稿, 入库时一起提交)
async function editDraftInteraction(row) {
  try {
    const r = await ElMessageBox.prompt($t('reqdoc.ix_prompt', { name: row.name }), $t('reqdoc.ix_title'), {
      inputType: 'textarea', inputValue: row.interaction || '', inputPlaceholder: $t('reqdoc.ix_ph'),
      inputValidator: v => (String(v || '').trim() ? true : $t('reqdoc.ix_required_input')),
      confirmButtonText: $t('common.confirm'), cancelButtonText: $t('common.cancel'), customClass: 'rdd-ix-box'
    })
    row.interaction = String(r.value).trim()
  } catch { /* 取消 */ }
}

// ---------------- 功能排序(0.7.0 P2-a) ----------------
// 本地先改(乐观), 合并连续操作后 PATCH 整个顺序; 失败回滚到上次存好的顺序(savedOrder)并提示
let savedOrder = []
let saveTimer = null
let saving = false
const dragFrom = ref(null)
const dropAt = ref(null)          // { index, after } 拖到哪一行的上 / 下半
const liveMsg = ref('')           // 读屏播报「已移到第 N 位」

function moveFn(from, to, { immediate = false, focus = false } = {}) {
  const list = doc.value?.functions || []
  if (!arranging.value || from === to || to < 0 || to >= list.length) return
  doc.value.functions = moveItem(list, from, to)
  liveMsg.value = $t('reqdoc.moved_to', { n: to + 1 })
  scheduleSave(immediate ? 0 : 500)
  if (focus) nextTick(() => document.querySelector(`.rdd-fn-handle[data-index="${to}"]`)?.focus())
}
function scheduleSave(delay) {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveOrder, delay)
}
async function saveOrder() {
  saveTimer = null
  if (!doc.value) return
  if (saving) { scheduleSave(300); return }      // 上一次还在存: 等它回来再存最新顺序
  const ids = doc.value.functions.map(f => String(f.id))
  if (sameOrder(ids, savedOrder)) return
  saving = true
  const docId = doc.value.id
  try {
    const r = await fde.requirementDocs.reorderFunctions(docId, ids)
    if (String(doc.value?.id) !== String(docId)) return
    savedOrder = ids
    // 存的过程中没再动过: 用后端返回的清单(带新的 sortOrder)
    if (sameOrder(doc.value.functions.map(f => String(f.id)), ids) && !saveTimer) doc.value.functions = r.list
    ElMessage.success({ message: $t('reqdoc.reorder_saved'), duration: 1200 })
  } catch (e) {
    if (String(doc.value?.id) !== String(docId)) return
    clearTimeout(saveTimer)
    saveTimer = null
    const byId = new Map(doc.value.functions.map(f => [String(f.id), f]))
    if (savedOrder.length === byId.size && savedOrder.every(id => byId.has(id))) doc.value.functions = savedOrder.map(id => byId.get(id))
    ElMessage.error($t('reqdoc.reorder_failed', { msg: e.message }))
    // 422 = 功能清单被别人改过(多了 / 少了), 409 = 文档状态变了: 回滚后重新拉一次
    if (e.code === 8310 || e.code === 8304) reload().catch(() => {})
  } finally {
    saving = false
  }
}

function rowIndexOf(el) {
  const tr = el?.closest?.('tr.el-table__row')
  const c = tr && [...tr.classList].find(x => /^rdd-fn-row-\d+$/.test(x))
  return c ? { tr, index: Number(c.slice('rdd-fn-row-'.length)) } : null
}
function onDragStart(index, e) {
  if (!arranging.value) { e.preventDefault(); return }
  dragFrom.value = index
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', String(fnRows.value[index]?.id ?? index))   // Firefox 不 setData 不让拖
  const hit = rowIndexOf(e.target)
  if (hit && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(hit.tr, 14, 14)
}
function onDragOver(e) {
  if (dragFrom.value == null) return
  const hit = rowIndexOf(e.target)
  if (!hit) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'move'
  const r = hit.tr.getBoundingClientRect()
  const after = e.clientY > r.top + r.height / 2
  if (dropAt.value?.index !== hit.index || dropAt.value?.after !== after) dropAt.value = { index: hit.index, after }
}
function onDragLeave(e) {
  if (!e.currentTarget.contains(e.relatedTarget)) dropAt.value = null
}
function onDrop(e) {
  if (dragFrom.value == null) return
  e.preventDefault()
  const from = dragFrom.value
  const at = dropAt.value
  dragFrom.value = null
  dropAt.value = null
  if (at) moveFn(from, dropTarget(from, at.index, at.after), { immediate: true })
}
function onDragEnd() {
  dragFrom.value = null
  dropAt.value = null
}
/** 手柄聚焦后: ↑ / ↓ 移一位, Home / End 到头 / 到尾 */
function onHandleKey(index, e) {
  const last = fnRows.value.length - 1
  const to = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: last }[e.key]
  if (to === undefined) return
  e.preventDefault()
  moveFn(index, Math.max(0, Math.min(last, to)), { focus: true })
}

// ---------------- 粗排计划(0.7.0 P2-a) ----------------
const planDialog = reactive({ open: false, row: null, date: '' })
function planText(row) {
  const l = planLabel(row)
  return l.key ? $t(l.key) : l.text
}
function onPlanCommand(row, command) {
  if (command === 'DATE') {
    Object.assign(planDialog, { open: true, row, date: row.dueDate || '' })
    return
  }
  const body = planBody(command)
  if (body) savePlan(row, body)
}
async function savePlan(row, body) {
  busy.value = `plan-${row.id}`
  try {
    const r = await fde.requirementDocs.setFunctionPlan(doc.value.id, row.id, body)
    const f = r.function
    doc.value.functions = doc.value.functions.map(x => (String(x.id) === String(f.id) ? { ...x, planBucket: f.planBucket, dueDate: f.dueDate } : x))
    if (r.changed) ElMessage.success({ message: $t('reqdoc.plan.set_ok'), duration: 1500 })
    return true
  } catch (e) {
    ElMessage.error($t('reqdoc.plan.set_failed', { msg: e.message }))
    return false
  } finally {
    busy.value = ''
  }
}
async function confirmPlanDate() {
  if (planDialog.row && planDialog.date && await savePlan(planDialog.row, { dueDate: planDialog.date })) planDialog.open = false
}

// ---------------- 评论 ----------------
const sortedComments = computed(() => sortComments(comments.value))
const openCommentCount = computed(() => comments.value.filter(c => !c.resolved).length)
const mentionNames = computed(() => [...new Set([...team.value.map(m => m.name), ...comments.value.flatMap(c => (c.mentions || []).map(m => m.name))])])
const commentHtml = c => renderMentionText(c.body, mentionNames.value)
function anchorLabel(c) {
  const { key, params } = anchorText(c, doc.value?.contentMd || '')
  return $t(key, params)
}

async function postComment(payload, kind) {
  busy.value = kind
  try {
    const c = await fde.requirementDocs.addComment(doc.value.id, payload)
    comments.value = [...comments.value, c]
    ElMessage.success($t('reqdoc.comment_sent'))
    sideTab.value = 'comments'
    revealComment(c.id)
    return c
  } catch (e) {
    ElMessage.error(e.message)
    return null
  } finally {
    busy.value = ''
  }
}
async function sendComment({ body, mentionedUserIds }) {
  if (await postComment({ body, mentionedUserIds }, 'comment')) docBoxRef.value?.clear()
}
async function submitAnchored({ body, mentionedUserIds }) {
  const a = composer.value?.anchor
  if (!a) return
  if (await postComment({ body, mentionedUserIds, ...a }, 'comment-anchor')) composer.value = null
}
async function toggleResolved(c) {
  busy.value = `resolve-${c.id}`
  try {
    const u = await fde.requirementDocs.resolveComment(c.id, !c.resolved)
    comments.value = comments.value.map(x => (String(x.id) === String(u.id) ? u : x))
    ElMessage.success($t(u.resolved ? 'reqdoc.comment_resolved_ok' : 'reqdoc.comment_reopened_ok'))
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}
function revealComment(id) {
  flashComment.value = String(id)
  nextTick(() => {
    document.querySelector(`[data-comment-id="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    setTimeout(() => { if (flashComment.value === String(id)) flashComment.value = '' }, 1800)
  })
}

// ---- 选区 → 浮出「评论」按钮 → 就地输入框 ----
let pendingSel = null
let selTimer = null
const isHeading = el => !!el && /^H[1-6]$/.test(el.tagName)
function topBlock(node) {
  let n = node?.nodeType === 1 ? node : node?.parentElement
  while (n && n.parentElement !== bodyRef.value) n = n.parentElement
  return n
}
function sectionFor(block) {
  if (!block) return { text: '', onHeading: false }
  if (isHeading(block)) return { text: squash(block.textContent), onHeading: true }
  let p = block.previousElementSibling
  while (p && !isHeading(p)) p = p.previousElementSibling
  return { text: p ? squash(p.textContent) : '', onHeading: false }
}
function readSelection() {
  const root = bodyRef.value
  const sel = typeof window !== 'undefined' ? window.getSelection?.() : null
  if (!root || !sel || sel.isCollapsed || !sel.rangeCount) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return null
  const quote = squash(sel.toString())
  if (!quote) return null
  return { quote, offsets: rangeOffsets(root, range), ...sectionFor(topBlock(range.startContainer)), rect: range.getBoundingClientRect() }
}
function updateSelBtn() {
  if (composer.value) return
  if (doc.value?.voided) { selBtn.value = null; return }   // 0.7.7 已作废只读: 不能评论 / 标注
  pendingSel = readSelection()
  if (!pendingSel) { selBtn.value = null; return }
  const r = pendingSel.rect
  // 放在选区下方(手机上系统菜单在上方), 页面坐标, 随页面滚
  selBtn.value = {
    top: Math.round(r.bottom + window.scrollY + 8),
    left: Math.round(Math.min(Math.max(8, r.left + r.width / 2 - 75 + window.scrollX), window.scrollX + document.documentElement.clientWidth - 168))
  }
}
function onSelectionChange() {
  clearTimeout(selTimer)
  selTimer = setTimeout(updateSelBtn, 150)
}
function onBodyMouseUp() { setTimeout(updateSelBtn, 0) }
function openComposer(anchor, rect) {
  const vw = document.documentElement.clientWidth
  const w = Math.min(360, vw - 16)
  composer.value = {
    anchor,
    top: Math.round(rect.bottom + window.scrollY + 8),
    left: Math.round(Math.min(Math.max(8, rect.left), vw - w - 8) + window.scrollX)
  }
  selBtn.value = null
  nextTick(() => anchorBoxRef.value?.focus())
}
function openSelectionComposer() {
  const s = pendingSel || readSelection()
  if (!s || !doc.value) return
  const anchor = anchorFromSelection({ md: doc.value.contentMd || '', quote: s.quote, section: s.text, onHeading: s.onHeading, fallback: doc.value.title })
  openComposer(anchor, s.rect)
  window.getSelection?.()?.removeAllRanges()
  pendingSel = null
}
const imgViewer = ref(null)   // 0.8.3 { urls, index }
function onBodyClick(e) {
  // 0.8.3 点正文里的图片 → 放大查看(选中文字时不触发)
  if (e.target?.tagName === 'IMG' && window.getSelection?.()?.isCollapsed !== false) { imgViewer.value = imagePreview(bodyRef.value, e.target); return }
  const mk = e.target?.closest?.('mark.rdd-hl')
  if (mk && window.getSelection?.()?.isCollapsed !== false) { openAnnPop(mk); return }
  const btn = e.target?.closest?.('.rdd-h-cmt')
  if (!btn || doc.value?.voided) return
  e.preventDefault()
  const h = btn.parentElement
  openComposer({ anchorType: 'SECTION', anchorRef: squash(h.textContent).slice(0, 255), anchorQuote: '' }, btn.getBoundingClientRect())
}
function openFunctionComposer(row, e) {
  const anchor = anchorFromFunction(row)
  if (!anchor.anchorRef) return
  openComposer(anchor, (e?.currentTarget || e?.target)?.getBoundingClientRect?.() || { bottom: 120, left: 20 })
}

// ---- 0.7.0 P2-b 标注: 选中 → 高亮(只标不评论); 点高亮看谁标的、何时、标记已解决 ----
const annotations = ref([])
const showResolvedAnn = ref(false)
const annUnplaced = ref([])
const annPop = ref(null)          // { ids, top, left }
const annStats = computed(() => annotationStats(annotations.value, annUnplaced.value))
const annPopItems = computed(() => (annPop.value ? annotations.value.filter(a => annPop.value.ids.includes(String(a.id))) : []))
async function loadAnnotations() {
  try {
    const r = await fde.requirementDocs.annotations(route.params.id)
    annotations.value = r.list || []
  } catch { annotations.value = [] }   // 标注加载失败不挡正文
}
function paintAnnotations() {
  const root = bodyRef.value
  if (!root) return
  unwrapMarks(root)
  const { placed, unplaced } = placeAnnotations(root.textContent, visibleAnnotations(annotations.value, showResolvedAnn.value))
  annUnplaced.value = unplaced
  applyMarks(root, toSegments(placed), new Set(annotations.value.filter(a => a.resolved).map(a => String(a.id))))
}
watch([contentHtml, annotations, showResolvedAnn], () => nextTick(paintAnnotations))
async function addHighlight() {
  const s = pendingSel || readSelection()
  if (!s?.offsets || !doc.value || busy.value === 'highlight') return
  if (!s.offsets.quote.trim()) return
  if (s.offsets.quote.length > 1000) { ElMessage.warning($t('reqdoc.ann_too_long')); return }
  busy.value = 'highlight'
  try {
    const anchor = anchorFromSelection({ md: doc.value.contentMd || '', quote: s.quote, section: s.text, onHeading: s.onHeading, fallback: doc.value.title })
    const a = await fde.requirementDocs.annotate(doc.value.id, { quote: s.offsets.quote, startOffset: s.offsets.start, endOffset: s.offsets.end, anchorRef: anchor.anchorRef })
    annotations.value = [...annotations.value, a]
    window.getSelection?.()?.removeAllRanges()
    selBtn.value = null
    pendingSel = null
    ElMessage.success($t('reqdoc.ann_added'))
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}
function openAnnPop(mark) {
  const r = mark.getBoundingClientRect()
  const vw = document.documentElement.clientWidth
  annPop.value = {
    ids: String(mark.dataset.ann || '').split(' ').filter(Boolean),
    top: Math.round(r.bottom + window.scrollY + 6),
    left: Math.round(Math.min(Math.max(8, r.left), vw - Math.min(320, vw - 16) - 8) + window.scrollX)
  }
  selBtn.value = null
}
async function toggleAnnotation(a) {
  busy.value = `ann-${a.id}`
  try {
    const u = await fde.requirementDocs.resolveAnnotation(a.id, !a.resolved)
    annotations.value = annotations.value.map(x => (String(x.id) === String(u.id) ? u : x))
    ElMessage.success($t(u.resolved ? 'reqdoc.ann_resolved_ok' : 'reqdoc.ann_reopened_ok'))
    // 已解决的默认不画: 浮层跟着收起
    if (u.resolved && !showResolvedAnn.value && annPopItems.value.every(x => x.resolved)) annPop.value = null
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}
function onDocMouseDown(e) {
  if (!annPop.value) return
  if (e.target?.closest?.('.rdd-ann-pop') || e.target?.closest?.('mark.rdd-hl')) return
  annPop.value = null
}

// ---- 锚点跳回正文 ----
const fnRowClass = ({ rowIndex }) => [
  `rdd-fn-row-${rowIndex}`,
  dragFrom.value === rowIndex ? 'rdd-dragging' : '',
  dropAt.value && dropAt.value.index === rowIndex ? (dropAt.value.after ? 'rdd-drop-after' : 'rdd-drop-before') : ''
].filter(Boolean).join(' ')
function flashEl(el) {
  el.classList.remove('rdd-flash')
  void el.offsetWidth
  el.classList.add('rdd-flash')
  setTimeout(() => el.classList.remove('rdd-flash'), 2000)
}
/** 渲染后的正文里含这段字的最小块(段落 / 列表项 / 单元格 / 标题…); 片段太长就逐级缩短再找 */
function findTextBlock(root, quote) {
  const q = squash(quote)
  const els = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,td,th,pre,blockquote,dt,dd')]
  for (const probe of [q.slice(0, 40), q.slice(0, 16), q.slice(0, 6)]) {
    if (!probe) continue
    const hits = els.filter(e => squash(e.textContent).includes(probe))
    if (hits.length) return hits.sort((a, b) => a.textContent.length - b.textContent.length)[0]
  }
  return null
}
function findHeading(root, text) {
  const t = squash(text)
  return t ? [...root.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h => squash(h.textContent) === t) || null : null
}
// 0.7.4 从功能列表 / 功能详情带 ?fn=<功能id> 过来: 切到功能清单, 高亮这一行; 正文里对应的表格行 / 列表项也闪一下
let fnFocusDone = ''
async function focusFunctionFromQuery() {
  const fid = String(route.query.fn || '')
  if (!fid || !doc.value || fnFocusDone === `${doc.value.id}:${fid}`) return
  fnFocusDone = `${doc.value.id}:${fid}`
  sideTab.value = 'functions'
  drafts.value = null
  await nextTick()
  const i = fnRows.value.findIndex(f => String(f.id) === fid)
  if (i < 0) { ElMessage.info($t('reqdoc.fn_not_found')); return }
  const f = fnRows.value[i]
  const root = bodyRef.value
  const block = root ? findTextBlock(root, f.name) : null
  const inBody = block ? (block.closest('tr') || block) : null
  if (inBody) { inBody.scrollIntoView({ behavior: 'smooth', block: 'center' }); flashEl(inBody) }
  const row = document.querySelector(`.rdd-fn-row-${i}`)
  if (row) {
    row.classList.add('rdd-fn-focus')
    // 宽屏右栏吸顶且自己滚动: 只滚右栏(不和正文的窗口滚动抢); 窄屏右栏在正文下面, 正文里找不到时才把窗口滚到清单这一行
    const side = row.closest('.rdd-side')
    if (side && side.scrollHeight > side.clientHeight + 1) {
      const top = row.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop
      side.scrollTo({ top: Math.max(0, top - side.clientHeight / 2), behavior: 'smooth' })
    } else if (!inBody) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
    flashEl(row)
  }
}
watch(() => [doc.value?.id, route.query.fn], () => { if (doc.value && route.query.fn) nextTick(focusFunctionFromQuery) })

async function jumpToAnchor(c) {
  if (c.anchorType === 'FUNCTION') {
    sideTab.value = 'functions'
    drafts.value = null
    await nextTick()
    const i = fnRows.value.findIndex(f => anchorFromFunction(f).anchorRef === c.anchorRef)
    const row = i >= 0 ? document.querySelector(`.rdd-fn-row-${i}`) : null
    if (!row) { ElMessage.info($t('reqdoc.anchor_missing')); return }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' })
    flashEl(row)
    return
  }
  const root = bodyRef.value
  if (!root) { ElMessage.info($t('reqdoc.anchor_missing')); return }
  let el = null
  if (c.anchorQuote && c.anchorType === 'LINE') el = findTextBlock(root, c.anchorQuote)
  if (!el) el = findHeading(root, c.anchorType === 'SECTION' ? c.anchorRef : sectionOfLine(doc.value?.contentMd || '', Number(c.anchorRef) || 0))
  if (!el && c.anchorQuote) el = findTextBlock(root, c.anchorQuote)
  if (!el) { ElMessage.info($t('reqdoc.anchor_missing')); return }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  flashEl(el)
}

// ---------------- 导出 / 编辑 ----------------
async function doExport() {
  busy.value = 'export'
  try {
    const res = await fde.requirementDocs.exportFile(doc.value.id)
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      throw new Error(j.message || `HTTP ${res.status}`)
    }
    const blob = await res.blob()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filenameFromDisposition(res.headers.get('content-disposition')) || exportFilename(doc.value)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    ElMessage.success($t('reqdoc.exported'))
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}
async function onSaved() { await reload() }
// 0.8.3 Word 原件重新解析: 把原件里的图片补进正文(不动文字; 重复点不重复插、不多存文件)
async function doReparseDocx() {
  busy.value = 'reparse-docx'
  try {
    const r = await fde.requirementDocs.reparseDocx(doc.value.id)
    const m = reparseDocxMessage(r)
    if (r.changed) await reload()
    ElMessage[r.changed ? 'success' : 'info']($t(m.key, m.params))
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}
// 0.8.4 已批准文档「重新解析（补图）」(ADMIN / 项目负责人): 二次确认写清只更新正文里的图片, 状态 / 审批 / 功能 / 评论都不动
async function doReparseImages() {
  try {
    await ElMessageBox.confirm($t('reqdoc.reparse_images_confirm'), $t('reqdoc.reparse_images_confirm_title'), {
      type: 'warning', confirmButtonText: $t('reqdoc.reparse_images_ok'), cancelButtonText: $t('common.cancel')
    })
  } catch { return }
  busy.value = 'reparse-images'
  try {
    const r = await fde.requirementDocs.reparseImages(doc.value.id)
    const m = reparseDocxMessage(r)
    if (r.changed) await reload()
    ElMessage[r.changed ? 'success' : 'info']($t(m.key, m.params))
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}
// 0.7.0 P1-b2 已批准只读: 改内容要走新版本(版本 +1 重新评审), 本轮只提示
function explainNewVersion() {
  ElMessageBox.alert($t('reqdoc.new_version_hint'), $t('reqdoc.new_version_title'), { type: 'info', confirmButtonText: $t('reqdoc.got_it') }).catch(() => {})
}

watch(() => route.params.id, (id, old) => {
  if (id && id !== old) {
    if (saveTimer) { clearTimeout(saveTimer); saveOrder() }
    drafts.value = null
    load()
  }
})
onMounted(() => {
  load()
  document.addEventListener('selectionchange', onSelectionChange)
  document.addEventListener('mousedown', onDocMouseDown)
})
onBeforeUnmount(() => {
  if (saveTimer) { clearTimeout(saveTimer); saveOrder() }   // 离开页面前把没存的顺序存掉
  observer?.disconnect()
  document.removeEventListener('selectionchange', onSelectionChange)
  document.removeEventListener('mousedown', onDocMouseDown)
  clearTimeout(selTimer)
})
</script>

<style scoped>
.rdd-page { min-width: 0; }
.rdd-crumb { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; font-size: 13px; min-width: 0; }
.rdd-back { display: inline-flex; align-items: center; gap: 4px; color: #5c574f; text-decoration: none; flex-shrink: 0; }
.rdd-back:hover { color: #1c1917; }
.rdd-proj { color: #8a847a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }

.rdd-head { display: flex; gap: 16px; align-items: flex-start; justify-content: space-between; background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 12px; padding: 16px 18px; margin-bottom: 14px; }
.rdd-head-main { min-width: 0; flex: 1; }
.rdd-title-row { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.rdd-no { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: #8a847a; flex-shrink: 0; }
.rdd-title { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
.rdd-badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.rdd-people { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; margin-left: 6px; font-size: 12px; color: #8a847a; }
.rdd-timeline { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; margin-top: 8px; font-size: 13px; color: #44403c; line-height: 1.5; }
.rdd-tl-dates { font-variant-numeric: tabular-nums; }
.rdd-tl-span { color: #5c574f; }
.rdd-tl-phase.tone-danger { color: #fff; background: #c0392b; border-radius: 3px; padding: 0 5px; font-size: 12px; }
.rdd-tl-phase.tone-primary { color: #2e7d4f; font-weight: 500; }
.rdd-tl-phase.tone-info { color: #8a847a; }
.rdd-tl-unset { color: #a8a29e; }
.rdd-tl-edit { margin-left: 2px; }
.rdd-wait { margin-top: 8px; font-size: 12px; color: #b3771e; }
.rdd-self-hint { margin-top: 8px; font-size: 12px; color: #67708a; overflow-wrap: anywhere; }
.rdd-self-tag { margin-left: 6px; vertical-align: 1px; }
.rdd-readonly { margin-top: 8px; font-size: 12px; color: #2e7d4f; }
/* 0.7.7 作废红条 / 作废审批黄条 */
.rdd-void-bar { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin-bottom: 12px; padding: 10px 14px; border-radius: 10px; background: #fdecea; border: 1px solid #f5c2bb; color: #a8321f; font-size: 13px; line-height: 1.6; }
.rdd-void-label { font-weight: 700; }
.rdd-void-reason { color: #7f1d1d; overflow-wrap: anywhere; min-width: 0; }
.rdd-void-meta { color: #b4533f; font-size: 12px; }
.rdd-voidreq-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin-bottom: 12px; padding: 10px 14px; border-radius: 10px; background: #fef9c3; border: 1px solid #fde68a; color: #854d0e; font-size: 13px; line-height: 1.6; }
.rdd-voidreq-text { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; gap: 2px 10px; }
.rdd-voidreq-reason { flex-basis: 100%; color: #713f12; overflow-wrap: anywhere; }
.rdd-voidreq-acts { display: flex; gap: 8px; flex-wrap: wrap; }
.rdd-voidreq-acts .el-button + .el-button { margin-left: 0; }
.rdd-page.is-voided :deep(.rdd-h-cmt) { display: none; }
.rdd-detached-tip { margin: 6px 0; font-size: 12px; color: #8a847a; }
.rdd-reject-note { margin-top: 8px; font-size: 13px; color: #c0392b; overflow-wrap: anywhere; }
.rdd-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; max-width: 50%; }
.rdd-check { margin: 0 0 14px; }
.rdd-actions .el-button + .el-button { margin-left: 0; }
.rdd-link-btn { text-decoration: none; }

.rdd-grid { display: grid; grid-template-columns: minmax(0, 1fr) 156px minmax(420px, 520px); gap: 14px; align-items: start; }
.rdd-grid.no-toc { grid-template-columns: minmax(0, 1fr) minmax(420px, 520px); }
.rdd-doc { background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 12px; padding: 18px 22px; min-width: 0; }
.rdd-pdf { width: 100%; height: 78vh; border: 1px solid rgba(28, 25, 23, .1); border-radius: 6px; background: #f6f5f2; }
.rdd-pdf-open { display: inline-block; margin-top: 8px; font-size: 13px; color: #1c1917; }

.rdd-toc { position: sticky; top: 76px; min-width: 0; }
.rdd-toc-inner { max-height: calc(100vh - 96px); overflow-y: auto; padding: 4px 0 4px 10px; border-left: 2px solid rgba(28, 25, 23, .08); }
.rdd-toc-title { font-size: 12px; font-weight: 600; color: #8a847a; margin-bottom: 6px; letter-spacing: .04em; }
.rdd-toc a, .rdd-toc-inline a { display: block; font-size: 13px; line-height: 1.4; padding: 4px 0; color: #5c574f; text-decoration: none; overflow-wrap: anywhere; }
.rdd-toc a:hover { color: #1c1917; }
.rdd-toc a.active { color: #1c1917; font-weight: 600; }
.rdd-toc a.d1, .rdd-toc-inline a.d1 { padding-left: 10px; }
.rdd-toc a.d2, .rdd-toc-inline a.d2 { padding-left: 20px; font-size: 12px; }
.rdd-toc-inline { margin: -4px 0 12px; padding: 8px 12px; background: #faf9f7; border-radius: 8px; }
.rdd-toc-inline summary { cursor: pointer; font-size: 13px; font-weight: 600; color: #5c574f; }

.rdd-side { background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 12px; padding: 4px 14px 14px; min-width: 0; position: sticky; top: 76px; max-height: calc(100vh - 92px); overflow-y: auto; }
.rdd-tabs :deep(.el-tabs__item) { padding: 0 12px; }
.rdd-count { font-style: normal; font-size: 11px; color: #8a847a; font-family: ui-monospace, Menlo, monospace; margin-left: 2px; }
.rdd-fn-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.rdd-fn-bar .el-button + .el-button { margin-left: 0; }
.rdd-spacer { flex: 1; }
.rdd-draft-alert { margin-bottom: 8px; }
.rdd-draft-alert :deep(.el-alert__title) { font-size: 12px; line-height: 1.5; font-weight: 600; color: #3a352f; }
.rdd-draft-alert :deep(.el-alert__description) { font-size: 12px; line-height: 1.5; margin-top: 2px; }
.rdd-extract-skipped { color: #8a847a; margin-top: 2px; }
.rdd-zero { border: 1px dashed rgba(28, 25, 23, .18); border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; font-size: 13px; line-height: 1.6; }
.rdd-zero-title { font-weight: 600; color: #3a352f; }
.rdd-zero-ways { list-style: none; padding: 0; margin: 6px 0 0; }
.rdd-zero-ways li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; padding: 3px 0; }
.rdd-zero-no { color: #d2521e; font-weight: 600; }
.rdd-zero-heads { margin-top: 6px; }
.rdd-zero-heads summary { cursor: pointer; color: #5c574f; font-size: 12px; }
.rdd-zero-head { font-size: 12px; padding: 1px 0 1px 8px; }
.rdd-add-row { margin-top: 4px; }
.rdd-fn-table { width: 100%; }
.rdd-fn-table :deep(.cell) { padding: 0 6px; }
.rdd-fn-name { font-weight: 500; }
/* 0.7.9 草稿说明首句 / 回填条 */
.rdd-fn-desc { font-size: 11px; color: #868580; line-height: 1.4; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
/* 0.8.1 交互要求: 草稿预览 / 缺失红字(可点补写) / 已入库的「交互待补」灰标 */
.rdd-fn-ix { display: block; width: 100%; padding: 0; border: 0; background: none; text-align: left; cursor: pointer; font-size: 11px; color: #5b5a55; line-height: 1.4; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rdd-fn-ix b { font-weight: 600; color: #2e7d4f; margin-right: 2px; }
.rdd-fn-ix:hover { text-decoration: underline; }
.rdd-ix-miss { display: inline-block; margin-top: 3px; padding: 1px 6px; border: 1px solid #f3c1bd; border-radius: 4px; background: #fdf1f0; color: #c0392b; font-size: 11px; line-height: 1.5; cursor: pointer; white-space: nowrap; }
.rdd-ix-miss:hover { background: #fbe3e1; }
.rdd-ix-pending { display: inline-block; margin-top: 3px; padding: 0 6px; border-radius: 4px; background: #f1efec; color: #78716c; font-size: 11px; line-height: 18px; white-space: nowrap; }
@media (max-width: 767px) { .rdd-ix-miss { min-height: 32px; line-height: 28px; } }
.rdd-backfill { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 0 0 8px; }
.rdd-backfill-res { font-size: 12px; color: #57534e; }
/* 0.7.4 功能清单 → 功能详情 */
.rdd-fn-open { display: inline-block; margin-left: 4px; padding: 0; border: 0; background: none; cursor: pointer; font: inherit; font-size: 12px; color: #9a5b13; text-decoration: none; white-space: nowrap; }
.rdd-fn-name-btn { padding: 0; border: 0; background: none; cursor: pointer; font: inherit; color: #1c1917; text-align: left; overflow-wrap: anywhere; }
.rdd-fn-name-btn:hover, .rdd-fn-name-btn:focus-visible { color: #d2521e; text-decoration: underline; outline: none; }
.rdd-fn-open:hover { text-decoration: underline; }
:deep(.rdd-fn-focus) > td { background: #fff8e6 !important; }
.rdd-ac { white-space: pre-line; font-size: 12px; color: #5c574f; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.rdd-done { color: #2e7d4f; }
.rd-mono { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
.rdd-muted { color: #8a847a; font-size: 12px; }
.rdd-empty-tab { color: #8a847a; font-size: 13px; padding: 18px 4px; line-height: 1.6; }

.rdd-comments { max-height: 52vh; overflow-y: auto; }
.rdd-comment { padding: 10px 6px; border-bottom: 1px solid rgba(28, 25, 23, .06); border-radius: 6px; transition: background-color .3s; }
.rdd-comment.resolved .rdd-comment-body, .rdd-comment.resolved .rdd-comment-quote { color: #a29d94; }
.rdd-comment.flash { background: #fff6e0; }
.rdd-comment-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.rdd-anchor { display: inline-flex; align-items: center; gap: 3px; margin-top: 4px; font-size: 12px; color: #9a5b13; text-decoration: none; max-width: 100%; overflow-wrap: anywhere; }
.rdd-anchor:hover { text-decoration: underline; }
.rdd-anchor.plain { color: #8a847a; }
.rdd-comment-quote { margin-top: 4px; font-size: 12px; color: #5c574f; background: #faf9f7; border-left: 3px solid #d9b26f; padding: 3px 8px; border-radius: 4px; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.rdd-comment-body { margin-top: 4px; font-size: 13px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.rdd-comment-body :deep(.at-mention) { color: #d2521e; font-weight: 600; background: #fdf3ee; padding: 0 3px; border-radius: 3px; }
.rdd-comment-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
.rdd-comment-new { margin-top: 12px; }
.rdd-comment-new-label { font-size: 12px; color: #8a847a; margin-bottom: 6px; }
.rdd-sel-tip { margin-top: 14px; font-size: 12px; color: #a29d94; }
.rdd-ann-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; padding: 6px 10px; font-size: 12px; color: #5c574f; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; }
.rdd-ann-lost { color: #b45309; }
.rdd-ann-toggle { margin-left: auto; height: auto; }
.rdd-fn-rate { font-size: 12px; color: #5c574f; font-variant-numeric: tabular-nums; }
.rdd-fn-progress { margin: -2px 0 8px; }
.rdd-arrange-tip { font-size: 12px; color: #a29d94; margin: 0 0 6px; }

/* P2-a 排序: 手柄(桌面拖拽 + 键盘) / ↑↓ 按钮(触屏、窄屏兜底) */
.rdd-fn-table :deep(.rdd-fn-order-col .cell) { padding: 0 2px; overflow: visible; }
.rdd-fn-handle { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 26px; padding: 0; border: 0; border-radius: 5px; background: transparent; color: #b8b2a8; cursor: grab; vertical-align: middle; touch-action: none; }
.rdd-fn-handle svg { fill: currentColor; }
.rdd-fn-handle:hover { color: #5c574f; background: #f3efe8; }
.rdd-fn-handle:focus-visible { outline: 2px solid #d2521e; outline-offset: 1px; color: #1c1917; }
.rdd-fn-handle:active { cursor: grabbing; }
.rdd-fn-move { display: none; }
.rdd-fn-mv { width: 26px; height: 26px; padding: 0; border: 1px solid rgba(28, 25, 23, .12); border-radius: 6px; background: #fff; color: #5c574f; font-size: 13px; line-height: 1; cursor: pointer; }
.rdd-fn-mv:disabled { opacity: .35; cursor: default; }
.rdd-fn-mv:not(:disabled):active { background: #f3efe8; }
.rdd-fn-table :deep(tr.rdd-dragging) td { opacity: .45; }
.rdd-fn-table :deep(tr.rdd-drop-before) td { box-shadow: inset 0 2px 0 #d2521e; }
.rdd-fn-table :deep(tr.rdd-drop-after) td { box-shadow: inset 0 -2px 0 #d2521e; }
.rdd-fn-wrap.dragging :deep(.el-table__row:hover > td) { background: transparent; }
@media (hover: none), (max-width: 767px) {
  .rdd-fn-handle { display: none; }
  .rdd-fn-move { display: inline-flex; flex-direction: column; gap: 4px; padding: 2px 0; }
  .rdd-fn-table :deep(.rdd-fn-order-col) { width: 34px; }
}

/* 计划: 点开下拉改; 未排灰色虚线 */
.rdd-plan { max-width: 100%; padding: 1px 6px; border: 1px solid rgba(210, 82, 30, .35); border-radius: 10px; background: #fdf3ee; color: #b4461a; font-size: 12px; line-height: 18px; cursor: pointer; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rdd-plan.empty { border-style: dashed; border-color: rgba(28, 25, 23, .2); background: transparent; color: #a29d94; }
.rdd-plan:hover { border-color: #d2521e; }
.rdd-plan.busy { opacity: .5; }
.rdd-plan-ro { font-size: 12px; color: #5c574f; white-space: nowrap; }
.rdd-fn-owner { margin-top: 2px; font-size: 12px; color: #8a847a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rdd-plan-ro.empty { color: #a29d94; }
.rdd-plan-dlg-label { font-size: 13px; margin-bottom: 8px; overflow-wrap: anywhere; }
.rdd-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.rdd-fn-cmt { margin-left: 4px; color: #a29d94; opacity: 0; transition: opacity .15s; vertical-align: -2px; }
.rdd-fn-table :deep(.el-table__row:hover) .rdd-fn-cmt, .rdd-fn-cmt:focus-visible { opacity: 1; }
@media (hover: none) { .rdd-fn-cmt { opacity: 1; } }

.rdd-trail { padding: 6px 0 0 2px; }
.rdd-trail-line { font-size: 13px; }
.rdd-trail-comment { margin-top: 4px; font-size: 12px; color: #5c574f; background: #faf9f7; padding: 6px 8px; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; }

@media (max-width: 1023px) {
  .rdd-grid, .rdd-grid.no-toc { grid-template-columns: minmax(0, 1fr); }
  .rdd-side { position: static; max-height: none; overflow: visible; }
  .rdd-comments { max-height: none; overflow: visible; }
}
@media (max-width: 767px) {
  .rdd-head { flex-direction: column; padding: 14px; }
  .rdd-actions { max-width: none; justify-content: flex-start; }
  .rdd-title { font-size: 18px; }
  .rdd-doc { padding: 14px; }
  .rdd-people { margin-left: 0; width: 100%; }
  .rdd-pdf { height: 60vh; }
  /* 手机 390 头部收敛: 「已批准 · 只读…」提示收起(已有「已批准」标签, 桌面保留); 按钮点击区 ≥ 44px、相邻 ≥ 8px */
  .rdd-readonly { display: none; }
  .rdd-timeline { margin-top: 16px; }
  .rdd-tl-edit.el-button { min-height: 44px; margin-top: -8px; margin-bottom: -8px; padding: 0 6px; }
  .rdd-actions .el-button { height: 44px; padding: 0 16px; }
  /* 0.8.20 功能清单点按区: 命中区高 ≥ 44px、相邻 ≥ 8px(只在手机, 桌面不变; 不改配色) */
  .rdd-backfill .el-button { height: 44px; }
  .rdd-fn-move { gap: 8px; }
  .rdd-fn-mv { height: 44px; }
  .rdd-fn-table :deep(.rdd-fn-name-col .cell:has(.rdd-fn-name-btn)) { display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; }
  .rdd-fn-name-btn { display: flex; align-items: center; flex: 1 0 100%; min-height: 44px; margin-bottom: 8px; }
  .rdd-fn-cmt.el-button { height: 44px; min-width: 28px; padding: 0 6px; margin-left: 0; }
  .rdd-fn-open { display: inline-flex; align-items: center; min-height: 44px; margin-left: 0; }
  .rdd-plan { min-height: 44px; padding: 0 10px; }
}
</style>

<style>
/* 0.8.1 交互要求被拦的确认框 / 补写框: 保留换行, 手机上不溢出 */
.rdd-ix-box { max-width: calc(100vw - 24px); }
.rdd-ix-box .el-message-box__message p { white-space: pre-line; word-break: break-word; }
.rdd-ix-box textarea { min-height: 120px !important; }
.rdd-plan-on { font-weight: 600; color: #d2521e !important; }

/* 布局的 el-main 是 overflow:auto, 会让目录 / 右栏的 position:sticky 失效(页面是 window 滚动)。
   只在需求文档详情页放开, 不动其他页面 */
.el-main:has(.rdd-page) { overflow: visible; }

/* P1-b2 行级评论: 正文是 v-html, 以下不能 scoped。浮层 z-index 1990: 盖住页面, 但要在 Element Plus 弹层(@ 下拉 / 消息框, 2000 起)之下 */
.rdd-md h1, .rdd-md h2, .rdd-md h3 { position: relative; }
.rdd-h-cmt { margin-left: 8px; width: 22px; height: 22px; border: 0; border-radius: 5px; background: transparent; cursor: pointer; vertical-align: middle; opacity: 0; transition: opacity .15s, background-color .15s; padding: 0; }
.rdd-h-cmt::before { content: '💬'; font-size: 13px; line-height: 22px; }
.rdd-md h1:hover .rdd-h-cmt, .rdd-md h2:hover .rdd-h-cmt, .rdd-md h3:hover .rdd-h-cmt, .rdd-h-cmt:focus-visible { opacity: .75; }
.rdd-h-cmt:hover { opacity: 1 !important; background: #f3efe8; }
@media (hover: none) { .rdd-h-cmt { opacity: .6; } }
/* 0.8.20 手机「评论本节」命中区 44×44; 负外边距抵掉多出来的高度(标题行高不变), 图标位置不动 */
@media (max-width: 767px) {
  .rdd-h-cmt { width: 44px; height: 44px; margin: -11px 0 -11px -3px; }
  .rdd-h-cmt::before { line-height: 44px; }
  /* 标题紧挨标题(如「二、目标」下面直接「2.1」)时拉开到 30px, 两个 44px 命中区之间留 ≥ 8px */
  .rdd-md :is(h1, h2, h3) + :is(h1, h2, h3) { margin-top: 30px; }
}
.rdd-flash { animation: rdd-flash 2s ease-out; }
.rdd-md .rdd-flash { border-radius: 4px; }
@keyframes rdd-flash { 0%, 35% { background-color: #ffe7a8; box-shadow: 0 0 0 4px #ffe7a8; } 100% { background-color: transparent; box-shadow: 0 0 0 4px transparent; } }
/* 0.7.0 P2-b 标注: 单一高亮色; 已解决(勾了显示已解决时)变灰虚线 */
.rdd-md mark.rdd-hl { background: #fde68a; color: inherit; border-radius: 2px; padding: 0; cursor: pointer; box-shadow: 0 1px 0 #f59e0b; }
.rdd-md mark.rdd-hl:hover { background: #fcd34d; }
.rdd-md mark.rdd-hl.resolved { background: transparent; box-shadow: none; border-bottom: 1px dashed #a8a29e; }
.rdd-sel-bar { position: absolute; z-index: 1990; display: flex; gap: 6px; }
.rdd-sel-bar .rdd-sel-btn { position: static; }
.rdd-sel-hl { display: inline-flex; align-items: center; gap: 6px; }
.rdd-ann-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; background: #fde68a; box-shadow: inset 0 -1px 0 #f59e0b; flex-shrink: 0; }
.rdd-ann-pop { position: absolute; z-index: 1990; width: min(320px, calc(100vw - 16px)); max-height: 60vh; overflow: auto; background: #fff; border: 1px solid rgba(28, 25, 23, .12); border-radius: 10px; box-shadow: 0 10px 30px rgba(0, 0, 0, .16); padding: 10px 12px; box-sizing: border-box; }
.rdd-ann-pop.sheet { position: fixed; left: 0; right: 0; bottom: 0; top: auto; width: 100%; border-radius: 14px 14px 0 0; padding: 12px 14px calc(14px + env(safe-area-inset-bottom)); }
.rdd-ann-close { position: absolute; top: 4px; right: 6px; border: 0; background: transparent; font-size: 18px; line-height: 1; color: #8a847a; cursor: pointer; padding: 4px; }
.rdd-ann-item + .rdd-ann-item { border-top: 1px dashed rgba(28, 25, 23, .1); margin-top: 8px; padding-top: 8px; }
.rdd-ann-who { font-size: 13px; color: #5c574f; padding-right: 18px; }
.rdd-ann-who b { color: #1c1917; }
.rdd-ann-quote { margin: 4px 0 6px; font-size: 13px; color: #1c1917; background: #fffbeb; border-left: 3px solid #fde68a; padding: 3px 8px; overflow-wrap: anywhere; max-height: 5.5em; overflow: hidden; }
.rdd-ann-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.rdd-ann-done { color: #2e7d4f; }
.rdd-sel-btn { position: absolute; z-index: 1990; padding: 5px 12px; font-size: 13px; color: #fff; background: #1c1917; border: 0; border-radius: 16px; box-shadow: 0 4px 14px rgba(0, 0, 0, .18); cursor: pointer; white-space: nowrap; }
.rdd-sel-btn:hover { background: #3a3530; }
.rdd-composer { position: absolute; z-index: 1990; width: min(360px, calc(100vw - 16px)); background: #fff; border: 1px solid rgba(28, 25, 23, .12); border-radius: 10px; box-shadow: 0 10px 30px rgba(0, 0, 0, .16); padding: 10px 12px 12px; box-sizing: border-box; }
.rdd-composer.sheet { position: fixed; left: 0; right: 0; bottom: 0; top: auto; width: 100%; border-radius: 14px 14px 0 0; padding: 12px 14px calc(14px + env(safe-area-inset-bottom)); }
.rdd-composer-head { display: flex; align-items: center; gap: 4px; font-size: 12px; color: #9a5b13; margin-bottom: 8px; overflow-wrap: anywhere; }
</style>
