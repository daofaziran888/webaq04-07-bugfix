/**
 * 改线施工接手 — 领域规则
 *
 * 两类写入严格分离：
 * - 测绘员补交的核查材料只进「待核队列」(SurveyIntake)，确认补领前绝不写进施工待办；
 * - 施工回执 (ConstructionReceipt) 的领取范围只在「补领确认」时变化，
 *   且原始领取范围 originalScope 一经开出不可变。
 *
 * 所有变更以纯函数形式作用于传入数组并返回新数组，持久化包装层每次重新读取
 * 当前存储，保证接手与补录并发时基于最新状态判定、重复领取只生效一次。
 */

import type { ActionResult, ConstructionReceipt, EntryRow, SegmentOwnership, SurveyIntake } from '@/data/types'
import { classifySegmentForRoute } from './cross-module'

export type TakeoverResult = ActionResult & {
  receipt?: ConstructionReceipt
  intake?: SurveyIntake
}

function now(): string {
  return new Date().toISOString()
}

function nextId(rows: { id: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1
}

function nextWorkOrderNo(receipts: ConstructionReceipt[]): string {
  const max = receipts.reduce((max, row) => {
    const match = /SG-RCPT-(\d+)/.exec(row.workOrderNo)
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return `SG-RCPT-${String(max + 1).padStart(4, '0')}`
}

// ============================================================
// 1. 开出施工接手回执：范围只取该改线单当前的「待核」区段
// ============================================================

export interface OpenReceiptInput {
  route: EntryRow
  segments: EntryRow[]
  assignee: string
}

/**
 * 依据改线单的影响评估开出回执：可办理区段保留原施工关联，
 * 只有缺起点等待核区段进入领取范围。
 */
export function openReceipt(
  receipts: ConstructionReceipt[],
  input: OpenReceiptInput,
): TakeoverResult & { receipts: ConstructionReceipt[] } {
  const assignee = input.assignee.trim()
  if (!assignee) {
    return { ok: false, message: '接手人员不能为空', receipts }
  }
  const scope = input.segments
    .map((seg) => classifySegmentForRoute(input.route, seg))
    .filter((item): item is NonNullable<typeof item> => item !== null && item.classification === 'pending')
    .map((item) => item.segmentId)

  if (scope.length === 0) {
    return { ok: false, message: '该改线单没有待核区段，无需开出核查回执', receipts }
  }

  const timestamp = now()
  const receipt: ConstructionReceipt = {
    id: nextId(receipts),
    workOrderNo: nextWorkOrderNo(receipts),
    routeId: Number(input.route.id),
    routeName: String(input.route['变更原因'] ?? input.route['登记编号'] ?? `改线单${input.route.id}`),
    assignee,
    // 原始领取范围冻结，后续补领只追加 claimedScope。
    originalScope: [...scope],
    claimedScope: [...scope],
    results: {},
    status: '进行中',
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  return {
    ok: true,
    message: `回执${receipt.workOrderNo}已开出，领取核查范围：${scope.join('、')}`,
    receipt,
    receipts: [...receipts, receipt],
  }
}

// ============================================================
// 2. 测绘员补交核查材料：只进待核队列，不动任何施工待办
// ============================================================

export interface IntakeInput {
  route: EntryRow
  segmentId: string
  proposedStart: string
  surveyor: string
  note?: string
}

export function addSupplementaryIntake(
  intakes: SurveyIntake[],
  input: IntakeInput,
): TakeoverResult & { intakes: SurveyIntake[] } {
  const segmentId = input.segmentId.trim()
  const surveyor = input.surveyor.trim()
  const proposedStart = input.proposedStart.trim()
  if (!segmentId || !surveyor || !proposedStart) {
    return { ok: false, message: '区段编号、测绘员与补齐起点均不能为空', intakes }
  }

  // 同一改线单同一区段已存在待确认材料时不重复建单。
  const duplicate = intakes.find(
    (item) =>
      item.routeId === Number(input.route.id) &&
      item.segmentId === segmentId &&
      item.status === '待确认',
  )
  if (duplicate) {
    return { ok: false, message: `区段${segmentId}已有待确认的核查材料，请先处理再补交`, intakes }
  }

  const intake: SurveyIntake = {
    id: nextId(intakes),
    routeId: Number(input.route.id),
    routeName: String(input.route['变更原因'] ?? input.route['登记编号'] ?? `改线单${input.route.id}`),
    segmentId,
    proposedStart,
    surveyor,
    note: input.note?.trim() ?? '',
    createdAt: now(),
    status: '待确认',
  }
  return {
    ok: true,
    message: `区段${segmentId}的核查材料已进入待核队列，确认补领前不会写入施工待办`,
    intake,
    intakes: [...intakes, intake],
  }
}

/**
 * 流程一专用：原回执已办结、又没有新的待核区段时，
 * 为待确认材料另开一笔回执承接（新工作单，不改动任何历史回执）。
 */
export function openReceiptForIntake(
  receipts: ConstructionReceipt[],
  intakes: SurveyIntake[],
  intakeId: number,
  assignee: string,
): TakeoverResult & { receipts: ConstructionReceipt[]; intakes: SurveyIntake[] } {
  const who = assignee.trim()
  if (!who) return { ok: false, message: '接手人员不能为空', receipts, intakes }
  const intakeIndex = intakes.findIndex((row) => row.id === intakeId)
  if (intakeIndex < 0) return { ok: false, message: '没有找到对应的待核材料', receipts, intakes }
  const intake = intakes[intakeIndex]
  if (intake.status !== '待确认') {
    return { ok: false, message: `材料当前为${intake.status}状态，不能另开回执`, receipts, intakes }
  }

  const timestamp = now()
  const receipt: ConstructionReceipt = {
    id: nextId(receipts),
    workOrderNo: nextWorkOrderNo(receipts),
    routeId: intake.routeId,
    routeName: intake.routeName,
    assignee: who,
    // 新回执的原始范围就是这笔材料的区段，历史回执保持不变。
    originalScope: [intake.segmentId],
    claimedScope: [intake.segmentId],
    results: {},
    status: '进行中',
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  const nextIntake: SurveyIntake = { ...intake, status: '已补领', receiptNo: receipt.workOrderNo }
  const nextIntakes = [...intakes]
  nextIntakes[intakeIndex] = nextIntake
  return {
    ok: true,
    receipt,
    intake: nextIntake,
    receipts: [...receipts, receipt],
    intakes: nextIntakes,
    message: `已另开回执${receipt.workOrderNo}承接区段${intake.segmentId}，原施工待办未改动`,
  }
}

// ============================================================
// 3. 补领确认：唯一允许把新范围并入回执的入口（幂等）
// ============================================================

export function claimSupplementary(
  receipts: ConstructionReceipt[],
  intakes: SurveyIntake[],
  receiptId: number,
  intakeId: number,
): TakeoverResult & { receipts: ConstructionReceipt[]; intakes: SurveyIntake[] } {
  const receiptIndex = receipts.findIndex((row) => row.id === receiptId)
  const intakeIndex = intakes.findIndex((row) => row.id === intakeId)
  if (receiptIndex < 0) {
    return { ok: false, message: '没有找到对应的施工回执', receipts, intakes }
  }
  if (intakeIndex < 0) {
    return { ok: false, message: '没有找到对应的待核材料', receipts, intakes }
  }
  const receipt = receipts[receiptIndex]
  const intake = intakes[intakeIndex]

  if (receipt.status !== '进行中') {
    return { ok: false, message: `回执${receipt.workOrderNo}已${receipt.status}，不能再补领范围`, receipts, intakes }
  }
  if (intake.routeId !== receipt.routeId) {
    return { ok: false, message: '待核材料与回执不属于同一轮换线施工，不能补领', receipts, intakes }
  }

  // 幂等：已经补领到本回执的重复领取直接生效返回，不再重复写入。
  if (intake.status === '已补领') {
    if (intake.receiptNo === receipt.workOrderNo) {
      return { ok: true, message: `区段${intake.segmentId}已在回执${receipt.workOrderNo}范围内，重复领取只生效一次`, receipts, intakes }
    }
    return { ok: false, message: `区段${intake.segmentId}已补领到回执${intake.receiptNo}`, receipts, intakes }
  }
  if (intake.status !== '待确认') {
    return { ok: false, message: `该核查材料状态为${intake.status}，不能补领`, receipts, intakes }
  }

  const alreadyClaimed = receipt.claimedScope.includes(intake.segmentId)
  const nextReceipt: ConstructionReceipt = {
    ...receipt,
    // originalScope 保持不变；只追加 claimedScope。
    claimedScope: alreadyClaimed ? [...receipt.claimedScope] : [...receipt.claimedScope, intake.segmentId],
    updatedAt: now(),
  }
  const nextIntake: SurveyIntake = { ...intake, status: '已补领', receiptNo: receipt.workOrderNo }

  const nextReceipts = [...receipts]
  nextReceipts[receiptIndex] = nextReceipt
  const nextIntakes = [...intakes]
  nextIntakes[intakeIndex] = nextIntake

  return {
    ok: true,
    receipt: nextReceipt,
    intake: nextIntake,
    message: alreadyClaimed
      ? `区段${intake.segmentId}本就在领取范围内，已登记补领确认（不重复扩范围）`
      : `回执${receipt.workOrderNo}已补领区段${intake.segmentId}，实际领取范围：${nextReceipt.claimedScope.join('、')}`,
    receipts: nextReceipts,
    intakes: nextIntakes,
  }
}

// ============================================================
// 4. 驳回待核材料
// ============================================================

export function rejectIntake(
  intakes: SurveyIntake[],
  intakeId: number,
): TakeoverResult & { intakes: SurveyIntake[] } {
  const index = intakes.findIndex((row) => row.id === intakeId)
  if (index < 0) return { ok: false, message: '没有找到对应的待核材料', intakes }
  const intake = intakes[index]
  if (intake.status !== '待确认') {
    return { ok: false, message: `材料当前为${intake.status}状态，不能驳回`, intakes }
  }
  const next = [...intakes]
  next[index] = { ...intake, status: '已驳回' }
  return { ok: true, intake: next[index], message: `区段${intake.segmentId}的核查材料已驳回`, intakes: next }
}

// ============================================================
// 5. 凭原回执提交核查结果：按「实际领取范围」查验
// ============================================================

export function submitReceiptResult(
  receipts: ConstructionReceipt[],
  receiptId: number,
  segmentId: string,
  result: string,
): TakeoverResult & { receipts: ConstructionReceipt[] } {
  const index = receipts.findIndex((row) => row.id === receiptId)
  if (index < 0) return { ok: false, message: '没有找到对应的施工回执', receipts }
  const receipt = receipts[index]
  const seg = segmentId.trim()
  const detail = result.trim()

  if (receipt.status !== '进行中') {
    return { ok: false, message: `回执${receipt.workOrderNo}已${receipt.status}，不能再提交结果`, receipts }
  }
  // 历史回执同样按实际领取范围（含补领）查验，范围外一律拒收。
  if (!receipt.claimedScope.includes(seg)) {
    return {
      ok: false,
      message: `区段${seg}不在回执${receipt.workOrderNo}的领取范围（${receipt.claimedScope.join('、')}）内，不能提交`,
      receipts,
    }
  }
  if (!detail) {
    return { ok: false, message: '核查结果不能为空', receipts }
  }

  const results = { ...receipt.results, [seg]: detail }
  const allDone = receipt.claimedScope.every((id) => results[id]?.trim())
  const next: ConstructionReceipt = {
    ...receipt,
    results,
    status: allDone ? '已办结' : '进行中',
    updatedAt: now(),
  }
  const nextReceipts = [...receipts]
  nextReceipts[index] = next
  return {
    ok: true,
    receipt: next,
    receipts: nextReceipts,
    message: allDone
      ? `回执${receipt.workOrderNo}全部领取区段已提交，回执办结`
      : `区段${seg}核查结果已登记到回执${receipt.workOrderNo}`,
  }
}

// ============================================================
// 6. 兼容既有巡线交接：历史接手记录转换为回执
// ============================================================

const SEGMENT_TOKEN = /SEGM-[A-Za-z0-9]+/g

/** 从交接区段文本中解析区段编号，兼容逗号、顿号、自由文本。 */
export function parseLegacyScope(text: string, knownSegmentIds: string[]): string[] {
  const matched: string[] = text.match(SEGMENT_TOKEN) ?? []
  const extras = knownSegmentIds.filter((id) => !matched.includes(id) && text.includes(id))
  return [...new Set([...matched, ...extras])]
}

/**
 * 把巡线交接(handover)记录转换为施工回执。
 * 历史回执的领取范围就是当时实际交接的区段，结果查验同样以此为准。
 */
export function materializeLegacyReceipts(
  existing: ConstructionReceipt[],
  handoverRows: EntryRow[],
  segments: EntryRow[],
): ConstructionReceipt[] {
  const knownIds = segments.map((seg) => String(seg['区段编号'] ?? '').trim()).filter(Boolean)
  const receipts = [...existing]
  for (const handover of handoverRows) {
    const legacyId = Number(handover.id)
    if (receipts.some((row) => row.legacyHandoverId === legacyId)) continue
    const scope = parseLegacyScope(String(handover['交接区段'] ?? ''), knownIds)
    if (scope.length === 0) continue
    const timestamp = now()
    receipts.push({
      id: nextId(receipts),
      workOrderNo: nextWorkOrderNo(receipts),
      routeId: 0,
      routeName: '历史巡线交接',
      assignee: String(handover['接手人员'] ?? ''),
      originalScope: scope,
      claimedScope: [...scope],
      results: {},
      status: handover.status === '已撤回' ? '已关闭' : '进行中',
      createdAt: timestamp,
      updatedAt: timestamp,
      fromLegacyHandover: true,
      legacyHandoverId: legacyId,
    })
  }
  return receipts
}

// ============================================================
// 7. 统一归属判定：改线面板与光缆区段工作台共用同一结论
// ============================================================

/**
 * 计算每个区段在改线施工中的归属。回执与待核队列优先于影响评估，
 * 保证两个界面看到的可办理/待核结论完全一致。
 */
export function resolveSegmentOwnership(
  segments: EntryRow[],
  routeRows: EntryRow[],
  receipts: ConstructionReceipt[],
  intakes: SurveyIntake[],
): SegmentOwnership[] {
  return segments.map((seg) => {
    const segmentId = String(seg['区段编号'] ?? '').trim()
    const activeReceipt = receipts.find(
      (row) => row.status === '进行中' && row.claimedScope.includes(segmentId),
    )
    const anyReceipt = receipts.find((row) => row.claimedScope.includes(segmentId))
    const pendingIntake = intakes.find((row) => row.segmentId === segmentId && row.status === '待确认')
    const latestIntake = intakes.filter((row) => row.segmentId === segmentId).slice(-1)[0]

    if (activeReceipt || anyReceipt) {
      const receipt = activeReceipt ?? anyReceipt!
      return {
        segmentId,
        routeId: receipt.routeId || undefined,
        routeName: receipt.routeName,
        state: 'actionable',
        evidence: `已由${receipt.assignee}凭回执${receipt.workOrderNo}领取（实际范围：${receipt.claimedScope.join('、')}）`,
        receiptNo: receipt.workOrderNo,
        assignee: receipt.assignee,
        intakeStatus: latestIntake?.status,
      }
    }

    if (pendingIntake) {
      return {
        segmentId,
        routeId: pendingIntake.routeId,
        routeName: pendingIntake.routeName,
        state: 'pending',
        evidence: `测绘员${pendingIntake.surveyor}补交起点「${pendingIntake.proposedStart}」，等待确认补领`,
        intakeStatus: '待确认',
      }
    }

    for (const route of routeRows) {
      const scope = classifySegmentForRoute(route, seg)
      if (scope) {
        return {
          segmentId,
          routeId: Number(route.id),
          routeName: String(route['变更原因'] ?? route['登记编号'] ?? ''),
          state: scope.classification === 'actionable' ? 'actionable' : 'pending',
          evidence: scope.evidence,
          intakeStatus: latestIntake?.status,
        }
      }
    }

    return {
      segmentId,
      state: 'unassociated',
      evidence: '未关联任何改线施工',
      intakeStatus: latestIntake?.status,
    }
  })
}
