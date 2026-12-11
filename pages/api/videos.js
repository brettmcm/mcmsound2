// Dev-only API route for the /edit video editor.
// GET  -> returns the current data/videos.json (read fresh from disk)
// POST -> overwrites data/videos.json with the posted array
//
// Guarded so it does nothing in a production build (`next start`); it only
// works while running `npm run dev`, so this can never become a live editing
// hole on the deployed site.

import fs from 'fs'
import path from 'path'

const VIDEOS_PATH = path.join(process.cwd(), 'data', 'videos.json')

function isDevOnly(res) {
  if (process.env.NODE_ENV !== 'development') {
    res.status(403).json({
      error: 'The video editor is only available in development. Run `npm run dev`.',
    })
    return false
  }
  return true
}

export default function handler(req, res) {
  if (!isDevOnly(res)) return

  if (req.method === 'GET') {
    try {
      const raw = fs.readFileSync(VIDEOS_PATH, 'utf8')
      return res.status(200).json(JSON.parse(raw))
    } catch (err) {
      return res.status(500).json({ error: `Could not read videos.json: ${err.message}` })
    }
  }

  if (req.method === 'POST') {
    const videos = req.body
    if (!Array.isArray(videos)) {
      return res.status(400).json({ error: 'Expected an array of videos.' })
    }

    // Light validation: every entry needs the four fields the site relies on,
    // and slugs (used as route paths) must be present and unique.
    const slugs = new Set()
    for (const v of videos) {
      if (!v || typeof v !== 'object') {
        return res.status(400).json({ error: 'Each video must be an object.' })
      }
      for (const field of ['slug', 'name', 'cover', 'source']) {
        if (typeof v[field] !== 'string' || v[field].trim() === '') {
          return res.status(400).json({ error: `A video is missing "${field}".` })
        }
      }
      if (slugs.has(v.slug)) {
        return res.status(400).json({ error: `Duplicate slug "${v.slug}". Slugs must be unique.` })
      }
      slugs.add(v.slug)
    }

    // Keep only the known fields, in a stable order, so the file stays clean.
    const clean = videos.map(({ slug, name, cover, source }) => ({ slug, name, cover, source }))

    try {
      // 4-space indent + trailing newline to match the existing file style.
      fs.writeFileSync(VIDEOS_PATH, JSON.stringify(clean, null, 4) + '\n', 'utf8')
      return res.status(200).json({ ok: true, count: clean.length })
    } catch (err) {
      return res.status(500).json({ error: `Could not write videos.json: ${err.message}` })
    }
  }

  res.setHeader('Allow', 'GET, POST')
  return res.status(405).end()
}
