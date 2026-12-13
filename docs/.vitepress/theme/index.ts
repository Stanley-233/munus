import DefaultTheme from 'vitepress/theme'
import { h, onMounted } from 'vue'
import { useRoute, withBase } from 'vitepress'
import { chapters } from '../manual'
import Screen from './Screen.vue'
import '@fontsource/manrope/800.css'
import '@fontsource-variable/noto-serif-sc'
import './style.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('Screen', Screen)
  },
  Layout() {
    const route = useRoute()
    const path = route.path.replace(/\.html$/, '')
    const part = chapters.find(c => c.items.some(item => withBase(item.link) === path))
    return h(DefaultTheme.Layout, null, {
      'doc-before': () => part && h('div', { class: 'chapter-title' }, part.text),
    })
  },
  setup() {
    onMounted(() => {
      const anchors: Record<string, string> = {
        install: '/guide/install.html', prepare: '/delegate/research.html', join: '/guide/join.html',
        chair: '/chair/', server: '/deployment/', help: '/guide/help.html',
      }
      const target = anchors[location.hash.slice(1)]
      if (target && location.pathname === withBase('/')) location.replace(withBase(target))
    })
  },
}
