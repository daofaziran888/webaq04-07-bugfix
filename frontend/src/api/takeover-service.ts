/**
 * 改线施工接手 — 本地数据服务
 *
 * 每个写操作都先重新读取当前存储，再把纯领域函数的结果整体落盘，
 * 接手与补录并发时不会用过期状态覆盖新范围。
 */

import type {
  ConstructionReceipt,
  SegmentOwnership,
  SurveyIntake,
} from '@/data/types'
import { listIntakes, listReceipts, resetTakeover, saveIntakes, saveReceipts } from '@/data/takeover-store'
import { listRows } from '@/data/local-store'
import {
  addSupplementaryIntake,
  claimSupplementary,
  materializeLegacyReceipts,
  openReceipt,
  openReceiptForIntake,
  rejectIntake,
  resolveSegmentOwnership,
  submitReceiptResult,
  type IntakeInput,
  type OpenReceiptInput,
} from '@/domain/takeover'

function ensureLegacy(): ConstructionReceipt[] {
  // 兼容既有巡线交接记录：每次读取时把新增的历史交接补成回执。
  const current = listReceipts()
  const merged = materializeLegacyReceipts(current, listRows('handover'), listRows('segment'))
  if (merged.length !== current.length) saveReceipts(merged)
  return merged
}

export function getReceipts(): ConstructionReceipt[] {
  return ensureLegacy()
}

export function getIntakes(): SurveyIntake[] {
  return listIntakes()
}

export function getOwnership(): SegmentOwnership[] {
  return resolveSegmentOwnership(listRows('segment'), listRows('route'), getReceipts(), listIntakes())
}

export function openTakeoverReceipt(routeId: number, assignee: string) {
  const route = listRows('route').find((row) => Number(row.id) === Number(routeId))
  if (!route) return { ok: false, message: `没有找到编号为 ${routeId} 的路径变更` }
  const result = openReceipt(getReceipts(), { route, segments: listRows('segment'), assignee } as OpenReceiptInput)
  if (result.ok) saveReceipts(result.receipts)
  return { ok: result.ok, message: result.message, receipt: result.receipt }
}

export function submitSurveyIntake(input: Omit<IntakeInput, 'route'> & { routeId: number }) {
  const route = listRows('route').find((row) => Number(row.id) === Number(input.routeId))
  if (!route) return { ok: false, message: `没有找到编号为 ${input.routeId} 的路径变更` }
  const result = addSupplementaryIntake(listIntakes(), {
    route,
    segmentId: input.segmentId,
    proposedStart: input.proposedStart,
    surveyor: input.surveyor,
    note: input.note,
  })
  if (result.ok) saveIntakes(result.intakes)
  return { ok: result.ok, message: result.message, intake: result.intake }
}

export function claimIntake(receiptId: number, intakeId: number) {
  const result = claimSupplementary(getReceipts(), listIntakes(), receiptId, intakeId)
  if (result.ok) {
    saveReceipts(result.receipts)
    saveIntakes(result.intakes)
  }
  return { ok: result.ok, message: result.message, receipt: result.receipt, intake: result.intake }
}

export function dismissIntake(intakeId: number) {
  const result = rejectIntake(listIntakes(), intakeId)
  if (result.ok) saveIntakes(result.intakes)
  return { ok: result.ok, message: result.message, intake: result.intake }
}

/** 流程一：原回执已办结时，为待核材料另开一笔承接回执（新工作单）。 */
export function openReceiptForPendingIntake(intakeId: number, assignee: string) {
  const result = openReceiptForIntake(getReceipts(), listIntakes(), intakeId, assignee)
  if (result.ok) {
    saveReceipts(result.receipts)
    saveIntakes(result.intakes)
  }
  return { ok: result.ok, message: result.message, receipt: result.receipt, intake: result.intake }
}

export function submitTakeoverResult(receiptId: number, segmentId: string, result: string) {
  const outcome = submitReceiptResult(getReceipts(), receiptId, segmentId, result)
  if (outcome.ok) saveReceipts(outcome.receipts)
  return { ok: outcome.ok, message: outcome.message, receipt: outcome.receipt }
}

/** 区段工作台重开回执：按回执号定位，历史回执同样可重开查验。 */
export function reopenReceipt(receiptNo: string): ConstructionReceipt | undefined {
  return getReceipts().find((row) => row.workOrderNo === receiptNo)
}

export function ownershipForSegment(segmentId: string): SegmentOwnership | undefined {
  return getOwnership().find((row) => row.segmentId === segmentId)
}

export function receiptsForRoute(routeId: number): ConstructionReceipt[] {
  return getReceipts().filter((row) => row.routeId === Number(routeId))
}

export function intakesForRoute(routeId: number): SurveyIntake[] {
  return listIntakes().filter((row) => row.routeId === Number(routeId))
}

export function resetTakeoverData() {
  resetTakeover()
}
