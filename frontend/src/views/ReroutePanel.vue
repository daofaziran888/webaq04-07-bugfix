<template>
  <section class="page" data-module="reroute">
    <header class="page-head">
      <div>
        <h2>改线施工面板</h2>
        <p class="page-desc">
          路径变更影响评估按位置证明划分「可办理 / 待核」；施工接手回执记录实际领取范围，
          测绘员补交材料先入待核队列，确认补领后才并入回执。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-testid="reroute-back" v-if="selectedRoute" @click="backToList">
          返回改线列表
        </button>
        <button class="btn primary" type="button" data-testid="reroute-refresh" @click="reload">刷新数据</button>
      </div>
    </header>

    <!-- 列表视图 -->
    <template v-if="!selectedRoute">
      <div class="stat-row" data-testid="reroute-list-stats">
        <article class="stat-card">
          <span class="stat-label">变更总数</span>
          <strong class="stat-value" data-testid="stat-route-total">{{ impacts.length }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">可办理区段（有位置证明）</span>
          <strong class="stat-value" data-testid="stat-actionable-total">{{ totalActionable }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">待核区段（缺起点等）</span>
          <strong class="stat-value" data-testid="stat-pending-total">{{ totalPending }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">待确认核查材料</span>
          <strong class="stat-value" data-testid="stat-intake-total">{{ pendingIntakes.length }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">进行中回执</span>
          <strong class="stat-value" data-testid="stat-receipt-total">{{ activeReceipts.length }}</strong>
        </article>
      </div>

      <div class="table-scroll">
        <table class="data-table" data-testid="reroute-table">
          <thead>
            <tr>
              <th>登记编号</th><th>变更原因</th><th>影响程度</th>
              <th>可办理区段数</th><th>待核区段数</th><th>关联回执</th><th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in impacts" :key="item.routeRow.id" :data-testid="`route-row-${item.routeRow.id}`">
              <td>{{ item.routeRow['登记编号'] ?? '—' }}</td>
              <td>{{ item.routeRow['变更原因'] ?? '—' }}</td>
              <td>{{ levelText(item.impactLevel) }}</td>
              <td data-testid="cell-actionable-count">{{ item.affectedSegments.length }}</td>
              <td data-testid="cell-pending-count">{{ item.pendingSegments.length }}</td>
              <td>{{ receiptsForRoute(Number(item.routeRow.id)).map((r) => r.workOrderNo).join('、') || '—' }}</td>
              <td class="row-actions">
                <button class="link" type="button" :data-testid="`open-route-${item.routeRow.id}`" @click="openRoute(Number(item.routeRow.id))">
                  打开{{ item.routeRow['变更原因'] }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- 详情视图：可办理/待核数量与位置证明置于页首 -->
    <template v-else>
      <div class="stat-row" data-testid="reroute-detail-stats">
        <article class="stat-card">
          <span class="stat-label">可办理数量</span>
          <strong class="stat-value" data-testid="detail-actionable-count">{{ selectedImpact?.affectedSegments.length ?? 0 }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">待核数量</span>
          <strong class="stat-value" data-testid="detail-pending-count">{{ selectedImpact?.pendingSegments.length ?? 0 }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">待确认材料</span>
          <strong class="stat-value" data-testid="detail-intake-count">{{ routeIntakes.filter((i) => i.status === '待确认').length }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">本单回执</span>
          <strong class="stat-value" data-testid="detail-receipt-count">{{ routeReceipts.length }}</strong>
        </article>
      </div>

      <section class="reroute-block" data-testid="scope-evidence-block">
        <h3>现场范围与位置证明</h3>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th>区段编号</th><th>归属判定</th><th>起点位置</th><th>终点位置</th><th>位置证明 / 接手状态</th></tr>
            </thead>
            <tbody>
              <tr
                v-for="scope in selectedImpact?.scopeItems ?? []"
                :key="scope.segmentId"
                :data-testid="`scope-row-${scope.segmentId}`"
                :data-classification="scope.classification"
              >
                <td>{{ scope.segmentId }}</td>
                <td :data-testid="`scope-state-${scope.segmentId}`">
                  <span :class="['badge', liveState(scope.segmentId) === 'actionable' ? 'actionable' : 'pending']">
                    {{ liveState(scope.segmentId) === 'actionable' ? '可办理' : '待核' }}
                  </span>
                </td>
                <td>{{ scope.startPosition || '（空起点）' }}</td>
                <td>{{ scope.endPosition || '—' }}</td>
                <td :data-testid="`scope-evidence-${scope.segmentId}`">
                  {{ scope.evidence }}
                  <span v-if="ownershipMap[scope.segmentId]?.receiptNo" class="receipt-tag">
                    ｜回执 {{ ownershipMap[scope.segmentId].receiptNo }}（{{ ownershipMap[scope.segmentId].assignee }}）
                  </span>
                </td>
              </tr>
              <tr v-if="!(selectedImpact?.scopeItems.length)"><td colspan="5" class="empty-state">该改线单未关联任何区段</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="reroute-block" data-testid="open-receipt-block">
        <h3>施工接手回执</h3>
        <form class="inline-form" @submit.prevent="handleOpenReceipt">
          <label class="create-field">
            <span>当班接手人员</span>
            <input v-model="receiptAssignee" data-testid="receipt-assignee" placeholder="如：北坡当班人员" />
          </label>
          <button class="btn primary" type="submit" data-testid="open-receipt-submit">开出核查回执（只含待核区段）</button>
        </form>
        <p v-if="receiptMessage" class="form-message" :class="receiptOk ? 'ok-text' : 'error-text'" data-testid="receipt-message">
          {{ receiptMessage }}
        </p>

        <div class="table-scroll">
          <table class="data-table" data-testid="receipt-table">
            <thead>
              <tr><th>回执/工作单号</th><th>接手人员</th><th>原始领取范围</th><th>实际领取范围</th><th>状态</th><th>操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="receipt in routeReceipts" :key="receipt.id" :data-testid="`receipt-row-${receipt.workOrderNo}`">
                <td>{{ receipt.workOrderNo }}<span v-if="receipt.fromLegacyHandover" class="badge legacy">历史交接</span></td>
                <td>{{ receipt.assignee }}</td>
                <td data-testid="receipt-original-scope">{{ receipt.originalScope.join('、') }}</td>
                <td data-testid="receipt-claimed-scope">{{ receipt.claimedScope.join('、') }}</td>
                <td>{{ receipt.status }}</td>
                <td class="row-actions">
                  <button class="link" type="button" :data-testid="`reopen-${receipt.workOrderNo}`" @click="activeReceiptId = receipt.id">
                    重开回执
                  </button>
                </td>
              </tr>
              <tr v-if="!routeReceipts.length"><td colspan="6" class="empty-state">本单暂无回执</td></tr>
            </tbody>
          </table>
        </div>

        <div v-if="activeReceipt" class="receipt-detail" data-testid="receipt-detail">
          <h4>回执 {{ activeReceipt.workOrderNo }} · {{ activeReceipt.assignee }}</h4>
          <p class="page-desc">
            原始范围 {{ activeReceipt.originalScope.join('、') }}（不可变）；实际领取范围
            {{ activeReceipt.claimedScope.join('、') }}
          </p>
          <table class="data-table">
            <thead><tr><th>领取区段</th><th>核查结果</th><th>提交</th></tr></thead>
            <tbody>
              <tr v-for="segId in activeReceipt.claimedScope" :key="segId" :data-testid="`receipt-seg-${segId}`">
                <td>{{ segId }}</td>
                <td>
                  <input v-model="resultDrafts[segId]" :data-testid="`result-input-${segId}`" :placeholder="activeReceipt.results[segId] ? '已提交：' + activeReceipt.results[segId] : '填写现场核查结果'" />
                </td>
                <td>
                  <button class="btn primary" type="button" :data-testid="`result-submit-${segId}`" @click="handleSubmitResult(segId)">
                    用原回执提交
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="reroute-block" data-testid="intake-block">
        <h3>测绘员补交核查材料（先待核，确认后才并入施工待办）</h3>
        <form class="inline-form" @submit.prevent="handleAddIntake">
          <label class="create-field">
            <span>区段编号</span>
            <input v-model="intakeForm.segmentId" data-testid="intake-segment" placeholder="如 SEGM-9" />
          </label>
          <label class="create-field">
            <span>补齐起点（能匹配北坡）</span>
            <input v-model="intakeForm.proposedStart" data-testid="intake-start" placeholder="如 北坡垭口 K12+000" />
          </label>
          <label class="create-field">
            <span>测绘员</span>
            <input v-model="intakeForm.surveyor" data-testid="intake-surveyor" placeholder="测绘员姓名" />
          </label>
          <button class="btn primary" type="submit" data-testid="intake-submit">补交待核材料</button>
        </form>
        <p v-if="intakeMessage" class="form-message" :class="intakeOk ? 'ok-text' : 'error-text'" data-testid="intake-message">
          {{ intakeMessage }}
        </p>

        <div class="table-scroll">
          <table class="data-table" data-testid="intake-table">
            <thead>
              <tr><th>区段</th><th>补齐起点</th><th>测绘员</th><th>状态</th><th>确认人/回执</th><th>操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="intake in routeIntakes" :key="intake.id" :data-testid="`intake-row-${intake.segmentId}`">
                <td>{{ intake.segmentId }}</td>
                <td>{{ intake.proposedStart }}</td>
                <td>{{ intake.surveyor }}</td>
                <td :data-testid="`intake-status-${intake.segmentId}`">{{ intake.status }}</td>
                <td>{{ intake.receiptNo || '—' }}</td>
                <td class="row-actions">
                  <label v-if="intake.status === '待确认'" class="claim-line">
                    并入回执
                    <select v-model="claimTargets[intake.id]" :data-testid="`claim-select-${intake.segmentId}`">
                      <option v-for="receipt in claimableReceipts" :key="receipt.id" :value="receipt.id">
                        {{ receipt.workOrderNo }}（{{ receipt.claimedScope.join('、') }}）
                      </option>
                    </select>
                  </label>
                  <button
                    v-if="intake.status === '待确认'"
                    class="btn primary"
                    type="button"
                    :data-testid="`claim-${intake.segmentId}`"
                    :disabled="!claimableReceipts.length"
                    @click="handleClaim(intake.id)"
                  >
                    确认补领
                  </button>
                  <button
                    v-if="intake.status === '待确认'"
                    class="btn"
                    type="button"
                    :data-testid="`new-receipt-${intake.segmentId}`"
                    @click="handleNewReceipt(intake.id)"
                  >
                    另开回执承接
                  </button>
                  <button
                    v-if="intake.status === '待确认'"
                    class="btn ghost"
                    type="button"
                    :data-testid="`reject-${intake.segmentId}`"
                    @click="handleReject(intake.id)"
                  >
                    驳回
                  </button>
                  <span v-else class="page-desc">已处理</span>
                </td>
              </tr>
              <tr v-if="!routeIntakes.length"><td colspan="6" class="empty-state">暂无补交材料</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { assessRouteImpact, type RouteImpact } from '@/domain/cross-module'
import type { ConstructionReceipt, EntryRow, SegmentOwnership, SurveyIntake } from '@/data/types'
import { listRows } from '@/data/local-store'
import {
  claimIntake,
  dismissIntake,
  getIntakes,
  getOwnership,
  getReceipts,
  intakesForRoute,
  openReceiptForPendingIntake,
  openTakeoverReceipt,
  receiptsForRoute,
  submitSurveyIntake,
  submitTakeoverResult,
} from '@/api/takeover-service'

const router = useRouter()
const vueRoute = useRoute()

const impacts = ref<RouteImpact[]>([])
const receipts = ref<ConstructionReceipt[]>([])
const intakes = ref<SurveyIntake[]>([])
const ownership = ref<SegmentOwnership[]>([])
const selectedRouteId = ref<number | null>(vueRoute.query.route ? Number(vueRoute.query.route) : null)
const receiptAssignee = ref('北坡当班人员')
const receiptMessage = ref('')
const receiptOk = ref(false)
const activeReceiptId = ref<number | null>(null)
const resultDrafts = reactive<Record<string, string>>({})

const intakeForm = reactive({ segmentId: '', proposedStart: '', surveyor: '' })
const intakeMessage = ref('')
const intakeOk = ref(false)
const claimTargets = reactive<Record<number, number>>({})

function reload() {
  impacts.value = assessRouteImpact(listRows('route'), listRows('segment'), listRows('pole'))
  receipts.value = getReceipts()
  intakes.value = getIntakes()
  ownership.value = getOwnership()
}

const ownershipMap = computed<Record<string, SegmentOwnership>>(() =>
  Object.fromEntries(ownership.value.map((item) => [item.segmentId, item])),
)

/** 与光缆区段工作台共用同一归属结论：一旦被回执领取即显示可办理。 */
function liveState(segmentId: string): SegmentOwnership['state'] {
  return ownershipMap.value[segmentId]?.state ?? 'pending'
}

onMounted(() => {
  reload()
  const receiptNo = vueRoute.query.receipt
  if (typeof receiptNo === 'string' && receiptNo) {
    const target = receipts.value.find((row) => row.workOrderNo === receiptNo)
    if (target) activeReceiptId.value = target.id
  }
})
watch(
  () => [vueRoute.query.route, vueRoute.query.receipt],
  ([route, receiptNo]) => {
    if (route) selectedRouteId.value = Number(route)
    if (typeof receiptNo === 'string' && receiptNo) {
      // 从光缆区段工作台重开回执时，自动定位到对应回执明细。
      reload()
      const target = receipts.value.find((row) => row.workOrderNo === receiptNo)
      if (target) activeReceiptId.value = target.id
    }
  },
)

const selectedRoute = computed<EntryRow | undefined>(() =>
  listRows('route').find((row) => Number(row.id) === selectedRouteId.value),
)
const selectedImpact = computed<RouteImpact | undefined>(() =>
  impacts.value.find((item) => Number(item.routeRow.id) === selectedRouteId.value),
)
const routeReceipts = computed(() => (selectedRouteId.value === null ? [] : receiptsForRoute(selectedRouteId.value)))
const routeIntakes = computed(() => (selectedRouteId.value === null ? [] : intakesForRoute(selectedRouteId.value)))
const activeReceipt = computed(() => routeReceipts.value.find((row) => row.id === activeReceiptId.value) ?? null)
const claimableReceipts = computed(() => routeReceipts.value.filter((row) => row.status === '进行中'))
const pendingIntakes = computed(() => intakes.value.filter((row) => row.status === '待确认'))
const activeReceipts = computed(() => receipts.value.filter((row) => row.status === '进行中'))
const totalActionable = computed(() =>
  impacts.value.reduce((sum, item) => sum + item.affectedSegments.length, 0),
)
const totalPending = computed(() => impacts.value.reduce((sum, item) => sum + item.pendingSegments.length, 0))

function levelText(level: RouteImpact['impactLevel']): string {
  return level === 'high' ? '高' : level === 'medium' ? '中' : '低'
}

function openRoute(id: number) {
  selectedRouteId.value = id
  activeReceiptId.value = null
  router.replace({ path: '/reroute', query: { route: String(id) } })
}

function backToList() {
  selectedRouteId.value = null
  activeReceiptId.value = null
  router.replace({ path: '/reroute' })
}

function handleOpenReceipt() {
  if (selectedRouteId.value === null) return
  const result = openTakeoverReceipt(selectedRouteId.value, receiptAssignee.value)
  receiptOk.value = result.ok
  receiptMessage.value = result.message
  if (result.ok && result.receipt) activeReceiptId.value = result.receipt.id
  reload()
}

function handleSubmitResult(segmentId: string) {
  if (activeReceiptId.value === null) return
  const result = submitTakeoverResult(activeReceiptId.value, segmentId, resultDrafts[segmentId] ?? '')
  receiptOk.value = result.ok
  receiptMessage.value = result.message
  if (result.ok) resultDrafts[segmentId] = ''
  reload()
}

function handleAddIntake() {
  if (selectedRouteId.value === null) return
  const result = submitSurveyIntake({
    routeId: selectedRouteId.value,
    segmentId: intakeForm.segmentId,
    proposedStart: intakeForm.proposedStart,
    surveyor: intakeForm.surveyor,
  })
  intakeOk.value = result.ok
  intakeMessage.value = result.message
  if (result.ok) {
    intakeForm.segmentId = ''
    intakeForm.proposedStart = ''
    intakeForm.surveyor = ''
  }
  reload()
}

function handleClaim(intakeId: number) {
  const receiptId = claimTargets[intakeId] ?? claimableReceipts.value[0]?.id
  if (!receiptId) {
    intakeOk.value = false
    intakeMessage.value = '没有可补领的进行中回执，请先开出回执'
    return
  }
  const result = claimIntake(receiptId, intakeId)
  intakeOk.value = result.ok
  intakeMessage.value = result.message
  reload()
}

function handleReject(intakeId: number) {
  const result = dismissIntake(intakeId)
  intakeOk.value = result.ok
  intakeMessage.value = result.message
  reload()
}

function handleNewReceipt(intakeId: number) {
  const result = openReceiptForPendingIntake(intakeId, receiptAssignee.value || '北坡当班人员')
  intakeOk.value = result.ok
  intakeMessage.value = result.message
  if (result.ok && result.receipt) activeReceiptId.value = result.receipt.id
  reload()
}
</script>

<style scoped>
.reroute-block {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 16px;
  margin-bottom: 14px;
}
.reroute-block h3 {
  margin: 0 0 10px;
  font-size: 16px;
}
.inline-form {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-end;
  margin-bottom: 10px;
}
.inline-form .create-field {
  flex: 1 1 180px;
  margin-bottom: 0;
}
.badge {
  display: inline-block;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
}
.badge.actionable {
  background: #dce9cc;
  color: #163e32;
}
.badge.pending {
  background: #fbe7c6;
  color: #8a5a12;
}
.badge.legacy {
  margin-left: 6px;
  background: #e6ede7;
  color: var(--muted);
}
.receipt-tag {
  color: var(--muted);
  font-size: 12px;
}
.receipt-detail {
  margin-top: 12px;
  border-top: 1px solid var(--border);
  padding-top: 12px;
}
.receipt-detail h4 {
  margin: 0 0 6px;
}
.form-message {
  font-size: 13px;
}
.ok-text {
  color: #1d6f42;
}
.claim-line {
  font-size: 12px;
  color: var(--muted);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.claim-line select {
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
}
</style>
