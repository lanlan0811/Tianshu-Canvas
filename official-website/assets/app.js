/* Tianshu-Canvas 官网交互 · 原生 JS，无依赖、无外链请求 */
(() => {
  'use strict'

  const $ = (selector, root = document) => root.querySelector(selector)
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector))
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const checkIcon = '<svg class="icon" aria-hidden="true"><use href="#i-check" /></svg>'

  /* ── 页头：吸顶状态、阅读进度、移动菜单、锚点高亮 ── */
  const header = $('[data-header]')
  const progress = $('[data-progress]')
  const navLinks = $$('.site-nav a')
  const sections = $$('main section[id]')

  let ticking = false
  const onScroll = () => {
    if (ticking) return
    ticking = true
    window.requestAnimationFrame(() => {
      const top = window.scrollY
      if (header) header.classList.toggle('is-scrolled', top > 12)
      if (progress) {
        const max = document.documentElement.scrollHeight - window.innerHeight
        progress.style.transform = `scaleX(${max > 0 ? clamp(top / max, 0, 1) : 0})`
      }
      let current = ''
      const marker = top + 140
      for (const section of sections) {
        if (section.offsetTop <= marker) current = section.id
      }
      for (const link of navLinks) {
        link.classList.toggle('is-active', link.getAttribute('href') === `#${current}`)
      }
      ticking = false
    })
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  onScroll()

  const menuToggle = $('[data-menu-toggle]')
  const mobileMenu = $('[data-mobile-menu]')
  const menuScrim = $('[data-menu-scrim]')
  if (menuToggle && mobileMenu) {
    const setMenu = (open) => {
      mobileMenu.hidden = !open
      if (menuScrim) menuScrim.hidden = !open
      menuToggle.setAttribute('aria-expanded', String(open))
      menuToggle.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单')
      menuToggle.innerHTML = open
        ? '<svg class="icon" aria-hidden="true"><use href="#i-x" /></svg>'
        : '<svg class="icon" aria-hidden="true"><use href="#i-menu" /></svg>'
      document.body.style.overflow = open ? 'hidden' : ''
    }
    menuToggle.addEventListener('click', () => setMenu(mobileMenu.hidden))
    if (menuScrim) menuScrim.addEventListener('click', () => setMenu(false))
    for (const link of $$('a', mobileMenu)) link.addEventListener('click', () => setMenu(false))
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !mobileMenu.hidden) {
        setMenu(false)
        menuToggle.focus()
      }
    })
    window.addEventListener('resize', () => {
      if (window.innerWidth > 1040 && !mobileMenu.hidden) setMenu(false)
    })
  }

  /* ── 视口入场（IntersectionObserver + 滚动兜底：锚点跳转、整页截图和快速滚动都不会漏项） ── */
  const pendingReveals = new Set($$('.reveal'))
  let revealObserver = null
  const markRevealed = (element) => {
    element.classList.add('is-in')
    pendingReveals.delete(element)
    if (revealObserver) revealObserver.unobserve(element)
  }
  const revealVisible = () => {
    if (!pendingReveals.size) return
    const limit = window.innerHeight * 0.94
    for (const element of Array.from(pendingReveals)) {
      if (element.getBoundingClientRect().top < limit) markRevealed(element)
    }
  }
  if (reducedMotion) {
    pendingReveals.forEach((element) => element.classList.add('is-in'))
    pendingReveals.clear()
  } else {
    if ('IntersectionObserver' in window) {
      revealObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) markRevealed(entry.target)
        }
      }, { rootMargin: '0px 0px -5% 0px', threshold: 0.05 })
      pendingReveals.forEach((element) => revealObserver.observe(element))
    }
    window.addEventListener('scroll', revealVisible, { passive: true })
    window.addEventListener('resize', revealVisible)
    window.addEventListener('load', revealVisible)
    revealVisible()
  }

  /* ── 能力画布：拖动 / 平移 / 缩放 / 选择 ── */
  const initCapCanvas = () => {
    const root = $('[data-cap-canvas]')
    if (!root) return
    const viewport = $('[data-cap-viewport]', root)
    const layer = $('[data-cap-layer]', root)
    const nodes = $$('.cap-node', root)
    const edges = $$('[data-cap-edge]', root)
    const inspector = $('[data-cap-inspector]', root)
    const titleEl = $('[data-cap-title]', root)
    const descEl = $('[data-cap-desc]', root)
    const metaEl = $('[data-cap-meta]', root)
    const iconEl = $('[data-cap-inspector-icon]', root)
    const zoomLabel = $('[data-cap-zoom-label]', root)
    const zoomIn = $('[data-cap-zoom="1"]', root)
    const zoomOut = $('[data-cap-zoom="-1"]', root)
    const resetBtn = $('[data-cap-reset]', root)
    if (!viewport || !layer || !nodes.length) return

    const EDGES = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0]]
    const home = nodes.map((node) => ({ x: Number(node.dataset.x), y: Number(node.dataset.y) }))
    const positions = home.map((point) => ({ ...point }))
    let zoom = 1
    let pan = { x: 0, y: 0 }
    let selected = 0
    let drag = null
    let panning = null

    const applyTransform = () => {
      layer.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
      if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`
      if (zoomIn) zoomIn.disabled = zoom >= 1.4
      if (zoomOut) zoomOut.disabled = zoom <= 0.8
    }

    const drawEdges = () => {
      edges.forEach((line, index) => {
        const [a, b] = EDGES[index]
        line.setAttribute('x1', String(positions[a].x))
        line.setAttribute('y1', String(positions[a].y))
        line.setAttribute('x2', String(positions[b].x))
        line.setAttribute('y2', String(positions[b].y))
        const active = selected === a || selected === b
        line.classList.toggle('is-active', active)
      })
    }

    const placeNodes = () => {
      nodes.forEach((node, index) => {
        node.style.left = `${positions[index].x}%`
        node.style.top = `${positions[index].y}%`
      })
      drawEdges()
    }

    const renderInspector = () => {
      const node = nodes[selected]
      if (!node || !inspector) return
      if (titleEl) titleEl.textContent = node.dataset.title || ''
      if (descEl) descEl.textContent = node.dataset.desc || ''
      if (metaEl) metaEl.textContent = node.dataset.meta || ''
      const sourceIcon = $('.cap-node__icon', node)
      if (iconEl && sourceIcon) iconEl.innerHTML = sourceIcon.innerHTML
    }

    const select = (index) => {
      selected = index
      nodes.forEach((node, i) => {
        node.classList.toggle('is-selected', i === index)
        node.classList.toggle('is-dimmed', i !== index)
        node.setAttribute('aria-pressed', String(i === index))
      })
      renderInspector()
      drawEdges()
    }

    nodes.forEach((node, index) => {
      node.addEventListener('pointerdown', (event) => {
        if (event.pointerType !== 'mouse' || event.button !== 0) return
        event.stopPropagation()
        node.setPointerCapture(event.pointerId)
        drag = { index, startX: event.clientX, startY: event.clientY, ox: positions[index].x, oy: positions[index].y, moved: false }
      })
      node.addEventListener('pointermove', (event) => {
        if (!drag || drag.index !== index) return
        const rect = viewport.getBoundingClientRect()
        const dx = ((event.clientX - drag.startX) / rect.width) * 100 / zoom
        const dy = ((event.clientY - drag.startY) / rect.height) * 100 / zoom
        if (!drag.moved && Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) > 4) {
          drag.moved = true
          node.classList.add('is-dragging')
        }
        if (!drag.moved) return
        positions[index].x = clamp(drag.ox + dx, 8, 92)
        positions[index].y = clamp(drag.oy + dy, 10, 90)
        placeNodes()
      })
      const finish = (event) => {
        if (!drag || drag.index !== index) return
        const moved = drag.moved
        drag = null
        node.classList.remove('is-dragging')
        if (node.hasPointerCapture(event.pointerId)) node.releasePointerCapture(event.pointerId)
        if (!moved) select(index)
      }
      node.addEventListener('pointerup', finish)
      node.addEventListener('pointercancel', finish)
      node.addEventListener('click', (event) => {
        if (event.detail === 0) select(index)
      })
    })

    viewport.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return
      if (event.target.closest('.cap-node, .cap-inspector, .cap-toolbar')) return
      viewport.setPointerCapture(event.pointerId)
      viewport.classList.add('is-panning')
      panning = { x: event.clientX, y: event.clientY, ox: pan.x, oy: pan.y }
    })
    viewport.addEventListener('pointermove', (event) => {
      if (!panning) return
      pan = { x: panning.ox + (event.clientX - panning.x), y: panning.oy + (event.clientY - panning.y) }
      applyTransform()
    })
    const endPan = (event) => {
      if (!panning) return
      if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId)
      viewport.classList.remove('is-panning')
      panning = null
    }
    viewport.addEventListener('pointerup', endPan)
    viewport.addEventListener('pointercancel', endPan)

    viewport.addEventListener('wheel', (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      zoom = clamp(zoom + (event.deltaY < 0 ? 0.1 : -0.1), 0.8, 1.4)
      applyTransform()
    }, { passive: false })

    if (zoomIn) zoomIn.addEventListener('click', () => { zoom = clamp(zoom + 0.1, 0.8, 1.4); applyTransform() })
    if (zoomOut) zoomOut.addEventListener('click', () => { zoom = clamp(zoom - 0.1, 0.8, 1.4); applyTransform() })
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        positions.forEach((point, i) => { point.x = home[i].x; point.y = home[i].y })
        zoom = 1
        pan = { x: 0, y: 0 }
        applyTransform()
        placeNodes()
        select(0)
      })
    }

    placeNodes()
    applyTransform()
    select(0)
  }

  /* ── 工作流：步骤切换、自动巡游、三个迷你演示 ── */
  const initFlow = () => {
    const root = $('[data-flow]')
    if (!root) return
    const steps = $$('[data-flow-step]', root)
    const demos = $$('[data-flow-demo]', root)
    const command = $('[data-flow-command]', root)
    const counter = $('[data-flow-count]', root)
    const hint = $('[data-flow-hint]', root)
    const COMMANDS = ['canvas_open', 'canvas_upsert_page', 'canvas_comments', '画布顶栏 · 导出']
    let active = 0
    let manual = reducedMotion
    let hovering = false
    let timer = null

    const restartAnimation = (demo) => {
      demo.classList.remove('is-run')
      void demo.offsetWidth
      demo.classList.add('is-run')
    }

    const updateHint = () => {
      if (!hint) return
      hint.textContent = manual ? '已接管 · 点步骤切换，点「重播」再看一遍' : '自动巡游中 · 点按任一步接管'
    }

    const stopAuto = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }

    const startAuto = () => {
      stopAuto()
      if (manual || hovering || reducedMotion) return
      timer = window.setInterval(() => setActive((active + 1) % steps.length), 4500)
    }

    const setActive = (index, rerun = false) => {
      if (index === active && !rerun) return
      active = index
      steps.forEach((button, i) => {
        if (i === index) button.setAttribute('aria-current', 'step')
        else button.removeAttribute('aria-current')
      })
      demos.forEach((demo, i) => {
        demo.hidden = i !== index
        if (i !== 1) demo.classList.remove('is-run')
      })
      if (command) command.textContent = COMMANDS[index]
      if (counter) counter.textContent = `${String(index + 1).padStart(2, '0')} / 04`
      if (index === 1) restartAnimation(demos[1])
      updateHint()
    }

    steps.forEach((button, index) => {
      button.addEventListener('click', () => {
        manual = true
        stopAuto()
        setActive(index, index === active)
      })
      button.addEventListener('keydown', (event) => {
        const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }
        const delta = keys[event.key]
        if (!delta) return
        event.preventDefault()
        const next = (index + delta + steps.length) % steps.length
        manual = true
        stopAuto()
        setActive(next)
        steps[next].focus()
      })
    })

    const replay = $('[data-flow-replay]', root)
    if (replay) {
      replay.addEventListener('click', () => {
        manual = true
        stopAuto()
        setActive(active, true)
      })
    }

    root.addEventListener('mouseenter', () => { hovering = true; stopAuto(); updateHint() })
    root.addEventListener('mouseleave', () => { hovering = false; startAuto(); updateHint() })

    /* 01 可拖动的迷你画布 */
    const mini = $('[data-mini-canvas]', root)
    if (mini) {
      const miniNodes = $$('[data-mini-node]', mini)
      const wires = $$('[data-mini-wire]', mini)
      const WIRES = [[0, 1], [1, 2], [0, 2]]
      const home = miniNodes.map((node) => ({ x: Number(node.dataset.x), y: Number(node.dataset.y) }))
      const positions = home.map((point) => ({ ...point }))
      let miniDrag = null

      const place = () => {
        miniNodes.forEach((node, i) => {
          node.style.left = `${positions[i].x}%`
          node.style.top = `${positions[i].y}%`
        })
        wires.forEach((line, i) => {
          const [a, b] = WIRES[i]
          line.setAttribute('x1', String(positions[a].x))
          line.setAttribute('y1', String(positions[a].y))
          line.setAttribute('x2', String(positions[b].x))
          line.setAttribute('y2', String(positions[b].y))
        })
      }

      miniNodes.forEach((node, index) => {
        node.addEventListener('pointerdown', (event) => {
          if (event.pointerType !== 'mouse' || event.button !== 0) return
          event.stopPropagation()
          node.setPointerCapture(event.pointerId)
          miniDrag = { index, startX: event.clientX, startY: event.clientY, ox: positions[index].x, oy: positions[index].y }
        })
        node.addEventListener('pointermove', (event) => {
          if (!miniDrag || miniDrag.index !== index) return
          const rect = mini.getBoundingClientRect()
          positions[index].x = clamp(miniDrag.ox + ((event.clientX - miniDrag.startX) / rect.width) * 100, 10, 90)
          positions[index].y = clamp(miniDrag.oy + ((event.clientY - miniDrag.startY) / rect.height) * 100, 12, 88)
          place()
        })
        const end = (event) => {
          if (!miniDrag) return
          if (node.hasPointerCapture(event.pointerId)) node.releasePointerCapture(event.pointerId)
          miniDrag = null
        }
        node.addEventListener('pointerup', end)
        node.addEventListener('pointercancel', end)
      })

      const miniReset = $('[data-mini-reset]', mini)
      if (miniReset) {
        miniReset.addEventListener('click', () => {
          positions.forEach((point, i) => { point.x = home[i].x; point.y = home[i].y })
          place()
        })
      }
      place()
    }

    /* 03 批注销账 */
    const pins = $$('[data-flow-pin]', root)
    const pinCount = $('[data-pin-count]', root)
    const renderPins = () => {
      const done = pins.filter((pin) => pin.classList.contains('is-done')).length
      if (pinCount) pinCount.textContent = String(done)
      pins.forEach((pin, index) => {
        pin.innerHTML = pin.classList.contains('is-done') ? checkIcon : String(index + 1)
        pin.setAttribute('aria-pressed', String(pin.classList.contains('is-done')))
        pin.setAttribute('aria-label', pin.classList.contains('is-done') ? `批注 ${index + 1} 已解决` : `批注 ${index + 1}，点按标记已解决`)
      })
    }
    pins.forEach((pin) => {
      pin.addEventListener('click', () => {
        manual = true
        stopAuto()
        pin.classList.toggle('is-done')
        renderPins()
      })
    })
    const pinReset = $('[data-pin-reset]', root)
    if (pinReset) {
      pinReset.addEventListener('click', () => {
        pins.forEach((pin) => pin.classList.remove('is-done'))
        renderPins()
      })
    }
    renderPins()

    updateHint()
    startAuto()
  }

  /* ── 设计系统样张：色彩 / 字体 / 组件 ── */
  const initSpecimen = () => {
    const root = $('[data-specimen]')
    if (!root) return
    const tabs = $$('[data-spec-tab]', root)
    const panels = $$('[data-spec-panel]', root)
    const activate = (id) => {
      tabs.forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.specTab === id)))
      panels.forEach((panel) => { panel.hidden = panel.dataset.specPanel !== id })
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(tab.dataset.specTab))
      tab.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
        event.preventDefault()
        const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
        activate(tabs[next].dataset.specTab)
        tabs[next].focus()
      })
    })
  }

  /* ── Design CI：检查项、修复对比、门禁计数 ── */
  const initDesignCi = () => {
    const root = $('[data-dc]')
    if (!root) return
    const CHECKS = [
      {
        id: 'contract',
        action: 'contract',
        pins: [{ x: 76, y: 52 }, { x: 27, y: 88 }],
        issues: [
          { sev: 'warning', rule: 'token', msg: '裸色值 #3b82f6（应使用 var(--ts-color-action-primary)）' },
          { sev: 'warning', rule: 'spacing', msg: '间距 13px 不在尺度上（最近档 12px）' }
        ],
        fixedNote: '全部取色与间距均来自当前设计系统。'
      },
      {
        id: 'a11y',
        action: 'a11y',
        pins: [{ x: 40, y: 60 }, { x: 79, y: 74 }, { x: 62, y: 74 }],
        issues: [
          { sev: 'error', rule: 'contrast', msg: '对比度 2.83 低于 4.5（文字 13px / 400）' },
          { sev: 'error', rule: 'label', msg: '表单控件没有关联标签（label / aria-label / aria-labelledby）' },
          { sev: 'warning', rule: 'target-size', msg: '点击目标 18×18px 小于 24px' }
        ],
        fixedNote: '对比度 7.4:1、控件均有标签、目标尺寸达标。'
      },
      {
        id: 'visual',
        action: 'baseline / visual',
        pins: [{ x: 74, y: 40 }],
        issues: [
          { sev: 'warning', rule: 'visual', msg: '1 页偏离 2.4%（基线 2026-11-07）' },
          { sev: 'info', rule: 'visual', msg: '变化区域：右侧插图下移 6px' }
        ],
        fixedNote: '与基线逐像素一致，偏离 0.00%。'
      },
      {
        id: 'drift',
        action: 'drift',
        pins: [{ x: 74, y: 30 }, { x: 74, y: 46 }],
        issues: [
          { sev: 'warning', rule: 'drift', msg: '越界 2 项：--ts-space-7、--ts-color-brand-999' },
          { sev: 'info', rule: 'drift', msg: '未使用 5 项（不算错误，快照会跟踪）' }
        ],
        fixedNote: '越界与未使用均已清零。'
      }
    ]

    const items = $$('[data-dc-check]', root)
    const before = $('[data-dc-before]', root)
    const lead = $('[data-dc-lead]', root)
    const input = $('[data-dc-input]', root)
    const art = $('[data-dc-art]', root)
    const swatch = $('[data-dc-swatch]', root)
    const pins = $$('[data-dc-pin]', root)
    const pass = $('[data-dc-pass]', root)
    const log = $('[data-dc-log]', root)
    const actionLabel = $('[data-dc-action]', root)
    const gate = $('[data-dc-gate]', root)
    const gateLabel = $('[data-dc-gate-label]', root)
    const errorCount = $('[data-dc-error]', root)
    const warningCount = $('[data-dc-warning]', root)
    const infoCount = $('[data-dc-info]', root)
    const totalCount = $('[data-dc-total]', root)
    const fixed = new Set()
    let active = 0
    let repairing = false
    let manual = false
    let timer = null
    let started = false

    const current = () => CHECKS[active]
    const isFixed = (id) => fixed.has(id)
    const showingIssues = () => !isFixed(current().id) || repairing

    const render = () => {
      const check = current()
      const issuesShown = showingIssues()

      items.forEach((item, index) => {
        const id = CHECKS[index].id
        item.classList.toggle('is-active', index === active)
        item.classList.toggle('is-fixed', isFixed(id) && !(index === active && repairing))
        if (index === active) item.setAttribute('aria-current', 'step')
        else item.removeAttribute('aria-current')
        const state = $(`[data-dc-state="${index}"]`, root)
        if (state) {
          state.innerHTML = isFixed(id) && !(index === active && repairing) ? checkIcon : String(CHECKS[index].issues.length)
        }
      })

      if (actionLabel) actionLabel.textContent = check.action

      if (before) {
        before.classList.toggle('is-clean', !issuesShown)
        before.classList.toggle('is-bad-contrast', check.id === 'a11y' && issuesShown)
      }
      if (lead) lead.classList.toggle('is-bad-contrast', check.id === 'a11y' && issuesShown)
      if (input) input.classList.toggle('is-tiny', check.id === 'a11y' && issuesShown)
      if (art) art.classList.toggle('is-shifted', check.id === 'visual' && issuesShown)
      if (swatch) swatch.classList.toggle('is-raw', check.id === 'contract' && issuesShown)

      pins.forEach((pin, index) => {
        const point = check.pins[index]
        if (!point) {
          pin.hidden = true
          return
        }
        pin.hidden = false
        pin.style.left = `${point.x}%`
        pin.style.top = `${point.y}%`
        pin.textContent = String(index + 1)
        pin.classList.toggle('is-cleared', !issuesShown)
      })
      if (pass) pass.classList.toggle('is-shown', !issuesShown)

      if (log) {
        log.innerHTML = issuesShown
          ? check.issues.map((issue) => `<p class="dc-line"><span class="dc-sev dc-sev--${issue.sev}">${issue.sev}</span><span class="dc-rule">${issue.rule}</span><span class="dc-msg">${issue.msg}</span></p>`).join('')
          : `<p class="dc-line dc-line--ok"><span class="dc-sev dc-sev--ok">pass</span><span class="dc-msg">${check.fixedNote}</span></p>`
      }

      const counts = { error: 0, warning: 0, info: 0 }
      CHECKS.forEach((entry) => {
        if (isFixed(entry.id)) return
        entry.issues.forEach((issue) => { counts[issue.sev] += 1 })
      })
      const total = counts.error + counts.warning + counts.info
      if (errorCount) errorCount.textContent = String(counts.error)
      if (warningCount) warningCount.textContent = String(counts.warning)
      if (infoCount) infoCount.textContent = String(counts.info)
      if (totalCount) totalCount.textContent = `${total} 项待处理`
      if (gate) gate.classList.toggle('is-pass', total === 0)
      if (gateLabel) gateLabel.textContent = total === 0 ? '门禁通过' : '门禁未通过'
    }

    const stopAuto = () => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
    }

    const stepAuto = () => {
      if (manual) return
      const id = current().id
      if (!isFixed(id)) {
        fixed.add(id)
        render()
        timer = window.setTimeout(stepAuto, 1800)
        return
      }
      const next = (active + 1) % CHECKS.length
      if (next === 0) {
        timer = window.setTimeout(() => {
          if (manual) return
          fixed.clear()
          active = 0
          render()
          timer = window.setTimeout(stepAuto, 1400)
        }, 2200)
        return
      }
      active = next
      render()
      timer = window.setTimeout(stepAuto, 1800)
    }

    const startAuto = () => {
      if (started || manual || reducedMotion) return
      started = true
      stopAuto()
      timer = window.setTimeout(stepAuto, 1400)
    }

    items.forEach((item, index) => {
      item.addEventListener('click', () => {
        manual = true
        repairing = false
        stopAuto()
        active = index
        render()
      })
    })

    const replay = $('[data-dc-replay]', root)
    if (replay) {
      replay.addEventListener('click', () => {
        manual = true
        stopAuto()
        const id = current().id
        fixed.delete(id)
        repairing = true
        render()
        window.setTimeout(() => {
          fixed.add(id)
          repairing = false
          render()
        }, 1500)
      })
    }

    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) startAuto()
          else stopAuto()
        }
      }, { threshold: 0.25 })
      observer.observe(root)
    } else {
      startAuto()
    }

    render()
  }

  /* ── 复制命令 ── */
  const initCopy = () => {
    for (const button of $$('[data-copy]')) {
      const label = button.getAttribute('aria-label') || '复制'
      button.addEventListener('click', async () => {
        const text = button.dataset.copy || ''
        let copied = false
        try {
          await navigator.clipboard.writeText(text)
          copied = true
        } catch (error) {
          const textarea = document.createElement('textarea')
          textarea.value = text
          textarea.setAttribute('readonly', '')
          textarea.style.position = 'fixed'
          textarea.style.opacity = '0'
          document.body.appendChild(textarea)
          textarea.select()
          try { copied = document.execCommand('copy') } catch (fallbackError) { copied = false }
          textarea.remove()
        }
        if (!copied) return
        button.classList.add('is-done')
        button.setAttribute('aria-label', '已复制')
        button.innerHTML = checkIcon
        window.setTimeout(() => {
          button.classList.remove('is-done')
          button.setAttribute('aria-label', label)
          button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-copy" /></svg>'
        }, 1600)
      })
    }
  }

  /* ── FAQ：同时只展开一项 ── */
  const initFaq = () => {
    const items = $$('.faq-item')
    items.forEach((item) => {
      // details 的 toggle 事件是异步派发的，点击时同步关掉其他项，
      // 避免快速点击或断言时出现两个面板同时展开。
      const summary = $('summary', item)
      if (summary) {
        summary.addEventListener('click', () => {
          if (item.open) return
          items.forEach((other) => { if (other !== item) other.open = false })
        })
      }
      item.addEventListener('toggle', () => {
        if (!item.open) return
        items.forEach((other) => { if (other !== item) other.open = false })
      })
    })
  }

  initCapCanvas()
  initFlow()
  initSpecimen()
  initDesignCi()
  initCopy()
  initFaq()
})()
