<script setup lang="ts">
import { withBase } from 'vitepress'
import { about, contents, guide } from '../manual'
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
      <h2>{{ guide.text }}</h2>
      <a v-for="item in guide.items" :key="item.link" :href="page(item.link)">{{ item.text }}</a>
    </nav>

    <div class="contents">
      <section v-for="(chapter, i) in contents" :key="chapter.text">
        <h2><span aria-hidden="true">{{ ['一','二','三','四','五','六','七'][i] }}</span>{{ chapter.text }}</h2>
        <ol>
          <li v-for="item in chapter.items" :key="item.link">
            <a :href="page(item.link)">{{ item.text }}</a>
          </li>
        </ol>
      </section>
    </div>
    <footer>
      <nav :aria-label="about.text" class="about-list">
        <h2>{{ about.text }}</h2>
        <a v-for="item in about.items" :key="item.link" :href="page(item.link)">{{ item.text }}</a>
      </nav>
      本手册以古巴导弹危机为例。截图中的会议、账号和往来消息均为演练设置。
    </footer>
  </main>
</template>
