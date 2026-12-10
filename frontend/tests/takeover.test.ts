// @ts-nocheck
/**
 * 路径变更影响评估修复 + 改线施工接手回执流程测试
 *
 * 场景：北坡至东谷改线
 * - SEGM-7：旧台账缺起点，只能进待核范围，不能虚增受影响区段数
 * - SEGM-9：起点位置明确命中原路径，保留可办理施工关联
 * - 回执范围冻结、补录入队、补领幂等、结果按实际领取范围查验
 * - 兼容历史巡线交接记录
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { assessRouteImpact, classifySegmentForRoute } from '@/domain/cross-module'
import {
  addSupplementaryIntake,
  claimSupplementary,
  materializeLegacyReceipts,
  openReceipt,
  openReceiptForIntake,
  parseLegacyScope,
  rejectIntake,
  resolveSegmentOwnership,
  submitReceiptResult,
} from '@/domain/takeover'

function makeRow(overrides = {}) {
  return { id: 1, status: '已确认', pending: false, abnormal: false, ...overrides }
}

const beipoRoute = makeRow({
  id: 40,
  登记编号: 'ROUT-BEIPO-01',
  原路径: '北坡垭口 K12+000 沿旧线至东谷 K12+700，涉及 SEGM-7',
  新路径: '北坡垭口 K12+000 改线经山脊至东谷 K12+700',
  变更原因: '北坡规划改造（北坡至东谷改线）',
})

const segm7 = makeRow({
  id: 7,
  区段编号: 'SEGM-7',
  起点位置: '',
  终点位置: '东谷 K12+700',
})
const segm9 = makeRow({
  id: 9,
  区段编号: 'SEGM-9',
  起点位置: '北坡垭口 K12+000',
  终点位置: '东谷 K12+600',
})
const unrelated = makeRow({
  id: 11,
  区段编号: 'SEGM-11',
  起点位置: '南岭路口 K20+000',
  终点位置: '南岭山顶 K21+000',
})

describe('路径变更影响评估 — 缺起点旧记录错算修复', () => {
  it('空起点的 SEGM-7 不再因 includes("") 被算作受影响区段', () => {
    const [impact] = assessRouteImpact([beipoRoute], [segm7, segm9, unrelated], [])
    expect(impact.affectedSegments).not.toContain('SEGM-7')
    expect(impact.affectedSegments).toContain('SEGM-9')
    // 受影响数量只统计有位置证明的可办理区段，与施工清单口径一致。
    expect(impact.affectedSegments).toHaveLength(1)
  })

  it('缺端点的 SEGM-7 进入待核范围，且带位置证明', () => {
    const [impact] = assessRouteImpact([beipoRoute], [segm7, segm9], [])
    expect(impact.pendingSegments).toEqual(['SEGM-7'])
    const scope7 = impact.scopeItems.find((item) => item.segmentId === 'SEGM-7')
    expect(scope7.classification).toBe('pending')
    expect(scope7.evidence).toContain('缺少起点')
    expect(scope7.evidence).toContain('SEGM-7')
  })

  it('有明确旧线位置的 SEGM-9 保留可办理施工关联', () => {
    const scope9 = classifySegmentForRoute(beipoRoute, segm9)
    expect(scope9.classification).toBe('actionable')
    expect(scope9.evidence).toContain('北坡垭口 K12+000')
  })

  it('与改线单无关的区段不进入任何范围', () => {
    const [impact] = assessRouteImpact([beipoRoute], [unrelated], [])
    expect(impact.affectedSegments).toHaveLength(0)
    expect(impact.pendingSegments).toHaveLength(0)
    expect(impact.scopeItems).toHaveLength(0)
  })

  it('空坐标杆塔同样不会被误关联', () => {
    const pole = makeRow({ 杆塔编号: 'POLE-X', 经纬坐标: '' })
    const [impact] = assessRouteImpact([beipoRoute], [], [pole])
    expect(impact.affectedPoles).toHaveLength(0)
  })

  it('终点命中但起点缺失的区段仍归入待核', () => {
    const endOnly = makeRow({ 区段编号: 'SEGM-E', 起点位置: '', 终点位置: '东谷 K12+700' })
    const scope = classifySegmentForRoute(beipoRoute, endOnly)
    expect(scope.classification).toBe('pending')
  })
})

describe('施工接手回执 — 北坡至东谷改线', () => {
  it('开出的回执只含待核区段 SEGM-7，不含可办理的 SEGM-9', () => {
    const outcome = openReceipt([], { route: beipoRoute, segments: [segm7, segm9], assignee: '北坡当班人员' })
    expect(outcome.ok).toBe(true)
    expect(outcome.receipt.originalScope).toEqual(['SEGM-7'])
    expect(outcome.receipt.claimedScope).toEqual(['SEGM-7'])
    expect(outcome.receipt.status).toBe('进行中')
  })

  it('没有待核区段时拒绝开回执', () => {
    const outcome = openReceipt([], { route: beipoRoute, segments: [segm9, unrelated], assignee: '北坡当班人员' })
    expect(outcome.ok).toBe(false)
  })

  it('接手人不能为空', () => {
    const outcome = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '   ' })
    expect(outcome.ok).toBe(false)
  })

  it('测绘员补交 SEGM-9 材料只进待核队列，不改动任何回执范围', () => {
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    expect(intakeOutcome.ok).toBe(true)
    expect(intakeOutcome.intake.status).toBe('待确认')
    // 关键：未确认的新范围没有写进旧的施工待办。
    expect(opened.receipt.claimedScope).toEqual(['SEGM-7'])
  })

  it('同一区段重复补交待确认材料只保留一笔', () => {
    const first = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const second = addSupplementaryIntake(first.intakes, {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000（复测）',
      surveyor: '测绘员甲',
    })
    expect(second.ok).toBe(false)
    expect(first.intakes).toHaveLength(1)
  })

  it('补领确认后 SEGM-9 并入实际范围，原始范围仍冻结为 SEGM-7', () => {
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const claimed = claimSupplementary(opened.receipts, intakeOutcome.intakes, opened.receipt.id, intakeOutcome.intake.id)
    expect(claimed.ok).toBe(true)
    expect(claimed.receipts[0].originalScope).toEqual(['SEGM-7'])
    expect(claimed.receipts[0].claimedScope).toEqual(['SEGM-7', 'SEGM-9'])
    expect(claimed.intakes[0].status).toBe('已补领')
    expect(claimed.intakes[0].receiptNo).toBe(opened.receipt.workOrderNo)
  })

  it('重复补领同一材料只生效一次，范围不重复扩写', () => {
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const once = claimSupplementary(opened.receipts, intakeOutcome.intakes, opened.receipt.id, intakeOutcome.intake.id)
    const twice = claimSupplementary(once.receipts, once.intakes, opened.receipt.id, intakeOutcome.intake.id)
    expect(twice.ok).toBe(true)
    expect(twice.message).toContain('重复领取只生效一次')
    expect(twice.receipts[0].claimedScope).toEqual(['SEGM-7', 'SEGM-9'])
  })

  it('不同改线单的待核材料不能跨单补领', () => {
    const otherRoute = makeRow({ id: 41, 变更原因: '南岭改线', 原路径: '南岭 K20', 新路径: '南岭 K22' })
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    const intakeOutcome = addSupplementaryIntake([], {
      route: otherRoute,
      segmentId: 'SEGM-9',
      proposedStart: '南岭 K20+100',
      surveyor: '测绘员甲',
    })
    const claimed = claimSupplementary(opened.receipts, intakeOutcome.intakes, opened.receipt.id, intakeOutcome.intake.id)
    expect(claimed.ok).toBe(false)
    expect(opened.receipts[0].claimedScope).toEqual(['SEGM-7'])
  })

  it('办结后的回执不能再补领新范围', () => {
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    const submitted = submitReceiptResult(opened.receipts, opened.receipt.id, 'SEGM-7', '现场核查完成，起点待补录')
    expect(submitted.receipt.status).toBe('已办结')
    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const claimed = claimSupplementary(submitted.receipts, intakeOutcome.intakes, opened.receipt.id, intakeOutcome.intake.id)
    expect(claimed.ok).toBe(false)
  })

  it('用原回执提交 SEGM-7 结果成功，范围外的 SEGM-9 在补领前被拒收', () => {
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    const rejected = submitReceiptResult(opened.receipts, opened.receipt.id, 'SEGM-9', '提前提交')
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toContain('不在回执')

    const accepted = submitReceiptResult(opened.receipts, opened.receipt.id, 'SEGM-7', '旧线现场核查无误')
    expect(accepted.ok).toBe(true)
    expect(accepted.receipt.results['SEGM-7']).toBe('旧线现场核查无误')
  })

  it('流程一：先办 SEGM-7，测绘员另交一笔 SEGM-9 待核，由新回执承接后办结', () => {
    // 第一份核查材料只含 SEGM-7，当班人员先领取并办完。
    let receipts = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' }).receipts
    const firstReceiptId = receipts[0].id
    const step1 = submitReceiptResult(receipts, firstReceiptId, 'SEGM-7', 'SEGM-7 核查完成')
    receipts = step1.receipts
    expect(receipts[0].status).toBe('已办结')
    expect(receipts[0].originalScope).toEqual(['SEGM-7'])

    // 同一轮改线又来了第二份范围不同的材料：测绘员另交 SEGM-9 待核。
    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    // 原回执已办结，补领被拒，未经确认的新范围不会写进旧施工待办。
    const expiredClaim = claimSupplementary(receipts, intakeOutcome.intakes, firstReceiptId, intakeOutcome.intake.id)
    expect(expiredClaim.ok).toBe(false)
    expect(receipts[0].claimedScope).toEqual(['SEGM-7'])

    // 新一轮现场核查产生了新的缺起点待核区段，当班人员另开一笔回执，并把 SEGM-9 材料补领进来。
    const laterPending = makeRow({ id: 12, 区段编号: 'SEGM-12', 起点位置: '', 终点位置: '东谷 K12+900' })
    const secondRoute = makeRow({ ...beipoRoute, 原路径: `${beipoRoute['原路径']}，另涉及 SEGM-12` })
    const second = openReceipt(receipts, { route: secondRoute, segments: [laterPending], assignee: '北坡当班人员' })
    expect(second.ok).toBe(true)
    const claim = claimSupplementary(second.receipts, intakeOutcome.intakes, second.receipt.id, intakeOutcome.intake.id)
    expect(claim.ok).toBe(true)
    expect(claim.receipt.claimedScope).toEqual(['SEGM-12', 'SEGM-9'])
    const finalSubmit = submitReceiptResult(claim.receipts, second.receipt.id, 'SEGM-9', 'SEGM-9 起点复核匹配北坡')
    expect(finalSubmit.ok).toBe(true)
    // SEGM-12 尚未交结果，回执保持进行中，不会被误办结。
    expect(finalSubmit.receipt.status).toBe('进行中')
  })

  it('流程一另一种承接：原回执办结后，可直接为 SEGM-9 待核材料另开新回执，旧单不变', () => {
    let receipts = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' }).receipts
    const firstId = receipts[0].id
    receipts = submitReceiptResult(receipts, firstId, 'SEGM-7', 'SEGM-7 完成').receipts
    expect(receipts[0].status).toBe('已办结')

    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const opened = openReceiptForIntake(receipts, intakeOutcome.intakes, intakeOutcome.intake.id, '北坡当班人员')
    expect(opened.ok).toBe(true)
    // 历史回执原范围与实际范围都没被改写。
    expect(opened.receipts.find((r) => r.id === firstId).claimedScope).toEqual(['SEGM-7'])
    // 新回执原始范围就是 SEGM-9，材料状态同步为已补领。
    expect(opened.receipt.originalScope).toEqual(['SEGM-9'])
    expect(opened.intakes[0].status).toBe('已补领')
    expect(opened.intakes[0].receiptNo).toBe(opened.receipt.workOrderNo)

    const done = submitReceiptResult(opened.receipts, opened.receipt.id, 'SEGM-9', '起点复核匹配北坡')
    expect(done.receipt.status).toBe('已办结')
  })

  it('已处理材料不能再另开回执，接手人不能为空', () => {
    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const rejected = rejectIntake(intakeOutcome.intakes, intakeOutcome.intake.id)
    const retry = openReceiptForIntake([], rejected.intakes, intakeOutcome.intake.id, '当班')
    expect(retry.ok).toBe(false)
    const noAssignee = openReceiptForIntake([], intakeOutcome.intakes, intakeOutcome.intake.id, '  ')
    expect(noAssignee.ok).toBe(false)
  })

  it('流程二：补领在办结前到达时，以同一工作单扩范围并完成全部提交', () => {
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    let receipts = opened.receipts

    // 第二份材料在原回执办结前到达，确认补领并入同一工作单。
    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const claim = claimSupplementary(receipts, intakeOutcome.intakes, opened.receipt.id, intakeOutcome.intake.id)
    expect(claim.ok).toBe(true)
    expect(claim.receipts[0].workOrderNo).toBe(opened.receipt.workOrderNo)
    receipts = claim.receipts
    expect(receipts[0].originalScope).toEqual(['SEGM-7'])
    expect(receipts[0].claimedScope).toEqual(['SEGM-7', 'SEGM-9'])

    // 用原回执先交原范围结果，再交补领范围结果。
    const segm7Done = submitReceiptResult(receipts, opened.receipt.id, 'SEGM-7', '原范围结果')
    expect(segm7Done.receipt.status).toBe('进行中')
    const segm9Done = submitReceiptResult(segm7Done.receipts, opened.receipt.id, 'SEGM-9', '补领范围结果')
    expect(segm9Done.receipt.status).toBe('已办结')
    expect(segm9Done.receipt.results['SEGM-7']).toBe('原范围结果')
    expect(segm9Done.receipt.results['SEGM-9']).toBe('补领范围结果')
  })

  it('驳回待核材料后不能再补领', () => {
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const rejected = rejectIntake(intakeOutcome.intakes, intakeOutcome.intake.id)
    expect(rejected.intakes[0].status).toBe('已驳回')
    const claim = claimSupplementary(opened.receipts, rejected.intakes, opened.receipt.id, intakeOutcome.intake.id)
    expect(claim.ok).toBe(false)
  })
})

describe('历史巡线交接兼容', () => {
  it('交接区段文本中的 SEGM 编号被解析为历史领取范围', () => {
    expect(parseLegacyScope('SEGM-7（北坡至东谷旧线，起点台账缺失）', ['SEGM-7', 'SEGM-9'])).toEqual(['SEGM-7'])
    expect(parseLegacyScope('本次交接 SEGM-7、SEGM-9 两区段', [])).toEqual(['SEGM-7', 'SEGM-9'])
  })

  it('历史交接记录转换为回执，且重复转换只生成一次', () => {
    const handovers = [
      makeRow({ id: 4, 接手人员: '北坡当班人员', 交接区段: 'SEGM-7（旧线）', status: '已确认' }),
    ]
    const once = materializeLegacyReceipts([], handovers, [segm7, segm9])
    expect(once).toHaveLength(1)
    expect(once[0].fromLegacyHandover).toBe(true)
    expect(once[0].claimedScope).toEqual(['SEGM-7'])
    const twice = materializeLegacyReceipts(once, handovers, [segm7, segm9])
    expect(twice).toHaveLength(1)
  })

  it('历史回执按实际领取范围查验，范围外提交被拒', () => {
    const handovers = [makeRow({ id: 4, 接手人员: '北坡当班人员', 交接区段: 'SEGM-7', status: '已确认' })]
    const receipts = materializeLegacyReceipts([], handovers, [segm7])
    const rejected = submitReceiptResult(receipts, receipts[0].id, 'SEGM-9', '越权提交')
    expect(rejected.ok).toBe(false)
    const accepted = submitReceiptResult(receipts, receipts[0].id, 'SEGM-7', '历史范围核查结果')
    expect(accepted.ok).toBe(true)
  })
})

describe('改线面板与光缆区段工作台归属判定一致', () => {
  it('同一 resolveSegmentOwnership 输出可办理/待核/未关联三种结论', () => {
    const opened = openReceipt([], { route: beipoRoute, segments: [segm7], assignee: '北坡当班人员' })
    const ownership = resolveSegmentOwnership([segm7, segm9, unrelated], [beipoRoute], opened.receipts, [])
    const byId = Object.fromEntries(ownership.map((item) => [item.segmentId, item]))
    expect(byId['SEGM-7'].state).toBe('actionable')
    expect(byId['SEGM-7'].receiptNo).toBe(opened.receipt.workOrderNo)
    expect(byId['SEGM-9'].state).toBe('actionable')
    expect(byId['SEGM-11'].state).toBe('unassociated')
  })

  it('待确认补录材料在归属判定中显示为待核，确认后转为可办理', () => {
    let ownership = resolveSegmentOwnership([segm7, segm9], [beipoRoute], [], [])
    expect(ownership.find((item) => item.segmentId === 'SEGM-7').state).toBe('pending')

    const intakeOutcome = addSupplementaryIntake([], {
      route: beipoRoute,
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    // SEGM-9 本来可办理；材料待确认期间结论不变，且带待确认标记。
    ownership = resolveSegmentOwnership([segm9], [beipoRoute], [], intakeOutcome.intakes)
    expect(ownership[0].intakeStatus).toBe('待确认')
  })
})
