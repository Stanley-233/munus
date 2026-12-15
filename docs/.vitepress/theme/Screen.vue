<script setup lang="ts">
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'

const props = defineProps<{ name?: string; src?: string; alt: string; narrow?: boolean }>()
const source = computed(() => withBase(props.src ?? '/guide/' + props.name + '.png'))
const viewer = ref<HTMLDialogElement>()
const actualSize = ref(false)

function open() {
  actualSize.value = false
  viewer.value?.showModal()
}
</script>

<template>
  <button type="button" class="screen" :class="{ narrow }" :aria-label="'放大查看：' + alt" @click="open">
    <img loading="lazy" :src="source" :alt="alt" :width="name && !narrow ? 1650 : undefined" :height="name && !narrow ? 1025 : undefined">
    <span aria-hidden="true">点击放大</span>
  </button>
  <dialog ref="viewer" class="viewer" :aria-label="alt" @click.self="viewer?.close()">
    <div class="viewer-actions">
      <button type="button" @click="actualSize = !actualSize">{{ actualSize ? '适合窗口' : '原始大小' }}</button>
      <button type="button" autofocus @click="viewer?.close()">关闭</button>
    </div>
    <div class="viewer-scroll" @click.self="viewer?.close()">
      <img :src="source" :alt="alt" :class="{ actualSize }"
        @click="actualSize = !actualSize">
    </div>
  </dialog>
</template>

<style scoped>
.screen {
  position: relative;
  display: block;
  width: 100%;
  cursor: zoom-in;
  margin: 1.4rem 0 2.2rem;
  border: 1px solid var(--vp-c-divider);
  box-shadow: 0 4px 16px #35281209;
}
.screen.narrow { max-width: 390px; }
.screen span {
  position: absolute;
  right: 6px;
  bottom: 6px;
  color: white;
  background: rgba(36, 31, 28, .88);
  font-size: 12px;
  line-height: 1.6;
  padding: 2px 8px;
  border-radius: 3px;
}
.screen:hover { border-color: var(--vp-c-brand-1); }
.screen img { width: 100%; height: auto; }
.viewer {
  background: transparent;
  color: white;
  width: 100vw;
  height: 100dvh;
  max-width: none;
  max-height: none;
  border: none;
  margin: 0;
  padding: 0;
}
.viewer[open] { display: flex; flex-direction: column; }
.viewer::backdrop { background: rgba(20, 16, 14, .93); }
.viewer-actions { display: flex; justify-content: flex-end; gap: 12px; padding: 8px 16px; }
.viewer-actions button { padding: 8px 12px; font-size: 16px; }
.viewer-scroll { display: flex; overflow: auto; flex: 1; padding: 0 2vw 2vh; }
.viewer img { margin: auto; width: auto; max-width: 100%; max-height: 100%; cursor: zoom-in; }
.viewer img.actualSize { max-width: none; max-height: none; flex: none; cursor: zoom-out; }
</style>
