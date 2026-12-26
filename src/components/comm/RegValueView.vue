<script lang="ts">
export interface RegCellItem {
  slotIndex: number
  address: number
  rawWords: number[]
  hexText: string
  rawText: string
  dispText: string
  changed: boolean
}

export function hexAddr4(n: number): string {
  return '0x' + ((n & 0xffff) >>> 0).toString(16).toUpperCase().padStart(4, '0')
}
</script>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    view: 'grid' | 'list'
    cells: RegCellItem[]
    startAddr: number
    step: number
    perRow: number
    colLabels: string[]
    highlight: boolean
    pickedAddress: number | null
    addrBase?: number
  }>(),
  { highlight: true, addrBase: 0 },
)

const emit = defineEmits<{
  pick: [cell: RegCellItem]
}>()

// 网格最小宽度保护：避免窗口窄时把数字挤成省略号，窄屏改为整体横向滚动
const minGridWidth = computed(() => 74 + props.perRow * (props.step > 1 ? 88 : 54))

function dispAddr(protocolAddr: number): string {
  return props.addrBase > 0 ? String(props.addrBase + protocolAddr + 1) : String(protocolAddr)
}

interface GridRow {
  rowIdx: number
  label: string
  slots: (RegCellItem | null)[]
}

const gridRows = computed<GridRow[]>(() => {
  const per = Math.max(1, props.perRow)
  const rowCount = Math.ceil(props.cells.length / per)
  const rows: GridRow[] = []
  for (let r = 0; r < rowCount; r++) {
    const addr = props.startAddr + r * per * props.step
    rows.push({ rowIdx: r, label: dispAddr(addr), slots: Array.from({ length: per }, () => null) })
  }
  for (const c of props.cells) {
    const r = Math.floor(c.slotIndex / per)
    if (r >= 0 && r < rowCount) rows[r].slots[c.slotIndex % per] = c
  }
  return rows
})

function cellTitle(c: RegCellItem | null): string {
  if (!c) return ''
  const hex4 = '0x' + (c.address & 0xffff).toString(16).toUpperCase().padStart(4, '0')
  const parts = [
    props.addrBase > 0 ? `编号 ${dispAddr(c.address)}（协议地址 ${c.address} / ${hex4}）` : `地址 ${c.address}（${hex4}）`,
    `原始 ${c.rawText}`,
  ]
  if (c.dispText !== c.rawText) parts.push(`换算 ${c.dispText}`)
  parts.push(`HEX ${c.hexText}`)
  return parts.join(' · ') + '\n点击同步到下方「快速组包」'
}
</script>

<template>
  <div v-if="!cells.length" class="rv-empty">没有符合条件的寄存器数值</div>

  <!-- 矩阵网格视图 -->
  <div v-else-if="view === 'grid'" class="rv-grid" :style="{ '--rv-per': perRow, minWidth: minGridWidth + 'px' }">
    <div class="rv-g-head rv-g-line">
      <div class="rv-corner">地址＼偏移</div>
      <div class="rv-cols">
        <div v-for="(cl, ci) in colLabels.slice(0, perRow)" :key="ci" class="rv-hcol mono">{{ cl }}</div>
      </div>
    </div>
    <div v-for="row in gridRows" :key="row.rowIdx" class="rv-g-row rv-g-line">
      <div class="rv-row-lab mono">{{ row.label }}</div>
      <div class="rv-cells">
        <div
          v-for="(c, ci) in row.slots"
          :key="ci"
          class="rv-cell mono"
          :class="{
            empty: !c,
            chg: !!c && highlight && c.changed,
            picked: !!c && pickedAddress === c.address,
          }"
          :title="cellTitle(c)"
          @click="c && emit('pick', c)"
        >
          <span v-if="c" class="rv-cell-txt">{{ c.dispText }}</span>
          <span v-else class="rv-dot">·</span>
        </div>
      </div>
    </div>
  </div>

  <!-- 紧凑列表视图 -->
  <div v-else class="rv-list-wrap">
    <div class="rv-l-head">
      <span>寄存器地址</span>
      <span>字节 HEX</span>
      <span>原始值</span>
      <span>工程值 / 显示值</span>
    </div>
    <div class="rv-l-body">
      <div
        v-for="c in cells"
        :key="c.address"
        :data-addr="c.address"
        class="rv-l-row mono"
        :class="{ chg: highlight && c.changed, picked: pickedAddress === c.address }"
        :title="cellTitle(c)"
        @click="emit('pick', c)"
      >
        <span class="rv-l-addr">{{ dispAddr(c.address) }}</span>
        <span class="rv-l-hex">{{ c.hexText }}</span>
        <span>{{ c.rawText }}</span>
        <span class="rv-l-disp">{{ c.dispText }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mono {
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
}
.rv-empty {
  padding: 18px 12px;
  text-align: center;
  font-size: 11.5px;
  color: var(--xb-text-muted);
}

/* 网格 */
.rv-grid {
  border: 1px solid var(--xb-border);
  border-radius: 5px;
  overflow: hidden;
  flex-shrink: 0;
  background: var(--xb-surface);
}
.rv-g-line {
  display: flex;
  align-items: stretch;
  border-bottom: 1px solid var(--xb-border-soft);
}
.rv-g-line:last-child {
  border-bottom: none;
}
.rv-g-head {
  background: var(--xb-surface-inset);
  border-bottom: 1px solid var(--xb-border);
}
.rv-corner {
  width: 74px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  padding-left: 8px;
  font-size: 11px;
  color: var(--xb-text-muted);
  border-right: 1px solid var(--xb-border-soft);
  height: 24px;
  white-space: nowrap;
}
.rv-cols,
.rv-cells {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(var(--rv-per), minmax(0, 1fr));
}
.rv-hcol {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  font-size: 11.5px;
  color: var(--xb-text-muted);
}
.rv-row-lab {
  width: 74px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  padding-left: 9px;
  font-size: 12px;
  font-weight: 600;
  color: var(--xb-text-secondary);
  background: var(--xb-surface-inset);
  border-right: 1px solid var(--xb-border-soft);
  height: 28px;
}
.rv-cell {
  height: 28px;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 4px;
  font-size: 13px;
  font-weight: 500;
  color: var(--xb-text);
  border-right: 1px solid var(--xb-border-soft);
  cursor: pointer;
  user-select: none;
}
.rv-cell:last-child {
  border-right: none;
}
.rv-cell-txt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.rv-cell:hover {
  background: var(--xb-surface-inset);
}
.rv-cell.empty {
  cursor: default;
  background: var(--xb-surface-inset);
}
.rv-cell.empty:hover {
  background: var(--xb-surface-inset);
}
.rv-dot {
  color: var(--xb-border-strong, #d1d5db);
}
.rv-cell.chg {
  background: rgba(16, 185, 129, 0.14);
}
.rv-cell.chg .rv-cell-txt {
  font-weight: 700;
}
.rv-cell.picked {
  box-shadow: inset 0 0 0 1.5px var(--xb-primary, #18181b);
}

/* 列表 */
.rv-list-wrap {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--xb-border);
  border-radius: 5px;
  overflow: hidden;
  min-height: 0;
}
.rv-l-body {
  flex: 1 1 0;
  overflow-y: auto;
  min-height: 0;
}
.rv-l-head,
.rv-l-row {
  display: grid;
  grid-template-columns: 104px minmax(110px, 1.5fr) minmax(60px, 1fr) minmax(72px, 1fr);
  gap: 8px;
  align-items: center;
  padding: 0 12px;
}
.rv-l-head {
  height: 28px;
  flex-shrink: 0;
  background: var(--xb-surface-inset);
  border-bottom: 1px solid var(--xb-border);
  font-size: 11.5px;
  color: var(--xb-text-muted);
}
.rv-l-row {
  height: 29px;
  flex-shrink: 0;
  font-size: 13px;
  color: var(--xb-text);
  border-bottom: 1px solid var(--xb-border-soft);
  cursor: pointer;
}
.rv-l-row:last-child {
  border-bottom: none;
}
.rv-l-row:hover {
  background: var(--xb-surface-inset);
}
.rv-l-row.chg {
  background: rgba(16, 185, 129, 0.11);
}
.rv-l-row.picked {
  box-shadow: inset 2px 0 0 var(--xb-primary, #18181b);
}
.rv-l-addr {
  color: var(--xb-text-secondary);
}
.rv-l-hex {
  color: var(--xb-text-muted);
  font-size: 10.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rv-l-disp {
  font-weight: 600;
}
</style>
