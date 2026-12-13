import DefaultTheme from 'vitepress/theme'
import { onMounted } from 'vue'
import { withBase } from 'vitepress'
import './style.css'

export default {
  extends: DefaultTheme,
  setup() {
    onMounted(() => {
      // Keep bookmarks from the single-page manual working.
      const anchors: Record<string, string> = {
        install: '/guide/install.html', prepare: '/assistant/', join: '/delegate/',
        chair: '/chair/', server: '/deployment/', help: '/guide/help.html',
      }
      const target = anchors[location.hash.slice(1)]
      if (target && location.pathname === withBase('/')) location.replace(withBase(target))
    })
  },
}
