// Publishes the work grid and/or client logos to GitHub in a single commit,
// after checking the editor password. Committing to the production branch
// triggers a Vercel redeploy, so changes go live automatically.
//
// Secrets live only in server-side environment variables (set in Vercel):
//   GITHUB_TOKEN     fine-grained PAT with Contents: Read and write on the repo
//   EDITOR_PASSWORD  the password that unlocks the editor
// Neither is ever sent to the browser.
//
// Supports a lightweight { verify: true } request that only checks the
// password (used by the login screen) without committing anything.

import crypto from 'crypto'

const OWNER = process.env.GITHUB_OWNER || 'brettmcm'
const REPO = process.env.GITHUB_REPO || 'mcmsound2'
const BRANCH = process.env.GITHUB_BRANCH || 'main'
const API = 'https://api.github.com'

// Assets are sent as base64; allow headroom (Vercel still caps the request at
// ~4.5 MB on Hobby, so publish large images a few at a time).
export const config = { api: { bodyParser: { sizeLimit: '20mb' } } }

function passwordMatches(given, expected) {
  const a = Buffer.from(String(given))
  const b = Buffer.from(String(expected))
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

async function gh(token, path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'mcmsound-editor',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  })
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }
  if (!res.ok) {
    throw new Error(data && data.message ? data.message : `GitHub API ${res.status}`)
  }
  return data
}

// Validate a list of items: each must have the given non-empty string fields,
// and the value of `uniqueField` must be unique across the list.
function validateList(label, list, fields, uniqueField) {
  if (!Array.isArray(list) || list.length === 0) {
    return { error: `No ${label} to publish.` }
  }
  const seen = new Set()
  for (const item of list) {
    for (const f of fields) {
      if (typeof item?.[f] !== 'string' || !item[f].trim()) {
        return { error: `A ${label} entry is missing "${f}".` }
      }
    }
    const key = item[uniqueField]
    if (seen.has(key)) return { error: `Duplicate ${uniqueField} "${key}" in ${label}.` }
    seen.add(key)
  }
  return { ok: true }
}

// Turn a list of { filename, dataUrl } into tree blob entries under `dir`.
async function blobsForAssets(token, assets, dir) {
  const items = []
  for (const a of assets) {
    const safe = String(a.filename || '')
      .replace(/^.*[\\/]/, '')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
    const m = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec(a.dataUrl || '')
    if (!safe || !m) throw new Error(`Invalid image "${a.filename}".`)
    const blob = await gh(token, `/repos/${OWNER}/${REPO}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: m[1], encoding: 'base64' }),
    })
    items.push({ path: `${dir}/${safe}`, mode: '100644', type: 'blob', sha: blob.sha })
  }
  return items
}

async function blobForJson(token, obj) {
  const json = JSON.stringify(obj, null, 4) + '\n'
  const blob = await gh(token, `/repos/${OWNER}/${REPO}/git/blobs`, {
    method: 'POST',
    body: JSON.stringify({ content: json, encoding: 'utf-8' }),
  })
  return blob.sha
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }

  const token = process.env.GITHUB_TOKEN
  const password = process.env.EDITOR_PASSWORD
  if (!token || !password) {
    return res.status(500).json({
      error: 'The editor is not configured yet. Set GITHUB_TOKEN and EDITOR_PASSWORD in Vercel.',
    })
  }

  const { password: given, videos, newCovers, clients, newClientLogos, verify } = req.body || {}

  if (!passwordMatches(given || '', password)) {
    await new Promise((r) => setTimeout(r, 600)) // throttle guesses a little
    return res.status(401).json({ error: 'Incorrect password.' })
  }

  if (verify) {
    return res.status(200).json({ ok: true })
  }

  const doVideos = videos !== undefined && videos !== null
  const doClients = clients !== undefined && clients !== null
  if (!doVideos && !doClients) {
    return res.status(400).json({ error: 'Nothing to publish.' })
  }

  // ---- Validate ----
  let cleanVideos = null
  if (doVideos) {
    const v = validateList('videos', videos, ['slug', 'name', 'cover', 'source'], 'slug')
    if (v.error) return res.status(400).json({ error: v.error })
    cleanVideos = videos.map(({ slug, name, cover, source }) => ({ slug, name, cover, source }))
  }

  let cleanClients = null
  if (doClients) {
    const c = validateList('clients', clients, ['name', 'logo'], 'name')
    if (c.error) return res.status(400).json({ error: c.error })
    cleanClients = clients.map(({ name, logo }) => ({ name, logo }))
  }

  const covers = Array.isArray(newCovers) ? newCovers : []
  const logos = Array.isArray(newClientLogos) ? newClientLogos : []
  if (covers.length + logos.length > 20) {
    return res.status(400).json({ error: 'Too many new images in one publish.' })
  }

  try {
    // Current tip of the branch and its tree.
    const ref = await gh(token, `/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`)
    const latestSha = ref.object.sha
    const latestCommit = await gh(token, `/repos/${OWNER}/${REPO}/git/commits/${latestSha}`)
    const baseTree = latestCommit.tree.sha

    const treeItems = []

    // New image blobs.
    treeItems.push(...(await blobsForAssets(token, covers, 'public/covers')))
    treeItems.push(...(await blobsForAssets(token, logos, 'public/clients')))

    // Data files.
    if (doVideos) {
      treeItems.push({
        path: 'data/videos.json',
        mode: '100644',
        type: 'blob',
        sha: await blobForJson(token, cleanVideos),
      })
    }
    if (doClients) {
      treeItems.push({
        path: 'data/clients.json',
        mode: '100644',
        type: 'blob',
        sha: await blobForJson(token, cleanClients),
      })
    }

    // New tree, commit, and move the branch.
    const tree = await gh(token, `/repos/${OWNER}/${REPO}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: baseTree, tree: treeItems }),
    })

    const parts = []
    if (doVideos) parts.push(`${cleanVideos.length} videos`)
    if (doClients) parts.push(`${cleanClients.length} clients`)
    const message = `Update ${parts.join(' and ')} via editor`

    const commit = await gh(token, `/repos/${OWNER}/${REPO}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({ message, tree: tree.sha, parents: [latestSha] }),
    })

    await gh(token, `/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha }),
    })

    return res.status(200).json({
      ok: true,
      commit: commit.sha.slice(0, 7),
      videos: doVideos ? cleanVideos.length : null,
      clients: doClients ? cleanClients.length : null,
      images: covers.length + logos.length,
    })
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Publish failed.' })
  }
}
