<script setup lang="ts">
import { withBase } from 'vitepress'
import { chapters } from '../manual'
import Assembly from './Assembly.vue'

function page(link: string) {
  return withBase(link.endsWith('/') ? link : link + '.html')
}
</script>

<template>
  <main class="manual-index">
    <header class="frontispiece">
      <div class="cover-title">
        <p>AI原生的模拟联合国会议平台</p>
        <h1>Munus <span>用户手册</span></h1>
      </div>
      <Assembly />
    </header>

    <nav aria-label="快速开始" class="start-list">
      <h2>{{ chapters[0].text }}</h2>
      <a v-for="item in chapters[0].items" :key="item.link" :href="page(item.link)">{{ item.text }}</a>
    </nav>

    <div class="contents">
      <section v-for="(chapter, i) in chapters.slice(1)" :key="chapter.text">
        <h2><span aria-hidden="true">{{ ['一','二','三','四','五','六'][i] }}</span>{{ chapter.text }}</h2>
        <ol>
          <li v-for="item in chapter.items" :key="item.link">
            <a :href="page(item.link)">{{ item.text }}</a>
          </li>
        </ol>
      </section>
    </div>
    <footer>本手册以古巴导弹危机为例。截图中的会议、账号和往来消息均为演练设置。</footer>
  </main>
</template>
