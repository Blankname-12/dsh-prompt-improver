#!/usr/bin/env node
/**
 * Build a DSH plugin index (format 1) for one package.
 *
 * Reads the local package manifest and locale files, asks the npm registry for
 * every published version, and writes `index.json` plus an `icons/` directory
 * that can be uploaded to any static host as-is.
 *
 * Documented format:
 * https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market
 *
 * Usage:
 *   node tools/build-index.mjs [--dir <package dir>] [--out <output dir>]
 *                              [--title <index title>] [--author <name>]
 *                              [--check]
 *
 * `--check` validates an existing <out>/index.json instead of writing one.
 */

import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REGISTRY = 'https://registry.npmjs.org/'
const MAX_INLINE_ICON_BYTES = 32 * 1024

/** Parse `--flag value` pairs. */
function parseArgs(argv) {
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const out = { dir: packageRoot, out: null, title: null, author: null, check: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--check') out.check = true
    else if (arg === '--dir') out.dir = resolve(argv[++i])
    else if (arg === '--out') out.out = resolve(argv[++i])
    else if (arg === '--title') out.title = argv[++i]
    else if (arg === '--author') out.author = argv[++i]
    else if (arg === '--help' || arg === '-h') out.help = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  return out
}

/** Read one JSON file, or undefined when it is absent. */
async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined
    throw error
  }
}

/** Localized meta fields: locale/en.json then locale/zh.json. */
async function readMeta(dir) {
  const meta = { title: {}, description: {} }
  for (const language of ['en', 'zh']) {
    const locale = await readJson(join(dir, 'locale', `${language}.json`))
    const block = locale && locale.meta
    if (!block) continue
    if (typeof block.title === 'string' && block.title.length > 0) meta.title[language] = block.title
    if (typeof block.description === 'string' && block.description.length > 0) meta.description[language] = block.description
  }
  return meta
}

/** LocalizedText must be a string or an object that includes `en`. */
function localized(value, fallback) {
  if (value && typeof value.en === 'string' && value.en.length > 0) {
    return Object.keys(value).length > 1 ? value : value.en
  }
  return fallback
}

/** Fetch the registry document for one package, or null when it is unpublished. */
async function fetchRegistry(name) {
  const url = `${REGISTRY}${name.startsWith('@') ? '%40' + name.slice(1) : name}`
  const response = await fetch(url, { headers: { accept: 'application/json' } })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`registry ${url} -> HTTP ${response.status}`)
  return response.json()
}

/** Unix seconds from an ISO publish time. */
function toSeconds(iso) {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
}

/** Compare two SemVer strings, newest first (prereleases sort below their release). */
function compareVersions(a, b) {
  const split = v => v.split('-')
  const [coreA, preA] = split(a)
  const [coreB, preB] = split(b)
  const numA = coreA.split('.').map(Number)
  const numB = coreB.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    if (numA[i] !== numB[i]) return numB[i] - numA[i]
  }
  if (preA === undefined && preB === undefined) return 0
  if (preA === undefined) return -1
  if (preB === undefined) return 1
  return preA.localeCompare(preB)
}

/** Version entries from a registry document: published, public, bundle-declaring. */
function collectVersions(document) {
  const versions = []
  const times = document.time ?? {}
  for (const [version, manifest] of Object.entries(document.versions ?? {})) {
    if (!manifest || typeof manifest !== 'object') continue
    if (manifest.deprecated !== undefined) continue
    if (manifest.private === true) continue
    if (!manifest.dsh || !manifest.dsh.bundle || typeof manifest.dsh.bundle.patch !== 'string') continue
    const published = toSeconds(times[version] ?? '')
    if (published === null) continue
    const entry = { version, publishTimestamp: published, source: { type: 'npm' } }
    const range = manifest.engines && manifest.engines.dsh
    if (typeof range === 'string' && range.length > 0) entry.engines = { dsh: range }
    versions.push(entry)
  }
  return versions.sort((left, right) => compareVersions(left.version, right.version))
}

/** Reject an index that would be refused by DSH, with the offending path. */
function validate(index) {
  const problems = []
  const isLocalized = value => typeof value === 'string'
    || (value !== null && typeof value === 'object' && typeof value.en === 'string' && value.en.length > 0)

  if (index.format !== 1) problems.push('format must be 1')
  if (!isLocalized(index.title)) problems.push('title must be LocalizedText including en')
  if (!Array.isArray(index.plugins) || index.plugins.length === 0) problems.push('plugins must be a non-empty array')

  const names = new Set()
  for (const [pluginIndex, plugin] of (index.plugins ?? []).entries()) {
    const at = `plugins[${pluginIndex}]`
    if (typeof plugin.name !== 'string' || plugin.name.length === 0) { problems.push(`${at}.name is required`); continue }
    if (names.has(plugin.name)) problems.push(`${at}.name duplicated: ${plugin.name}`)
    names.add(plugin.name)
    for (const field of ['title', 'description']) {
      if (plugin[field] !== undefined && !isLocalized(plugin[field])) problems.push(`${at}.${field} must be LocalizedText`)
    }
    if (plugin.homepage !== undefined && !/^https?:\/\//.test(String(plugin.homepage))) problems.push(`${at}.homepage must be http(s) URL`)
    if (plugin.repository !== undefined && typeof plugin.repository.url !== 'string') problems.push(`${at}.repository.url is required`)
    if (!Array.isArray(plugin.versions) || plugin.versions.length === 0) { problems.push(`${at}.versions must be non-empty`); continue }
    const seen = new Set()
    for (const [versionIndex, version] of plugin.versions.entries()) {
      const where = `${at}.versions[${versionIndex}]`
      if (typeof version.version !== 'string' || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version.version)) problems.push(`${where}.version must be SemVer`)
      if (seen.has(version.version)) problems.push(`${where}.version duplicated: ${version.version}`)
      seen.add(version.version)
      if (!Number.isInteger(version.publishTimestamp) || version.publishTimestamp <= 0) problems.push(`${where}.publishTimestamp must be unix seconds`)
      const source = version.source
      if (!source || (source.type !== 'npm' && source.type !== 'git')) problems.push(`${where}.source.type must be npm or git`)
      else if (source.type === 'git') {
        if (typeof source.url !== 'string' || !/^https:\/\//.test(source.url)) problems.push(`${where}.source.url must be https`)
        if (typeof source.commit !== 'string' || !/^[0-9a-f]{40}$/.test(source.commit)) problems.push(`${where}.source.commit must be a 40-char SHA`)
      }
      if (version.engines !== undefined && typeof version.engines.dsh !== 'string') problems.push(`${where}.engines.dsh must be a string`)
    }
  }
  return problems
}

/** Build the index document for one package directory. */
async function build(options) {
  const dir = options.dir
  const manifest = await readJson(join(dir, 'package.json'))
  if (!manifest) throw new Error(`no package.json in ${dir}`)
  if (typeof manifest.name !== 'string' || manifest.name.length === 0) throw new Error('package.json has no name')
  if (manifest.private === true) throw new Error('package.json is private; the registry and the official generator skip private packages')

  const registry = await fetchRegistry(manifest.name)
  if (registry === null) {
    throw new Error(`${manifest.name} is not on the npm registry yet — publish it first, then rerun this script`)
  }

  const meta = await readMeta(dir)
  const fallbackDescription = typeof manifest.description === 'string' ? manifest.description : manifest.name
  const versions = collectVersions(registry)
  if (versions.length === 0) throw new Error(`${manifest.name} has no published version declaring dsh.bundle.patch`)

  const latest = registry.versions?.[registry['dist-tags']?.latest] ?? {}
  const repositoryUrl = (() => {
    const url = manifest.repository && typeof manifest.repository === 'object' ? manifest.repository.url : manifest.repository
    if (typeof url === 'string' && url.length > 0) return url.replace(/^git\+/, '').replace(/\.git$/, '')
    if (typeof (latest.repository && latest.repository.url) === 'string') return String(latest.repository.url).replace(/^git\+/, '').replace(/\.git$/, '')
    return undefined
  })()
  const homepage = typeof manifest.homepage === 'string' && manifest.homepage.length > 0
    ? manifest.homepage
    : repositoryUrl === undefined ? undefined : `${repositoryUrl}#readme`

  const plugin = {
    name: manifest.name,
    title: localized(meta.title, manifest.name),
    description: localized(meta.description, fallbackDescription),
    versions,
  }
  const author = options.author
    ?? (typeof manifest.author === 'string' ? manifest.author : manifest.author && typeof manifest.author.name === 'string' ? manifest.author.name : undefined)
  if (author !== undefined) plugin.author = author
  if (homepage !== undefined) plugin.homepage = homepage
  if (repositoryUrl !== undefined) plugin.repository = { url: repositoryUrl }

  const outDir = options.out ?? join(dir, 'site')
  await mkdir(outDir, { recursive: true })
  const iconPath = manifest.icon
    ?? (manifest.exports && typeof manifest.exports['./icon'] === 'string' ? manifest.exports['./icon'] : undefined)
  if (typeof iconPath === 'string') {
    const source = join(dir, iconPath.replace(/^\.\//, ''))
    if (existsSync(source)) {
      const bytes = (await readFile(source)).length
      if (bytes <= MAX_INLINE_ICON_BYTES) {
        await mkdir(join(outDir, 'icons'), { recursive: true })
        const fileName = `${manifest.name.replace(/^@/, '').replace(/[/\\]/g, '__')}${iconPath.slice(iconPath.lastIndexOf('.'))}`
        await copyFile(source, join(outDir, 'icons', fileName))
        plugin.icon = `icons/${fileName}`
      }
    }
  }

  const index = {
    format: 1,
    title: options.title === null ? { en: `${manifest.name} index`, zh: `${manifest.name} 索引` } : { en: options.title },
    plugins: [plugin],
  }

  const problems = validate(index)
  if (problems.length > 0) throw new Error(`generated index is invalid:\n  ${problems.join('\n  ')}`)
  await writeFile(join(outDir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8')
  return { outDir, index }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log('node tools/build-index.mjs [--dir <pkg>] [--out <dir>] [--title <t>] [--author <a>] [--check]')
    return
  }

  if (options.check) {
    const target = join(options.out ?? join(options.dir, 'site'), 'index.json')
    const index = await readJson(target)
    if (!index) throw new Error(`no index at ${target}`)
    const problems = validate(index)
    if (problems.length > 0) {
      console.error(`invalid: ${target}`)
      for (const problem of problems) console.error(`  - ${problem}`)
      process.exitCode = 1
      return
    }
    console.log(`valid: ${target} (${index.plugins.length} plugin(s))`)
    return
  }

  const { outDir, index } = await build(options)
  const plugin = index.plugins[0]
  console.log(`wrote ${join(outDir, 'index.json')}`)
  console.log(`  plugin   ${plugin.name}`)
  console.log(`  versions ${plugin.versions.length} (newest ${plugin.versions[0].version})`)
  console.log(`  icon     ${plugin.icon ?? '(none)'}`)
}

main().catch(error => {
  console.error(`build-index: ${error.message}`)
  process.exitCode = 1
})
