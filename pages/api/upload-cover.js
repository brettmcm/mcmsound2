// Dev-only API route: accepts a base64 image and writes it into public/covers.
// The browser reads the chosen file as a data URL and POSTs { filename, dataUrl }.
// This keeps the project dependency-free (no formidable/multer needed).

import fs from 'fs'
import path from 'path'

const COVERS_DIR = path.join(process.cwd(), 'public', 'covers')

// Covers can be a couple of MB; bump the default body limit.
export const config = { api: { bodyParser: { sizeLimit: '15mb' } } }

export default function handler(req, res) {
  if (process.env.NODE_ENV !== 'development') {
    return res
      .status(403)
      .json({ error: 'The video editor is only available in development. Run `npm run dev`.' })
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }

  const { filename, dataUrl } = req.body || {}
  if (typeof filename !== 'string' || typeof dataUrl !== 'string') {
    return res.status(400).json({ error: 'Expected { filename, dataUrl }.' })
  }

  // Sanitize the filename: strip any directory component and unsafe characters
  // so an upload can never escape public/covers.
  const safe = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '-')
  if (!safe || safe === '.' || safe === '..') {
    return res.status(400).json({ error: 'Invalid filename.' })
  }

  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl)
  if (!match) {
    return res.status(400).json({ error: 'Expected a base64 image data URL.' })
  }

  const dest = path.join(COVERS_DIR, safe)
  if (!dest.startsWith(COVERS_DIR + path.sep)) {
    return res.status(400).json({ error: 'Invalid destination path.' })
  }

  try {
    fs.mkdirSync(COVERS_DIR, { recursive: true })
    fs.writeFileSync(dest, Buffer.from(match[2], 'base64'))
    return res.status(200).json({ ok: true, filename: safe })
  } catch (err) {
    return res.status(500).json({ error: `Could not save cover: ${err.message}` })
  }
}
