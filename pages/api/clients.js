// Returns the current data/clients.json straight from the production branch on
// GitHub, so the editor always loads the true live state. Mirrors videos.js.

const OWNER = process.env.GITHUB_OWNER || 'brettmcm'
const REPO = process.env.GITHUB_REPO || 'mcmsound2'
const BRANCH = process.env.GITHUB_BRANCH || 'main'

async function fetchClients(token) {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/contents/data/clients.json?ref=${BRANCH}`
  return fetch(url, {
    headers: {
      Accept: 'application/vnd.github.raw',
      'User-Agent': 'mcmsound-editor',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  })
}

export default async function handler(req, res) {
  const token = process.env.GITHUB_TOKEN

  try {
    let r = await fetchClients(token)
    if (!r.ok && token && (r.status === 401 || r.status === 403)) {
      r = await fetchClients(null)
    }
    if (!r.ok) {
      const body = await r.text()
      throw new Error(`GitHub API ${r.status}: ${body.slice(0, 120)}`)
    }
    const clients = JSON.parse(await r.text())
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json(clients)
  } catch (err) {
    return res.status(500).json({ error: `Could not load clients: ${err.message}` })
  }
}
