/**
 * 把 design-systems/ 源数据编译到 dist/design/。
 *
 * 产物是确定性的：固定键序、LF 换行、不写时间戳，保证 CI 的
 * `git diff --exit-code -- dist` 在任意平台上结果一致。
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, relative, resolve, sep } from 'node:path'
import { buildManifest, tokensToCss } from './design/design-tokens.mjs'
import { buildPrototypeLibrary } from './build-prototypes.mjs'
import { validateArtStyles } from './design/art-validate.mjs'
import {
  auditForbidden,
  validateComponents,
  validateStateContract,
  validateConsistency,
  validateIcons,
  validateMotions,
  validateInteractionA11y,
  validateInteractions,
  validateReducedMotionPolicy,
  validateRubric,
  validateTemplateHtml,
  validateTemplates,
  validateTokens,
} from './design/design-validate.mjs'

const CORE_NAMES = [
  'search', 'home', 'menu', 'x', 'plus', 'check', 'user', 'settings', 'bell', 'mail',
  'calendar', 'clock', 'trash', 'edit', 'copy', 'download', 'upload', 'link', 'lock',
  'eye', 'file', 'folder', 'image', 'chart-bar', 'chart-line', 'table', 'grid', 'list',
  'layers', 'filter', 'refresh', 'play', 'pause', 'star', 'heart', 'bookmark', 'tag',
  'globe', 'info', 'alert-triangle', 'alert-circle', 'check-circle', 'code', 'terminal',
  'database', 'server', 'credit-card', 'shopping-cart',
]

function readJson(file, label) {
  if (!existsSync(file)) throw new Error(`缺少文件：${label}（${file}）`)
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new Error(`${label} 不是合法 JSON：${err.message}`)
  }
}

function writeJson(file, value) {
  mkdirSync(resolve(file, '..'), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8')
}

function writeText(file, text) {
  mkdirSync(resolve(file, '..'), { recursive: true })
  writeFileSync(file, text.replace(/\r\n/g, '\n'), 'utf8')
}

/**
 * 内容寻址共享资产：跨风格逐字节相同的文件只写一份 dist/design/shared/<sha16>/<name>。
 * 返回相对风格目录的引用（统一 `/` 分隔），运行时由 src/designAssets.ts 解析。
 */
const sharedIndexMemo = new Map()

function publishShared(outRoot, name, text) {
  const normalized = text.replace(/\r\n/g, '\n')
  const digest = createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16)
  const key = digest + '/' + name
  if (!sharedIndexMemo.has(key)) {
    writeText(join(outRoot, 'shared', digest, name), normalized)
    sharedIndexMemo.set(key, true)
  }
  return '../../shared/' + key
}

/** 校验 index.json 与各 meta.json 的一致性。 */
function checkIndex(index, metas, errors) {
  const byId = new Map(metas.map((m) => [m.id, m]))
  for (const entry of index.styles ?? []) {
    const meta = byId.get(entry.id)
    if (!meta) {
      errors.push(`index.json 里的 ${entry.id} 没有对应的 styles/<id>/meta.json`)
      continue
    }
    for (const key of ['name', 'tagline', 'description']) {
      if (entry[key] !== meta[key]) errors.push(`index.json 与 ${entry.id}/meta.json 的 ${key} 不一致`)
    }
    if (JSON.stringify(entry.tags) !== JSON.stringify(meta.tags)) errors.push(`index.json 与 ${entry.id}/meta.json 的 tags 不一致`)
    if (JSON.stringify(entry.swatches) !== JSON.stringify(meta.swatches)) {
      errors.push(`index.json 与 ${entry.id}/meta.json 的 swatches 不一致`)
    }
  }
  for (const meta of metas) {
    if (!(index.styles ?? []).some((s) => s.id === meta.id)) errors.push(`styles/${meta.id} 未在 index.json 中登记`)
  }
}

export function buildDesignSystems({ root, dist }) {
  const sourceDir = resolve(root, 'design-systems')
  if (sourceDir.split(/[\\/]/).includes('.claude')) throw new Error('设计系统源不得位于 .claude/ 下')

  const errors = []
  const warnings = []

  const index = readJson(join(sourceDir, 'index.json'), 'design-systems/index.json')
  if (index.schemaVersion !== 1) errors.push('index.schemaVersion 必须是 1')
  if (!index.notice) errors.push('index.notice 缺失')

  const stylesRoot = join(sourceDir, 'styles')
  const styleIds = (index.styles ?? []).map((s) => s.id)
  if (styleIds.length === 0) errors.push('index.json 没有登记任何风格')
  for (const id of styleIds) {
    if (!existsSync(join(stylesRoot, id))) errors.push(`styles/${id} 目录不存在`)
  }
  const onDisk = existsSync(stylesRoot)
    ? readdirSync(stylesRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    : []
  for (const dir of onDisk) {
    if (!styleIds.includes(dir)) errors.push(`styles/${dir} 未在 index.json 中登记（会被忽略）`)
  }

  const componentsDoc = readJson(join(sourceDir, 'components', 'components.json'), 'components.json')
  const componentsCss = readFileSync(join(sourceDir, 'components', 'components.css'), 'utf8').replace(/\r\n/g, '\n')
  const iconsDoc = readJson(join(sourceDir, 'icons', 'core.json'), 'icons/core.json')
  const interactionsDoc = readJson(join(sourceDir, 'interactions', 'interactions.json'), 'interactions.json')
  const bindingsDoc = readJson(join(sourceDir, 'interactions', 'bindings.json'), 'bindings.json')
  const bindingAttrs = new Set()
  if (bindingsDoc.schemaVersion !== 1 || !Array.isArray(bindingsDoc.bindings)) throw new Error('bindings.json 契约无效')
  for (const binding of bindingsDoc.bindings) {
    if (!/^[a-z][a-z0-9-]*$/.test(binding.id) || typeof binding.behavior !== 'string' || !binding.behavior) throw new Error('绑定元数据无效')
    for (const attr of [binding.rootAttr, ...(binding.attributes ?? [])]) {
      if (!/^data-ts-[a-z][a-z0-9-]*$/.test(attr) || bindingAttrs.has(attr)) throw new Error('绑定属性无效或重复：' + attr)
      bindingAttrs.add(attr)
    }
  }
  interactionsDoc.bindings = bindingsDoc.bindings
  const interactionsCss = readFileSync(join(sourceDir, 'interactions', 'interactions.css'), 'utf8').replace(/\r\n/g, '\n')
  const interactionsJs = readFileSync(join(sourceDir, 'interactions', 'interactions.js'), 'utf8').replace(/\r\n/g, '\n')
  const motionsDoc = readJson(join(sourceDir, 'motions', 'motions.json'), 'motions/motions.json')
  const motionsCss = readFileSync(join(sourceDir, 'motions', 'motions.css'), 'utf8').replace(/\r\n/g, '\n')
  const motionsJs = readFileSync(join(sourceDir, 'motions', 'motions.js'), 'utf8').replace(/\r\n/g, '\n')
  const rubricDoc = readJson(join(sourceDir, 'rubrics', 'ux-review.json'), 'rubrics/ux-review.json')
  validateRubric(rubricDoc, errors)
  const templatesDoc = readJson(join(sourceDir, 'templates', 'templates.json'), 'templates.json')
  const templateBodies = new Map()
  for (const template of templatesDoc.templates ?? []) {
    const file = join(sourceDir, template.file)
    if (!existsSync(file)) {
      errors.push(`模板文件不存在：${template.file}`)
      continue
    }
    templateBodies.set(template.id, readFileSync(file, 'utf8').replace(/\r\n/g, '\n'))
  }

  const metas = []
  const output = []

  // 组件与图标只校验一次：它们不随风格变化，类名集合是全局契约。
  // 变量集合用第一套风格做代表——跨风格一致性在后面统一校验。
  const iconNames = validateIcons(iconsDoc, CORE_NAMES, errors, warnings)
  const componentCatalog = new Set((componentsDoc.components ?? []).map((c) => c.id))
  const firstId = styleIds[0]
  let representativeManifest = { vars: [] }
  if (firstId && existsSync(join(stylesRoot, firstId, 'tokens.json'))) {
    try {
      const sample = readJson(join(stylesRoot, firstId, 'tokens.json'), `${firstId}/tokens.json`)
      representativeManifest = buildManifest(sample, { icons: iconNames, componentClasses: [] })
    } catch (err) {
      errors.push(`代表风格 manifest 生成失败：${err.message}`)
    }
  }
  const classSet = validateComponents(componentsDoc, componentsCss, representativeManifest, errors, warnings)
  validateStateContract(componentsDoc, componentsCss, errors)
  const componentClasses = [...classSet]

  // 交互库只在全局校验一次；它的类与组件类合并成同一份 ts-* 契约。
  // 先用「仅含组件类」的 manifest 校验交互，拿到 interactionClasses 后再并入最终 manifest。
  const interactionManifest = { vars: representativeManifest.vars ?? [], componentClasses }
  const interactionResult = validateInteractions(
    interactionsDoc,
    interactionsCss,
    interactionsJs,
    interactionManifest,
    errors,
    warnings,
  )
  // ARIA 契约必须与运行时一致；reduced-motion 策略必须统一。
  validateInteractionA11y(interactionsDoc, interactionsJs, errors)
  validateReducedMotionPolicy(interactionsCss, errors)
  const interactionClasses = interactionResult.ownClasses
  const interactionIds = interactionResult.ids

  // 动效库：与交互库独立校验。它的类并入同一份 ts-* 契约（模板可同时使用两者），
  // 但根属性、id 与运行时都各自独立，互不引用。
  const motionResult = validateMotions(
    motionsDoc,
    motionsCss,
    motionsJs,
    { vars: representativeManifest.vars ?? [], componentClasses },
    errors,
  )
  const motionClasses = motionResult.ownClasses
  const motionIds = motionResult.ids

  // 独立装饰风格库：只做纹理/构图/构件，全静态、必须带作用域；
  // 它不进入 token 风格的 manifest，也不改变 13 套 token 风格的同构约束。
  const artDir = join(sourceDir, 'art-styles')
  const artDoc = readJson(join(artDir, 'index.json'), 'art-styles/index.json')
  const artCssById = {}
  for (const entry of artDoc.artStyles ?? []) {
    const file = join(artDir, `${entry.id}.css`)
    if (!existsSync(file)) continue
    artCssById[entry.id] = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  }
  const artResult = validateArtStyles(artDoc, artCssById, representativeManifest, errors)
  // 目录里多出来的 CSS 必须登记，避免死文件被误认为生效。
  if (existsSync(artDir)) {
    for (const entry of readdirSync(artDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.css')) continue
      const id = entry.name.slice(0, -'.css'.length)
      if (!artResult.ids.includes(id)) errors.push(`art-styles/${entry.name} 未在 index.json 中登记（会被忽略）`)
    }
  }

  for (const id of styleIds) {
    const dir = join(stylesRoot, id)
    const meta = readJson(join(dir, 'meta.json'), `${id}/meta.json`)
    const tokens = readJson(join(dir, 'tokens.json'), `${id}/tokens.json`)
    metas.push(meta)

    const styleErrors = []
    validateTokens(tokens, id, styleErrors, warnings)
    if (meta.id !== id) styleErrors.push(`meta.id（${meta.id}）与目录名不一致`)
    auditForbidden(`${id}/meta.json`, JSON.stringify(meta), styleErrors)
    if (!meta.iconStyle || typeof meta.iconStyle.strokeWidth !== 'number') styleErrors.push(`${id}/meta.iconStyle.strokeWidth 缺失`)

    let manifest = null
    if (styleErrors.length === 0) {
      try {
        manifest = buildManifest(tokens, {
          icons: iconNames,
          componentClasses,
          interactionClasses: [...interactionClasses, ...motionClasses],
          interactionIds,
          motionClasses,
          motionIds,
        })
      } catch (err) {
        styleErrors.push(`manifest 生成失败：${err.message}`)
      }
    }

    const { templates } = validateTemplates(
      templatesDoc,
      join(sourceDir, 'templates'),
      classSet,
      iconNames,
      manifest,
      componentCatalog,
      styleErrors,
      new Set([...interactionClasses, ...motionClasses]),
    )
    const templateIds = templates.map((t) => t.id)
    for (const template of templates) {
      const body = templateBodies.get(template.id)
      if (body === undefined) continue
      validateTemplateHtml(
        `${id}/${template.file}`,
        body,
        template,
        classSet,
        new Set(iconNames),
        manifest ?? { vars: [] },
        componentCatalog,
        styleErrors,
        new Set([...interactionClasses, ...motionClasses]),
      )
    }

    errors.push(...styleErrors)
    if (styleErrors.length) continue

    output.push({
      id,
      meta,
      tokens,
      tokensCss: tokensToCss(tokens),
      manifest,
      iconsDoc,
      templates,
      templateBodies,
      componentClasses,
      templateIds,
      motionClasses,
      motionIds,
    })
  }

  checkIndex(index, metas, errors)
  if (errors.length === 0) validateConsistency(output, errors)

  if (errors.length > 0) {
    const message = ['设计系统校验失败：', ...errors.map((e) => `  - ${e}`)].join('\n')
    throw new Error(message)
  }
  if (warnings.length) for (const w of warnings) console.warn(`[design] 警告：${w}`)

  const outRoot = join(dist, 'design')
  const catalogStyles = []
  for (const style of output) {
    const outDir = join(outRoot, 'styles', style.id)
    writeJson(join(outDir, 'meta.json'), style.meta)
    writeText(join(outDir, 'tokens.css'), style.tokensCss)
    writeJson(join(outDir, 'tokens.manifest.json'), style.manifest)
    // 跨风格逐字节相同的资产按内容寻址只存一份，assets.json 记录相对引用。
    writeJson(join(outDir, 'icons.json'), {
      viewBox: style.iconsDoc.viewBox,
      stroke: style.meta.iconStyle,
      icons: style.iconsDoc.icons,
    })
    const templates = {}
    for (const template of style.templates) {
      const body = style.templateBodies.get(template.id)
      if (body === undefined) continue
      templates[template.id] = {
        name: template.name,
        description: template.description,
        device: template.device,
        components: template.components,
        icons: template.icons,
        html: body,
      }
    }
    const assets = {
      components: publishShared(outRoot, 'components.css', componentsCss),
      interactionsCss: publishShared(outRoot, 'interactions.css', interactionsCss),
      interactionsJs: publishShared(outRoot, 'interactions.js', interactionsJs),
      interactions: publishShared(outRoot, 'interactions.json', JSON.stringify(interactionsDoc, null, 2).replace(/\r\n/g, '\n') + '\n'),
      motionsCss: publishShared(outRoot, 'motions.css', motionsCss),
      motionsJs: publishShared(outRoot, 'motions.js', motionsJs),
      motions: publishShared(outRoot, 'motions.json', JSON.stringify(motionsDoc, null, 2).replace(/\r\n/g, '\n') + '\n'),
      templates: publishShared(outRoot, 'templates.json', JSON.stringify(templates, null, 2).replace(/\r\n/g, '\n') + '\n'),
      icons: 'icons.json',
      tokens: 'tokens.css',
      manifest: 'tokens.manifest.json',
    }
    writeJson(join(outDir, 'assets.json'), assets)

    catalogStyles.push({
      id: style.meta.id,
      name: style.meta.name,
      tagline: style.meta.tagline,
      description: style.meta.description,
      tags: style.meta.tags,
      swatches: style.meta.swatches,
      fonts: style.tokens.font.families,
      iconStyle: style.meta.iconStyle,
      counts: {
        icons: style.manifest.iconNames.length,
        components: (componentsDoc.components ?? []).length,
        templates: Object.keys(templates).length,
        interactions: (interactionsDoc.interactions ?? []).length,
        motions: (motionsDoc.motions ?? []).length,
      },
      templates: style.templates.map((t) => ({ id: t.id, name: t.name, device: t.device })),
      interactions: (interactionsDoc.interactions ?? []).map((it) => ({
        id: it.id,
        name: it.name,
        category: it.category,
        requiresScript: it.requiresScript,
      })),
      motions: (motionsDoc.motions ?? []).map((it) => ({
        id: it.id,
        name: it.name,
        category: it.category,
        requiresScript: it.requiresScript,
      })),
    })
  }

  // 评审量表与设计系统同生命周期：运行时只读 dist/design/rubrics/。
  writeJson(join(outRoot, 'rubrics', 'ux-review.json'), rubricDoc)

  // 独立装饰风格库：与 token 风格分开存放，不并入 dist/design/index.json，
  // 因此不会触发 13 套 token 风格的同构断言。
  writeJson(join(outRoot, 'art-styles', 'index.json'), artDoc)
  for (const [id, css] of Object.entries(artCssById)) writeText(join(outRoot, 'art-styles', `${id}.css`), css)

  // 组件契约（裁剪版）：只保留运行时判定状态覆盖需要的字段。
  // 不放 example/slots/variants——那些是给人看的，进包只会变大并暴露示例 HTML。
  // 放在 dist/design/components/（与 rubrics 同级），不进 shared/，避免触发共享资产的数量约束。
  writeJson(join(outRoot, 'components', 'contract.json'), {
    schemaVersion: 1,
    components: (componentsDoc.components ?? []).map((component) => ({
      id: component.id,
      base: component.base,
      classes: component.classes ?? [],
      states: component.states ?? [],
      stateAttrs: component.stateAttrs ?? [],
      /* 子 token 的属性清单（DESIGN.md 的 Components 节要用它决定每个组件写哪几项）。 */
      tokens: component.tokens ?? [],
    })),
  })

  writeJson(join(outRoot, 'index.json'), {
    schemaVersion: 1,
    notice: index.notice,
    styles: catalogStyles,
  })

  const originalLibrary = buildPrototypeLibrary(root, dist)
  return { styles: catalogStyles.length, ...originalLibrary }
}
