/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}

/** 施工接手回执：现场人员凭回执领取核查范围并回填结果。 */
export type ConstructionReceipt = {
  id: number
  /** 工作单号，与回执一一对应，补领仍使用同一单号 */
  workOrderNo: string
  routeId: number
  routeName: string
  /** 当班/现场接手人员 */
  assignee: string
  /** 开回执时确定的原始领取范围（只含当时待核区段），后续不可变 */
  originalScope: string[]
  /** 实际领取范围：原始范围 + 经确认的补领范围 */
  claimedScope: string[]
  /** 各领取区段的现场核查结果，键为区段编号 */
  results: Record<string, string>
  /** 进行中 / 已办结 / 已关闭 */
  status: '进行中' | '已办结' | '已关闭'
  createdAt: string
  updatedAt: string
  /** true 表示由历史巡线交接记录兼容转换而来 */
  fromLegacyHandover?: boolean
  legacyHandoverId?: number
}

/** 测绘员补交的核查材料：先进入待核队列，确认补领前不写进任何施工待办。 */
export type SurveyIntake = {
  id: number
  routeId: number
  routeName: string
  segmentId: string
  /** 测绘员补齐的起点位置（证明材料） */
  proposedStart: string
  surveyor: string
  note: string
  createdAt: string
  /** 待确认 / 已补领 / 已驳回 */
  status: '待确认' | '已补领' | '已驳回'
  /** 补领后关联的回执号 */
  receiptNo?: string
}

/** 区段在改线施工中的统一归属判定，改线面板与光缆区段工作台共用。 */
export type SegmentOwnership = {
  segmentId: string
  routeId?: number
  routeName?: string
  state: 'actionable' | 'pending' | 'unassociated'
  evidence: string
  receiptNo?: string
  assignee?: string
  intakeStatus?: SurveyIntake['status']
}
