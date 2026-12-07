<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { useData } from 'vitepress';

const props = defineProps({ source: { type: String, required: true } });
const { isDark } = useData();
const diagramId = useId();
const viewport = ref();
const svg = ref('');
const failure = ref('');
const width = ref(800);
const height = ref(400);
const scale = ref(1);
const automatic = ref(true);
const expandedDialog = ref();
const expanded = ref(false);
const expandedViewport = ref();
const imageUrl = computed(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.value)}`);
const kind = computed(() => (props.source.includes('sequenceDiagram') ? '时序图' : '关系图'));
const canvasStyle = computed(() => ({ width: `${width.value * scale.value}px`, height: `${height.value * scale.value}px` }));
let revision = 0;
let observer;

function fit() {
  automatic.value = true;
  const activeViewport = expanded.value ? expandedViewport.value : viewport.value;
  if (activeViewport) scale.value = Math.max(0.1, Math.min(1, (activeViewport.clientWidth - 40) / width.value));
}

function zoom(amount) {
  automatic.value = false;
  scale.value = Math.max(0.1, Math.min(3, scale.value + amount));
}

async function toggleExpanded() {
  if (expanded.value) {
    expandedDialog.value.close();
    return;
  }
  expandedDialog.value.showModal();
  expanded.value = true;
  await nextTick();
  fit();
}

function closeExpanded() {
  expanded.value = false;
  nextTick(fit);
}

function download() {
  const url = URL.createObjectURL(new Blob([svg.value], { type: 'image/svg+xml;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'capix-diagram.svg';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function render() {
  const current = ++revision;
  const dark = isDark.value;
  try {
    const { default: mermaid } = await import('mermaid');
    const theme = { theme: 'base', look: 'classic' };
    const ink = dark ? '#e6eaf2' : '#0b0d12';
    const muted = dark ? '#9aa1ad' : '#5b6270';
    const surface = dark ? '#131722' : '#ffffff';
    const raised = dark ? '#1a1f2c' : '#f3f5f9';
    const stroke = dark ? '#3a4456' : '#c3c9d4';
    const signal = dark ? '#4fd1b5' : '#0a8f7a';
    const canvas = dark ? '#0e1016' : '#ffffff';
    mermaid.initialize({
      ...theme,
      startOnLoad: false,
      securityLevel: 'strict',
      // SVG text keeps measured labels independent of the document's paragraph styles.
      htmlLabels: false,
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
      themeVariables: {
        darkMode: dark,
        background: canvas,
        primaryColor: surface,
        primaryTextColor: ink,
        primaryBorderColor: stroke,
        secondaryColor: raised,
        tertiaryColor: raised,
        lineColor: signal,
        textColor: ink,
        clusterBkg: dark ? 'rgba(124, 140, 255, 0.05)' : 'rgba(79, 70, 229, 0.035)',
        clusterBorder: stroke,
        edgeLabelBackground: canvas,
        actorBkg: surface,
        actorBorder: stroke,
        actorTextColor: ink,
        actorLineColor: stroke,
        signalColor: signal,
        signalTextColor: ink,
        labelBoxBkgColor: raised,
        labelBoxBorderColor: stroke,
        labelTextColor: muted,
        loopTextColor: muted,
        activationBkgColor: dark ? '#17332f' : '#d9f2ec',
        activationBorderColor: signal,
        noteBkgColor: raised,
        noteBorderColor: stroke,
        noteTextColor: muted,
        fontSize: '13.5px',
      },
      // Embedded in the SVG so the expanded image and the download keep the same look.
      themeCSS: `
        .node rect, .node polygon, .node circle, .node path, rect.actor { stroke-width: 1px; }
        .nodeLabel, .node text, text.actor { font-weight: 500; }
        .flowchart-link, .messageLine0, .messageLine1 { stroke-width: 1.2px; }
        .edgeLabel text, .edgeLabel tspan, .messageText { font-size: 12px; fill: ${muted}; }
        .edgeLabel rect, .edgeLabel .background, .labelBkg { fill: ${canvas}; opacity: 1; }
        .cluster rect { stroke-dasharray: 4 4; stroke-width: 1px; }
        .cluster text, .cluster-label text { font-size: 12px; fill: ${muted}; }
        line.actor-line { stroke-dasharray: 3 4; }
        .note { stroke-dasharray: 3 3; }
      `,
      flowchart: { ...theme, useMaxWidth: false, curve: 'basis', nodeSpacing: 40, rankSpacing: 48, padding: 16, wrappingWidth: 260 },
      sequence: { ...theme, useMaxWidth: false, mirrorActors: false, actorFontSize: 13.5, messageFontSize: 12.5, noteFontSize: 12.5, actorMargin: 48, messageMargin: 38, wrap: true },
    });
    // DOM identity only: keep diagrams distinct without requiring HTTPS on LAN previews.
    const diagram = await mermaid.render(`capix-diagram-${diagramId}-${current}`, props.source);
    if (current !== revision) return;
    const parsed = new DOMParser().parseFromString(diagram.svg, 'image/svg+xml');
    const box = parsed.documentElement
      .getAttribute('viewBox')
      ?.split(/[\s,]+/)
      .map(Number);
    if (!box || box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) throw new Error('无效的图示尺寸');
    // Attributes, not CSS geometry, so every renderer of the exported SVG rounds the same boxes.
    for (const shape of parsed.querySelectorAll('.node rect, rect.actor, .cluster rect, rect.note, rect.labelBox')) {
      shape.setAttribute('rx', '8');
      shape.setAttribute('ry', '8');
    }
    width.value = box[2];
    height.value = box[3];
    svg.value = new XMLSerializer().serializeToString(parsed.documentElement);
    failure.value = '';
    await nextTick();
    fit();
  } catch (error) {
    if (current === revision) {
      svg.value = '';
      failure.value = `图示暂无法渲染：${error.message}`;
    }
  }
}

onMounted(() => {
  observer = new ResizeObserver(() => {
    if (automatic.value) fit();
  });
  observer.observe(viewport.value);
  observer.observe(expandedViewport.value);
  render();
});
onBeforeUnmount(() => {
  revision++;
  observer?.disconnect();
});
watch([() => props.source, isDark], render);
</script>

<template>
  <div class="capix-diagram-host">
    <dialog ref="expandedDialog" class="capix-diagram-dialog" :aria-label="`展开${kind}`" @close="closeExpanded">
      <div class="capix-diagram-expanded">
        <div class="capix-diagram-toolbar">
          <span class="capix-diagram-label">{{ kind }} · 展开查看</span>
          <div class="capix-diagram-controls" aria-label="大图操作">
            <button type="button" aria-label="缩小图示" :disabled="scale <= 0.1" @click="zoom(-0.2)">−</button>
            <span class="capix-diagram-scale">{{ Math.round(scale * 100) }}%</span>
            <button type="button" aria-label="放大图示" :disabled="scale >= 3" @click="zoom(0.2)">+</button>
            <button type="button" @click="fit">适合宽度</button>
            <button type="button" autofocus @click="toggleExpanded">收起大图</button>
          </div>
        </div>
        <div ref="expandedViewport" class="capix-diagram-viewport" tabindex="0" :aria-label="`${kind}大图，可滚动查看`">
          <img v-if="expanded && svg" class="capix-diagram-expanded-image" :src="imageUrl" :style="canvasStyle" :alt="`${kind}；文字描述见正文图示源码`" />
        </div>
      </div>
    </dialog>
    <figure class="capix-diagram">
      <div class="capix-diagram-toolbar">
        <span class="capix-diagram-label"><span class="capix-diagram-mark" aria-hidden="true">◇</span>{{ kind }}</span>
        <div v-if="svg" class="capix-diagram-controls" aria-label="图示操作">
          <button type="button" aria-label="缩小图示" :disabled="scale <= 0.1" @click="zoom(-0.2)">−</button>
          <span class="capix-diagram-scale">{{ Math.round(scale * 100) }}%</span>
          <button type="button" aria-label="放大图示" :disabled="scale >= 3" @click="zoom(0.2)">+</button>
          <button type="button" @click="fit">适合宽度</button>
          <button type="button" :aria-expanded="expanded" @click="toggleExpanded">{{ expanded ? '收起大图' : '展开' }}</button>
          <button type="button" @click="download">SVG ↓</button>
        </div>
      </div>
      <div ref="viewport" class="capix-diagram-viewport" :tabindex="svg ? 0 : undefined" :aria-label="`${kind}，可滚动查看`">
        <div v-if="svg" class="capix-diagram-canvas" role="img" :aria-label="`${kind}；文字描述见下方图示源码`" :style="canvasStyle" v-html="svg" />
        <p v-else role="status">{{ failure || '正在绘图…' }}</p>
      </div>
      <details :open="!!failure" class="capix-diagram-source">
        <summary>图示源码<span class="capix-diagram-hint"> · 图内可滚动查看</span></summary>
        <pre>{{ source }}</pre>
      </details>
    </figure>
  </div>
</template>

<style>
.capix-diagram {
  margin: 28px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--capix-card);
  overflow: hidden;
}
.capix-diagram-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 40px;
  padding: 4px 10px 4px 16px;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}
.capix-diagram-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--vp-c-text-2);
}
.capix-diagram-mark {
  color: var(--vp-c-brand-1);
  font-size: 13px;
}
.capix-diagram-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.capix-diagram-controls button {
  padding: 3px 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  font-size: 12px;
  line-height: 24px;
  color: var(--vp-c-text-2);
}
.capix-diagram-controls button:hover:not(:disabled) {
  border-color: var(--capix-input);
  background: var(--capix-soft);
  color: var(--vp-c-brand-1);
}
.capix-diagram-controls button:disabled {
  opacity: 0.35;
  cursor: default;
}
.capix-diagram-controls button:focus-visible,
.capix-diagram-viewport:focus-visible,
.capix-diagram-source summary:focus-visible {
  outline: 2px solid var(--capix-ring);
  outline-offset: -2px;
}
.capix-diagram-scale {
  min-width: 34px;
  text-align: center;
  color: var(--vp-c-text-3);
  font: 11px var(--vp-font-family-mono);
}
.capix-diagram-viewport {
  max-height: 75vh;
  min-height: 100px;
  padding: 28px 20px;
  overflow: auto;
  background-image: radial-gradient(var(--vp-c-divider) 0.7px, transparent 0.7px);
  background-size: 20px 20px;
}
.capix-diagram-viewport {
  scrollbar-width: thin;
  scrollbar-color: var(--capix-input) transparent;
}
.capix-diagram-viewport::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
.capix-diagram-viewport::-webkit-scrollbar-track,
.capix-diagram-viewport::-webkit-scrollbar-corner {
  background: transparent;
}
.capix-diagram-viewport::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 8px;
  background: var(--capix-input);
  background-clip: content-box;
}
.capix-diagram-viewport::-webkit-scrollbar-thumb:hover {
  background: var(--capix-ring);
  background-clip: content-box;
}
.capix-diagram-canvas {
  margin: 0 auto;
}
.capix-diagram-canvas svg {
  display: block;
  width: 100%;
  height: 100%;
  max-width: none;
}
.capix-diagram-source {
  margin: 0;
  border-top: 1px solid var(--vp-c-divider);
  padding: 6px 16px;
  color: var(--vp-c-text-3);
  font-size: 11.5px;
}
.capix-diagram-source[open] {
  color: var(--vp-c-text-2);
}
.capix-diagram-source summary {
  margin: 0;
  cursor: pointer;
}
.capix-diagram-hint {
  color: var(--vp-c-text-3);
  font-weight: 400;
}
.capix-diagram-source pre {
  overflow-x: auto;
  font-size: 12px;
}
.capix-diagram-dialog {
  width: 96vw;
  height: 94vh;
  max-width: 1600px;
  max-height: 94vh;
  margin: auto;
  padding: 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--capix-card);
  color: var(--vp-c-text-1);
}
.capix-diagram-dialog::backdrop {
  background: rgb(0 0 0 / 70%);
  backdrop-filter: blur(3px);
}
.capix-diagram-expanded {
  width: 100%;
  height: 100%;
  margin: 0;
  display: flex;
  flex-direction: column;
  border: 0;
  border-radius: 0;
}
.capix-diagram-expanded-image {
  display: block;
  max-width: none;
  margin: 0 auto;
}
.capix-diagram-dialog .capix-diagram-viewport {
  flex: 1;
  max-height: none;
}
</style>
