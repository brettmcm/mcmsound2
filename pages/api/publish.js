// Publishes the work grid to GitHub in a single commit, after checking the
// editor password. Committing to the production branch triggers a Vercel
// redeploy, so changes go live automatically.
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

// Covers are sent as base64; allow headroom (Vercel still caps the request at
// ~4.5 MB on Hobby, so publish large covers one at a time).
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

  const { password: given, videos, newCovers, verify } = req.body || {}

  if (!passwordMatches(given || '', password)) {
    await new Promise((r) => setTimeout(r, 600)) // throttle guesses a little
    return res.status(401).json({ error: 'Incorrect password.' })
  }

  // The login screen only needs to know the password is right.
  if (verify) {
    return res.status(200).json({ ok: true })
  }

  // ---- Validate the payload ----
  if (!Array.isArray(videos) || videos.length === 0) {
    return res.status(400).json({ error: 'No videos to publish.' })
  }
  const slugs = new Set()
  for (const v of videos) {
    for (const f of ['slug', 'name', 'cover', 'source']) {
      if (typeof v?.[f] !== 'string' || !v[f].trim()) {
        return res.status(400).json({ error: `A video is missing "${f}".` })
      }
    }
    if (slugs.has(v.slug)) return res.status(400).json({ error: `Duplicate slug "${v.slug}".` })
    slugs.add(v.slug)
  }
  const clean = videos.map(({ slug, name, cover, source }) => ({ slug, name, cover, source }))

  const covers = Array.isArray(newCovers) ? newCovers : []
  if (covers.length > 10) {
    return res.status(400).json({ error: 'Too many new covers in one publish.' })
  }

  try {
    // 1. Current tip of the branch and its tree.
    const ref = await gh(token, `/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`)
    const latestSha = ref.object.sha
    const latestCommit = await gh(token, `/repos/${OWNER}/${REPO}/git/commits/${latestSha}`)
    const baseTree = latestCommit.tree.sha

    const treeItems = []

    // 2. One blob per new cover image.
    for (const c of covers) {
      const safe = String(c.filename || '')
        .replace(/^.*[\\/]/, '')
        .replace(/[^a-zA-Z0-9._-]/g, '-')
      const m = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec(c.dataUrl || '')
      if (!safe || !m) {
        return res.status(400).json({ error: `Invalid cover image "${c.filename}".` })
      }
      const blob = await gh(token, `/repos/${OWNER}/${REPO}/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({ content: m[1], encoding: 'base64' }),
      })
      treeItems.push({ path: `public/covers/${safe}`, mode: '100644', type: 'blob', sha: blob.sha })
    }

    // 3. Blob for videos.json (4-space indent + trailing newline to match style).
    const videosJson = JSON.stringify(clean, null, 4) + '\n'
    const videosBlob = await gh(token, `/repos/${OWNER}/${REPO}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: videosJson, encoding: 'utf-8' }),
    })
    treeItems.push({ path: 'data/videos.json', mode: '100644', type: 'blob', sha: videosBlob.sha })

    // 4. New tree on top of the current one.
    const tree = await gh(token, `/repos/${OWNER}/${REPO}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: baseTree, tree: treeItems }),
    })

    // 5. Commit it.
    const message = `Update videos via editor (${clean.length} videos)`
    const commit = await gh(token, `/repos/${OWNER}/${REPO}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({ message, tree: tree.sha, parents: [latestSha] }),
    })

    // 6. Move the branch to the new commit.
    await gh(token, `/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha }),
    })

    return res.status(200).json({
      ok: true,
      commit: commit.sha.slice(0, 7),
      count: clean.length,
      covers: covers.length,
    })
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Publish failed.' })
  }
}
