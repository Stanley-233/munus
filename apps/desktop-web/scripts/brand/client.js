window.__ModuleLoader__.load({
  id: 'munus-workbench-brand',
  factory(require) {
    const { createElement, useLayoutEffect, useRef, useState } = require('react')
    const { IconGlobeOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const CONFERENCE_REF_RE = /^@\[([^\]\n]+)\]\(munus-conference:[^)\s]+\)$/
    return {
      inject: ['slots'],
      apply(ctx) {
        // The distributed DSH layout writes its build-time brand after every session change.
        const title = document.querySelector('title')
        const syncTitle = () => {
          const next = document.title.replace(/(^| — )DeepSeek Harness$/, '$1Munus')
          if (next !== document.title) document.title = next
        }
        if (title) ctx.effect(() => {
          const observer = new MutationObserver(syncTitle)
          observer.observe(title, { childList: true, characterData: true, subtree: true })
          syncTitle()
          return () => observer.disconnect()
        })
        const GITHUB_ISSUES_URL = 'https://github.com/Stanley-233/munus/issues'
        ctx.effect(() => {
          const nativeOpen = window.open.bind(window)
          window.open = (url, target, features) => {
            if (typeof url === 'string' && url.startsWith(`${GITHUB_ISSUES_URL}?`)) {
              return nativeOpen(GITHUB_ISSUES_URL, target, features)
            }
            return nativeOpen(url, target, features)
          }
          return () => { window.open = nativeOpen }
        })
        function register(name, render) {
          ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'munus' }, render))
        }
        const HERO_HEADLINES = [
          '模联，始于我们',
          'A world in session.',
          'The world is still being written.',
          '此刻，世界在座',
          '让世界入席',
        ]
        let lastHeadlineIndex = -1
        function pickHeroHeadline() {
          let index = Math.floor(Math.random() * HERO_HEADLINES.length)
          if (HERO_HEADLINES.length > 1 && index === lastHeadlineIndex) {
            index = (index + 1 + Math.floor(Math.random() * (HERO_HEADLINES.length - 1))) % HERO_HEADLINES.length
          }
          lastHeadlineIndex = index
          return HERO_HEADLINES[index]
        }
        const mark = ({ size }) =>
          createElement('img', { src: '/munus.svg', alt: '', width: size, height: size, draggable: false })
        function HeroBrandMark({ size }) {
          const imgRef = useRef(null)
          const [headline] = useState(pickHeroHeadline)
          useLayoutEffect(() => {
            // DSH wraps slot occupants in a `display:contents` `[data-slot]` element;
            // walk upward from the mark to locate the sibling headline title group.
            let cursor = imgRef.current?.closest('[data-slot="conversation.hero.brand.mark"]') ?? imgRef.current
            let titleNode = null
            while (cursor && cursor.parentElement) {
              const sibling = cursor.nextElementSibling
              if (sibling?.firstElementChild) {
                titleNode = sibling.firstElementChild
                break
              }
              cursor = cursor.parentElement
            }
            if (!titleNode) return
            const sync = () => {
              if (titleNode.textContent !== headline) titleNode.textContent = headline
            }
            const observer = new MutationObserver(sync)
            observer.observe(titleNode, { childList: true, characterData: true, subtree: true })
            sync()
            return () => observer.disconnect()
          }, [headline])
          return createElement('img', { ref: imgRef, src: '/munus.svg', alt: '', width: size, height: size, draggable: false })
        }
        register('sidebar.brand.mark', mark)
        register('conversation.hero.brand.mark', HeroBrandMark)
        register('sidebar.brand.name', () => createElement('span', {
          className: 'munus-brand-wordmark',
          style: { fontFamily: "'Manrope', var(--munus-font-brand, sans-serif)", fontWeight: 700, letterSpacing: '-0.02em' },
        }, 'AI 对话'))

        ctx.inject(['uiConversation'], scope => {
          const conferenceReferenceRule = {
            id: 'munus-conference',
            order: 15,
            match(text, from) {
              const wire = /@\[([^\]\n]+)\]\(munus-conference:[^)\s]+\)/gu
              wire.lastIndex = from
              const matched = wire.exec(text)
              if (!matched) return undefined
              return {
                id: 'munus-conference',
                start: matched.index,
                end: matched.index + matched[0].length,
                data: { label: matched[1] },
              }
            },
          }
          scope.uiConversation.userText.register(conferenceReferenceRule)
          scope.slots.inject('conversation.user.text.node', () =>
            scope.slots.register({ name: 'conversation.user.text.node', key: 'munus-conference', priority: 100 },
              function ConferenceReference({ node, raw }) {
                return createElement('span', {
                  className: 'munus-conference-ref-chip',
                  'data-ref-chip': 'munus-conference',
                  title: raw,
                },
                createElement(IconGlobeOutlineRegular, {
                  size: 16,
                  className: 'munus-conference-ref-icon',
                  'aria-hidden': true,
                }),
                node.data.label)
              }),
          )
        })

        const conference = window.munusConference
        if (!conference) return
        ctx.inject(['inputTriggers'], scope => {
          const source = {
            trigger: '@',
            name: '会议',
            showGroupTitle: false,
            async candidates(_session, { query, quoted, drilled }) {
              const ws = conference.getSnapshot()?.workspace
              if (!ws || quoted || drilled || !(`会议 ${ws.name}`).toLocaleLowerCase().includes(query.toLocaleLowerCase())) return []
              return [{ name: '会议', label: ws.name, icon: IconGlobeOutlineRegular, value: ws.id }]
            },
            onPick({ candidate }) {
              const ws = conference.getSnapshot()?.workspace
              if (!ws || ws.id !== candidate.value) return
              const safeName = ws.name.replace(/[\]\r\n]/g, ' ').trim() || '当前会议'
              const mention = `@[${safeName}](munus-conference:${ws.id})`
              return {
                insert: {
                  source: '会议',
                  ref: mention,
                  label: safeName,
                  clipboardText: `@${safeName}`,
                },
              }
            },
            codec: {
              clipboardText(ref) {
                const matched = CONFERENCE_REF_RE.exec(ref)
                return matched ? `@${matched[1]}` : ref
              },
              serialize(ref) {
                return Promise.resolve(ref)
              },
            },
          }
          scope.effect(() => {
            let unregister
            let workspace
            const sync = () => {
              const next = conference.getSnapshot()?.workspace
              if (next === workspace) return
              unregister?.()
              workspace = next
              unregister = next ? scope.inputTriggers.registerSource(source) : undefined
            }
            sync()
            const unsubscribe = conference.subscribe(sync)
            return () => { unsubscribe(); unregister?.() }
          })
        })
      },
    }
  },
})
