// @ts-nocheck
// @vitest-environment jsdom
/**
 * 生产版数据端到端校验：
 * - 51 份路径变更；北坡改线受影响（可办理）数量为 1，待核为 1
 * - 从评估 → 开回执（只含 SEGM-7）→ 测绘员补 SEGM-9 → 补领 → 提交的完整链路
 * - 改线面板与区段工作台共用同一归属判定
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { SEED_ROWS } from '@/data/seed'
import { assessRouteImpact } from '@/domain/cross-module'
import {
  claimIntake,
  getOwnership,
  getReceipts,
  openReceiptForPendingIntake,
  openTakeoverReceipt,
  submitSurveyIntake,
  submitTakeoverResult,
} from '@/api/takeover-service'
import { listRows, saveRows } from '@/data/local-store'
import { resetTakeoverData } from '@/api/takeover-service'

describe('生产版北坡改线端到端', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetTakeoverData()
    for (const [key, rows] of Object.entries(SEED_ROWS)) {
      saveRows(key, JSON.parse(JSON.stringify(rows)))
    }
  })

  it('路径变更共 51 份，北坡改线可办理 1、待核 1，空起点不再错算', () => {
    const impacts = assessRouteImpact(listRows('route'), listRows('segment'), listRows('pole'))
    expect(impacts).toHaveLength(51)
    const beipo = impacts.find((item) => String(item.routeRow['登记编号']).includes('BEIPO'))
    expect(beipo).toBeTruthy()
    expect(beipo.affectedSegments).toEqual(['SEGM-9'])
    expect(beipo.pendingSegments).toEqual(['SEGM-7'])
    expect(beipo.scopeItems).toHaveLength(2)
  })

  it('完整接手流程：SEGM-7 回执 → SEGM-9 补录补领 → 全部办结', () => {
    const beipoRoute = listRows('route').find((row) => String(row['登记编号']).includes('BEIPO'))

    // 当班人员开出只含 SEGM-7 的核查回执。
    const opened = openTakeoverReceipt(Number(beipoRoute.id), '北坡当班人员')
    expect(opened.ok).toBe(true)
    expect(opened.receipt.originalScope).toEqual(['SEGM-7'])

    // 用原回执提交 SEGM-7 结果。
    const segm7 = submitTakeoverResult(opened.receipt.id, 'SEGM-7', '现场核查：旧线走向确认')
    expect(segm7.ok).toBe(true)

    // 测绘员为 SEGM-9 补齐能匹配北坡的起点材料。
    const intake = submitSurveyIntake({
      routeId: Number(beipoRoute.id),
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    expect(intake.ok).toBe(true)
    // 未确认前回执范围不变。
    expect(getReceipts().find((r) => r.id === opened.receipt.id).claimedScope).toEqual(['SEGM-7'])

    // 若第一单已办结则另开新单承接，否则同单补领；两种路径都不得改写旧单范围。
    const first = getReceipts().find((r) => r.id === opened.receipt.id)
    let targetReceiptId = first.id
    if (first.status !== '进行中') {
      const second = openReceiptForPendingIntake(intake.intake.id, '北坡当班人员')
      expect(second.ok).toBe(true)
      // 旧单范围仍冻结在 SEGM-7。
      expect(getReceipts().find((r) => r.id === first.id).claimedScope).toEqual(['SEGM-7'])
      targetReceiptId = second.receipt.id
    } else {
      const claim = claimIntake(targetReceiptId, intake.intake.id)
      expect(claim.ok).toBe(true)
    }
    const segm9 = submitTakeoverResult(targetReceiptId, 'SEGM-9', '起点复核与北坡一致')
    expect(segm9.ok).toBe(true)
  })

  it('区段工作台归属判定与评估结论一致，且能重开历史交接回执', () => {
    const ownership = getOwnership()
    const byId = Object.fromEntries(ownership.map((item) => [item.segmentId, item]))
    // 历史 handover 已兼容为回执，SEGM-7 有接手人可重开。
    expect(byId['SEGM-7'].assignee).toBe('北坡当班人员')
    expect(byId['SEGM-7'].receiptNo).toBeTruthy()
    // SEGM-9 凭位置证明可办理。
    expect(byId['SEGM-9'].state).toBe('actionable')
    expect(byId['SEGM-9'].evidence).toContain('北坡垭口')
  })

  it('重复领取只生效一次', () => {
    const beipoRoute = listRows('route').find((row) => String(row['登记编号']).includes('BEIPO'))
    // 清掉历史回执影响，直接走纯队列验证幂等。
    resetTakeoverData()
    const opened = openTakeoverReceipt(Number(beipoRoute.id), '北坡当班人员')
    const intake = submitSurveyIntake({
      routeId: Number(beipoRoute.id),
      segmentId: 'SEGM-9',
      proposedStart: '北坡垭口 K12+000',
      surveyor: '测绘员甲',
    })
    const once = claimIntake(opened.receipt.id, intake.intake.id)
    const twice = claimIntake(opened.receipt.id, intake.intake.id)
    expect(once.ok).toBe(true)
    expect(twice.ok).toBe(true)
    expect(twice.message).toContain('重复领取只生效一次')
    const stored = getReceipts().find((r) => r.id === opened.receipt.id)
    expect(stored.claimedScope.filter((id) => id === 'SEGM-9')).toHaveLength(1)
  })
})
