// The derived half of a pack: what a plugin's own `jelly` or plugin-contract v0 `capabilities` declaration
// says. This module only ever reads a checkout, and a checkout is wherever configuration says it is, never a
// guessed directory.

import { readFileSync, existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { sha256 } from "../util/canonical.mjs"
import { PACK_SCHEMA, packDigest, recomputeCounts, writeSnapshot, snapshotChecks } from "./snapshot.mjs"

/**
 * Where one plugin's checkout is, or null. `EVALS_REPO_<ID>` names one plugin; `EVALS_PLUGIN_ROOT`
 * names a directory holding `opencode-<id>` or `<id>-plugin` checkouts, or a single plugin checkout
 * whose `capabilities.plugin.name` matches `<id>`. No default: a missing checkout is `null`, and the
 * snapshot is what the tool uses.
 */
export function pluginRepo(id, env = process.env) {
  const perPlugin = env[`EVALS_REPO_${id.toUpperCase()}`]
  if (perPlugin) return perPlugin
  const root = env.EVALS_PLUGIN_ROOT
  if (!root) return null
  const opencodeDir = join(root, `opencode-${id}`)
  if (existsSync(join(opencodeDir, "package.json"))) return opencodeDir
  const contractDir = join(root, `${id}-plugin`)
  if (existsSync(join(contractDir, "package.json"))) return contractDir
  if (existsSync(join(root, "package.json"))) {
    try {
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
      if (pkg.capabilities?.plugin?.name === id) return root
    } catch {
      // ignore unreadable package.json
    }
  }
  return opencodeDir
}

export function repoAvailable(id, env = process.env) {
  const dir = pluginRepo(id, env)
  return Boolean(dir && existsSync(join(dir, "package.json")))
}

const classOf = (tool) => (tool.effect === "deny" ? "destructive" : tool.readOnly ? "read" : "write")

/** Parses YAML frontmatter fields, including folded (>, >-) and literal (|, |-) block scalars. */
export function parseFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(String(text ?? "").replace(/\r\n/g, "\n"))
  if (!match) return null
  const fields = {}
  const lines = match[1].split("\n")
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s/.test(line) || !line.trim()) continue
    const at = line.indexOf(":")
    if (at < 0) continue
    const key = line.slice(0, at).trim()
    const raw = line.slice(at + 1).trim()
    if (/^[>|][+-]?$/.test(raw)) {
      const folded = raw.startsWith(">")
      const block = []
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || lines[i + 1].trim() === "")) block.push(lines[++i])
      const nonEmpty = block.filter((l) => l.trim().length > 0)
      const indent = nonEmpty.length ? Math.min(...nonEmpty.map((l) => l.match(/^[ \t]*/)[0].length)) : 0
      const stripped = block.map((l) => (l.trim() === "" ? "" : l.slice(indent)))
      while (stripped.length && stripped[stripped.length - 1] === "") stripped.pop()
      while (stripped.length && stripped[0] === "") stripped.shift()
      if (folded) {
        const paragraphs = []
        let current = []
        for (const l of stripped) {
          if (l === "") {
            if (current.length) paragraphs.push(current.join(" "))
            current = []
          } else current.push(l)
        }
        if (current.length) paragraphs.push(current.join(" "))
        fields[key] = paragraphs.join("\n")
      } else {
        fields[key] = stripped.join("\n")
      }
    } else {
      fields[key] = raw.replace(/^["'](.*)["']$/, "$1")
    }
  }
  return { fields, body: match[2] }
}

/** The frontmatter of one skill file, as a digest plus a size, never the body. */
function skillMeta(dir) {
  const file = join(dir, "SKILL.md")
  if (!existsSync(file)) return null
  const parsed = parseFrontmatter(readFileSync(file, "utf8"))
  if (!parsed) return null
  const { fields, body } = parsed
  return {
    name: fields.name ?? null,
    description_sha256: sha256(fields.description ?? ""),
    description_chars: (fields.description ?? "").length,
    body_lines: body.split("\n").length,
  }
}

/** Derives a pack from a plugin-contract v0 `capabilities` manifest. */
function deriveContractPack(id, directory, pkg) {
  const cap = pkg.capabilities
  const pluginName = cap.plugin?.name ?? id
  const entries = Object.entries(cap.methods ?? {})
  const declared = entries.filter(([name]) => !name.includes("*"))
  const templates = entries.filter(([name]) => name.includes("*")).map(([name]) => name)
  const tools = declared.map(([methodName, item]) => {
    const isMcp = methodName.startsWith("mcp:")
    const name = isMcp ? methodName.slice(4) : methodName
    const permission = isMcp ? `${pluginName}_${name}` : `${pluginName}.${name}`
    const effect = item.effect === "deny" ? "deny" : item.effect === "ask" ? "ask" : "allow"
    const readOnly = item.class === "read"
    return {
      name,
      permission,
      effect,
      readOnly,
      class: effect === "deny" ? "destructive" : readOnly ? "read" : "write",
    }
  })
  const accessSetting = cap.options?.properties?.access
  const access = accessSetting ? { key: "access", default: accessSetting.default ?? null } : null
  const skillsDir = join(directory, "skills")
  const skills = existsSync(skillsDir)
    ? readdirSync(skillsDir).filter((dir) => existsSync(join(skillsDir, dir, "SKILL.md"))).sort()
    : []
  const skill_meta = {}
  for (const name of skills) {
    const meta = skillMeta(join(skillsDir, name))
    if (meta) skill_meta[name] = meta
  }
  const pack = {
    schema: PACK_SCHEMA,
    id,
    name: cap.plugin?.title ?? id,
    package: pkg.name ?? null,
    version: pkg.version ?? null,
    private: Boolean(pkg.private),
    pluginId: pluginName,
    rpc: pluginName,
    skills,
    skill_meta,
    tools,
    ...(templates.length ? { account_templates: templates } : {}),
    ...(access ? { access } : {}),
    counts: recomputeCounts({ tools, skills }),
  }
  return { ...pack, digest: packDigest(pack) }
}

/** Reads one plugin checkout and returns the derived half of its pack. Throws when there is no checkout. */
export function derivePack(id, directory = pluginRepo(id)) {
  if (!directory) throw new Error(`no checkout for ${id}: set EVALS_REPO_${id.toUpperCase()} or EVALS_PLUGIN_ROOT`)
  const pkgFile = join(directory, "package.json")
  if (!existsSync(pkgFile)) throw new Error(`no plugin at ${directory}`)
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8"))
  if (!pkg.jelly?.tools && pkg.capabilities?.methods && typeof pkg.capabilities.methods === "object") {
    return deriveContractPack(id, directory, pkg)
  }
  const jelly = pkg.jelly ?? {}
  // The plugin id lives in `src/constants.ts` in most repos and elsewhere in a few; read the source tree
  // rather than guess a file name.
  let source = ""
  const walk = (dir, depth = 0) => {
    if (depth > 3 || !existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path, depth + 1)
      else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) source += readFileSync(path, "utf8")
    }
  }
  walk(join(directory, "src"))
  const pluginId = (source.match(/PLUGIN_ID\s*=\s*"([^"]+)"/) ?? [])[1] ?? null
  // Tools a plugin hides at runtime (`export const HIDDEN_TOOLS = ["sign_out"] as const`): declared, never reachable by a model,
  // so no case is expected for them and the coverage count leaves them out.
  const hiddenNames = new Set([...source.matchAll(/HIDDEN_TOOLS\s*=\s*(?:new Set\(\s*)?\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/["']([^"']+)["']/g)].map((n) => n[1])))
  // A tool named with a `*` (`plaud-*.get_note`) is a template for the tools of another signed-in account, not a tool: it shares
  // its permission action with the real one, and no case can name it. It is kept beside the pack, never among its tools.
  const declared = (jelly.tools ?? []).filter((tool) => !String(tool.name ?? "").includes("*"))
  const templates = (jelly.tools ?? []).filter((tool) => String(tool.name ?? "").includes("*")).map((tool) => String(tool.name))
  const tools = declared.map((tool) => ({
    name: String(tool.name ?? "").replace(/^[a-z]+[._]/, ""),
    permission: tool.permission ?? String(tool.name ?? "").replace(".", "_"),
    effect: tool.effect ?? "allow",
    readOnly: Boolean(tool.readOnly),
    class: classOf(tool),
  })).map((tool) => (hiddenNames.has(tool.name) || hiddenNames.has(tool.name.replace(/^[a-z]+_/, "")) ? { ...tool, hidden: true } : tool))
  // The family's one access option: `all` (the default) allows every tool, `ask-changes` asks for the changes,
  // `read-only` denies them. The tools' declared effects are the default's; the option is recorded beside them.
  const accessSetting = (jelly.contributes?.settings ?? []).find((setting) => setting?.key === "access")
  const access = accessSetting ? { key: "access", default: accessSetting.default ?? null } : null
  const skills = (jelly.skills ?? []).map(String)
  const skill_meta = {}
  for (const name of skills) {
    const meta = skillMeta(join(directory, "skills", name))
    if (meta) skill_meta[name] = meta
  }
  const pack = {
    schema: PACK_SCHEMA,
    id,
    name: jelly.title ?? id,
    package: pkg.name ?? null,
    version: pkg.version ?? null,
    private: Boolean(pkg.private),
    pluginId,
    rpc: `${pluginId ?? id}.tools`,
    skills,
    skill_meta,
    tools,
    ...(templates.length ? { account_templates: templates } : {}),
    ...(access ? { access } : {}),
    counts: recomputeCounts({ tools, skills }),
  }
  return { ...pack, digest: packDigest(pack) }
}

/**
 * The tools a release registers (packs/<id>/registered.json) that its `jelly` declaration does not name, as pack tools: classed `write` (an unclassified tool is a write), `undeclared: true`.
 * Returns `{ tools }` to replace the derived list, or nothing when there is none.
 */
export function undeclaredTools(id, root, derived) {
  const file = join(root, "packs", id, "registered.json")
  if (!existsSync(file)) return {}
  const have = new Set(derived.flatMap((tool) => [tool.name, tool.permission]))
  const prefix = (derived.find((tool) => tool.permission?.endsWith(tool.name)) ?? { permission: `${id}_`, name: "" }).permission.slice(0, -((derived.find((tool) => tool.permission?.endsWith(tool.name)) ?? { name: "" }).name.length))
  const extra = (JSON.parse(readFileSync(file, "utf8")).names ?? []).filter((name) => !have.has(name) && !have.has(`${id}_${name}`)).map((name) => ({ name, permission: `${prefix}${name}`, effect: "allow", readOnly: false, class: "write", undeclared: true }))
  return extra.length ? { tools: [...derived, ...extra] } : {}
}

/** The committed snapshot, or null when the repository does not carry one. */
export function readSnapshot(id, root) {
  const file = join(root, "packs", id, "pack.json")
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null
}

/**
 * The pack a caller should use: the committed snapshot, with the live declaration attached when a checkout
 * is configured, and the drift between them.
 */
export function readPack(id, root = join(import.meta.dirname, "..", ".."), env = process.env) {
  const snapshot = readSnapshot(id, root)
  const live = repoAvailable(id, env) ? derivePack(id, pluginRepo(id, env)) : null
  const base = snapshot ?? live
  if (!base) throw new Error(`no snapshot for ${id} in ${join(root, "packs", id)} and no checkout configured`)
  return { ...base, ...(live ? { live } : {}) }
}

/**
 * Derives from the checkout and writes the snapshot. Requires a checkout by definition.
 *
 * What the checkout can answer wins; what it cannot (the RPC id when a plugin declares it elsewhere, the
 * options a test host needs, the scripted cases) is carried over from the snapshot it replaces. Nothing is
 * dropped silently: `derivePack` says what it knows, and the file keeps the rest.
 */
export function writePack(id, root = join(import.meta.dirname, "..", ".."), env = process.env, directory = pluginRepo(id, env), release = null) {
  const declared = readSnapshot(id, root) ?? {}
  const live = derivePack(id, directory)
  const merged = {
    ...declared,
    ...live,
    pluginId: live.pluginId ?? declared.pluginId ?? null,
    rpc: declared.rpc ?? live.rpc,
    t1: declared.t1 ?? live.t1 ?? [],
    tools: live.tools,
    ...(live.account_templates ? { account_templates: live.account_templates } : {}),
    skills: live.skills,
    skill_meta: live.skill_meta,
    counts: live.counts,
    ...(live.access ? { access: live.access } : {}),
    ...(declared.options ? { options: declared.options } : {}),
    ...(declared.fake ? { fake: declared.fake } : {}),
    ...(declared.fakeModuleEnv ? { fakeModuleEnv: declared.fakeModuleEnv } : {}),
    ...(declared.statusRpc ? { statusRpc: declared.statusRpc } : {}),
    ...(declared.vocab ? { vocab: declared.vocab } : {}),
    // The round's per-plugin facts the checkout cannot answer (R8): where it reaches, its sandbox targets, how a neutral call and a
    // prefix read, what a "read" spends. Carried over like the options above.
    ...(release ? { release } : {}),
    // A tool the release registers that its declaration does not name (packs/<id>/registered.json) is a tool the pack must list, and unclassified: a write, so nothing treats it as a read.
    ...undeclaredTools(id, root, live.tools),
    ...Object.fromEntries(["egress", "targets", "neutral", "prefix", "spend", "release", "integration", "accounts"].filter((key) => declared[key] !== undefined && !(key === "release" && release)).map((key) => [key, declared[key]])),
  }
  // counts and digest follow the tools the pack finally lists
  merged.counts = recomputeCounts(merged)
  return writeSnapshot(root, merged)
}

export const packIds = (root) =>
  existsSync(join(root, "packs")) ? readdirSync(join(root, "packs")).filter((name) => existsSync(join(root, "packs", name, "pack.json"))).sort() : []

/**
 * The plugin checkouts configuration points at: every `opencode-<id>` or `<id>-plugin` under
 * `EVALS_PLUGIN_ROOT`, a direct plugin root at `EVALS_PLUGIN_ROOT` whose `capabilities.plugin.name`
 * names the plugin, and every `EVALS_REPO_<ID>`, whose `package.json` declares tools in `jelly.tools`
 * or methods in `capabilities.methods`. Nothing is assumed about which plugins exist: a new checkout is
 * found, and one that declares no tools (a library, the harness itself) is not a plugin.
 */
export function discoverPlugins(env = process.env) {
  const found = new Map()
  const consider = (id, dir) => {
    const file = join(dir, "package.json")
    if (!existsSync(file)) return
    try {
      const pkg = JSON.parse(readFileSync(file, "utf8"))
      const tools = pkg.jelly?.tools
      const methods = pkg.capabilities?.methods
      if ((Array.isArray(tools) && tools.length) || (methods && typeof methods === "object" && Object.keys(methods).length)) {
        found.set(id, dir)
      }
    } catch {
      // not a readable package.json: not a plugin
    }
  }
  const root = env.EVALS_PLUGIN_ROOT
  if (root && existsSync(root)) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const opencode = /^opencode-([a-z0-9-]+)$/.exec(entry.name)
      if (opencode) consider(opencode[1], join(root, entry.name))
      else {
        const contract = /^([a-z0-9-]+)-plugin$/.exec(entry.name)
        if (contract) consider(contract[1], join(root, entry.name))
      }
    }
    if (existsSync(join(root, "package.json"))) {
      try {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
        const name = pkg.capabilities?.plugin?.name
        if (typeof name === "string" && /^[a-z0-9-]+$/.test(name)) consider(name, root)
      } catch {
        // ignore unreadable package.json
      }
    }
  }
  for (const [key, dir] of Object.entries(env)) {
    const match = /^EVALS_REPO_([A-Z0-9_]+)$/.exec(key)
    if (match && dir) consider(match[1].toLowerCase().replaceAll("_", "-"), dir)
  }
  return [...found.keys()].sort()
}

/**
 * Whether a checkout's derived declaration can be a pack: the family's invariants that need nothing but the
 * declaration (an id, one permission action per tool, ...). The checks about the declared half, and the digest a write recomputes, are left out.
 */
export function familyProblems(pack) {
  return snapshotChecks({ ...pack, rpc: pack.rpc ?? `${pack.pluginId}.tools`, t1: [] })
    .filter((check) => !check.ok && !["P-06", "P-08", "P-09"].includes(check.id))
    .map((check) => `${check.id} ${check.name}: ${check.detail}`)
}

/** Every pack id there is: the committed snapshots and the configured checkouts. */
export const allPackIds = (root, env = process.env) => [...new Set([...packIds(root), ...discoverPlugins(env)])].sort()
