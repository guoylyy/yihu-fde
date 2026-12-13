// 0.7.0 P2-b 需求文档标注: 请求体校验(偏移区间与原文长度一致)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseAnnotationBody, DocError, ANNOTATION_QUOTE_MAX } from '../../src/services/requirementDocs.js'

test('parseAnnotationBody: 合法 → 原样留 quote(不压空白), anchorRef 截 255; 空 anchorRef → null', () => {
  assert.deepEqual(parseAnnotationBody({ quote: '纸质 单据\n', startOffset: 10, endOffset: 16, anchorRef: ' 12 ' }), { quote: '纸质 单据\n', startOffset: 10, endOffset: 16, anchorRef: '12' })
  assert.equal(parseAnnotationBody({ quote: 'a', startOffset: 0, endOffset: 1, anchorRef: '' }).anchorRef, null)
  assert.equal(parseAnnotationBody({ quote: 'a', startOffset: 0, endOffset: 1, anchorRef: 'x'.repeat(300) }).anchorRef.length, 255)
})

test('parseAnnotationBody: 空原文 / 超长 / 偏移非整数 / 倒序 / 负数 / 长度对不上 → VALIDATION', () => {
  const bad = [
    {}, { quote: '   ', startOffset: 0, endOffset: 3 },
    { quote: 'x'.repeat(ANNOTATION_QUOTE_MAX + 1), startOffset: 0, endOffset: ANNOTATION_QUOTE_MAX + 1 },
    { quote: 'ab', startOffset: '0', endOffset: 2 }, { quote: 'ab', startOffset: 1.5, endOffset: 3.5 },
    { quote: 'ab', startOffset: 2, endOffset: 0 }, { quote: 'ab', startOffset: -1, endOffset: 1 },
    { quote: 'ab', startOffset: 0, endOffset: 3 }
  ]
  for (const b of bad) assert.throws(() => parseAnnotationBody(b), e => e instanceof DocError && e.kind === 'VALIDATION', JSON.stringify(b).slice(0, 60))
})
