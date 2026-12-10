import type { ConstructionReceipt, SurveyIntake } from './types'

// 施工接手数据独立于业务台账存放，避免改线核查污染原始登记。
const RECEIPT_KEY = 'fiber-patrol-desk:takeover-receipts'
const INTAKE_KEY = 'fiber-patrol-desk:takeover-intakes'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

function readList<T>(key: string, fallback: T[]): T[] {
  if (!hasStorage()) return clone(fallback)
  const raw = window.localStorage.getItem(key)
  if (!raw) {
    window.localStorage.setItem(key, JSON.stringify(fallback))
    return clone(fallback)
  }
  try {
    return JSON.parse(raw) as T[]
  } catch {
    window.localStorage.setItem(key, JSON.stringify(fallback))
    return clone(fallback)
  }
}

function writeList<T>(key: string, rows: T[]): void {
  if (hasStorage()) {
    window.localStorage.setItem(key, JSON.stringify(rows))
  }
}

export function listReceipts(): ConstructionReceipt[] {
  return readList<ConstructionReceipt>(RECEIPT_KEY, [])
}

export function saveReceipts(rows: ConstructionReceipt[]): void {
  writeList(RECEIPT_KEY, rows)
}

export function listIntakes(): SurveyIntake[] {
  return readList<SurveyIntake>(INTAKE_KEY, [])
}

export function saveIntakes(rows: SurveyIntake[]): void {
  writeList(INTAKE_KEY, rows)
}

export function resetTakeover(): void {
  saveReceipts([])
  saveIntakes([])
}

export function takeoverStorageKeys(): { receipt: string; intake: string } {
  return { receipt: RECEIPT_KEY, intake: INTAKE_KEY }
}
