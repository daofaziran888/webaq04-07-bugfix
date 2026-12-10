<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <!-- 光缆区段工作台：与改线面板共用同一套归属判定，可从这里重开施工接手回执 -->
    <section v-if="meta.key === 'segment'" class="takeover-block" data-testid="segment-takeover">
      <header class="takeover-head">
        <h3>改线施工归属与接手回执</h3>
        <button class="btn" type="button" data-testid="takeover-refresh" @click="loadOwnership">刷新归属</button>
      </header>
      <p class="page-desc">归属结论与改线施工面板完全一致；历史巡线交接按实际领取范围兼容显示。</p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>区段编号</th><th>归属判定</th><th>位置证明/接手说明</th><th>接手人</th><th>施工回执</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in ownership" :key="item.segmentId" :data-testid="`ownership-row-${item.segmentId}`">
              <td>{{ item.segmentId }}</td>
              <td :data-testid="`ownership-state-${item.segmentId}`">
                <span :class="['badge', item.state]">{{ ownershipText(item.state) }}</span>
              </td>
              <td :data-testid="`ownership-evidence-${item.segmentId}`">{{ item.evidence }}</td>
              <td>{{ item.assignee || '—' }}</td>
              <td>
                <button
                  v-if="item.receiptNo"
                  class="link"
                  type="button"
                  :data-testid="`reopen-receipt-${item.segmentId}`"
                  @click="reopenFromWorkbench(item.receiptNo!)"
                >
                  重开 {{ item.receiptNo }}
                </button>
                <span v-else>—</span>
              </td>
            </tr>
            <tr v-if="!ownership.length"><td colspan="5" class="empty-state">暂无区段归属数据</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { getOwnership, reopenReceipt } from '@/api/takeover-service'
import type { EntryRow, SegmentOwnership } from '@/data/types'

const router = useRouter()
const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const ownership = ref<SegmentOwnership[]>([])

function ownershipText(state: SegmentOwnership['state']): string {
  if (state === 'actionable') return '可办理'
  if (state === 'pending') return '待核'
  return '未关联'
}

function loadOwnership() {
  if (props.moduleKey === 'segment') {
    ownership.value = getOwnership()
  }
}

function reopenFromWorkbench(receiptNo: string) {
  const receipt = reopenReceipt(receiptNo)
  if (!receipt) {
    errorMessage.value = `没有找到回执 ${receiptNo}`
    return
  }
  // 从区段工作台重开施工接手回执，跳到改线面板对应改线单并定位该回执。
  if (receipt.routeId) {
    void router.push({ path: '/reroute', query: { route: String(receipt.routeId), receipt: receiptNo } })
  } else {
    errorMessage.value = `历史回执 ${receiptNo} 可在巡线交接记录中查验，领取范围：${receipt.claimedScope.join('、')}`
  }
}
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(() => {
  void reload()
  loadOwnership()
})
</script>

<style scoped>
.takeover-block {
  margin-top: 18px;
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 16px;
}
.takeover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.takeover-head h3 {
  margin: 0;
  font-size: 16px;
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
.badge.unassociated {
  background: #e6ede7;
  color: var(--muted);
}
</style>
