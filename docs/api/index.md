---
layout: false
title: API 参考
---

<script setup>
import { withBase } from 'vitepress'
</script>

<div class="reference">
  <header>
    <a :href="withBase('/')"><img :src="withBase('/munus.svg')" alt="" width="26" height="26"><span class="brand-name">Munus</span> 手册</a>
    <a :href="withBase('/development/')">开发指南</a>
    <a :href="withBase('/openapi.json')" download>下载 OpenAPI</a>
  </header>
  <iframe title="Munus API 参考" :src="withBase('/reference.html')"></iframe>
</div>

<style scoped>
.reference { height: 100dvh; display: flex; flex-direction: column; }
header, a { display: flex; align-items: center; gap: 8px; }
header { padding: 12px 4vw; gap: 4vw; font-size: 14px; border-bottom: 1px solid var(--vp-c-divider); }
a:first-child { margin-right: auto; font-weight: 600; }
.brand-name { font-family: var(--font-brand); font-weight: 800; letter-spacing: -0.025em; }
a:hover { color: var(--vp-c-brand-1); }
iframe { flex: 1; width: 100%; border: 0; }
</style>
