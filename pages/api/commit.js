// Dev-only API route: stages the video files, commits, and optionally pushes.
// Uses execFile (no shell) so the commit message can't be used for injection.

import { execFile } from 'child_process'
import { promisify } from 'util'

const run = promisify(execFile)
const GIT_OPTS = { cwd: process.cwd() }

export default async function handler(req, res) {
  if (process.env.NODE_ENV !== 'development') {
    return res
      .status(403)
      .json({ error: 'The video editor is only available in development. Run `npm run dev`.' })
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }

  const { message, push } = req.body || {}
  const commitMessage = (typeof message === 'string' && message.trim()) || 'Update videos'

  try {
    // Scope the commit to the files the editor touches.
    await run('git', ['add', 'data/videos.json', 'public/covers'], GIT_OPTS)

    try {
      await run('git', ['commit', '-m', commitMessage], GIT_OPTS)
    } catch (err) {
      const out = `${err.stdout || ''}${err.stderr || ''}`
      if (/nothing to commit/i.test(out)) {
        return res.status(200).json({
          ok: true,
          committed: false,
          pushed: false,
          message: 'Nothing to commit — working tree is already clean.',
        })
      }
      throw err
    }

    let pushed = false
    if (push) {
      await run('git', ['push'], GIT_OPTS)
      pushed = true
    }

    return res.status(200).json({ ok: true, committed: true, pushed })
  } catch (err) {
    const detail = err.stderr || err.stdout || err.message || String(err)
    return res.status(500).json({ error: detail })
  }
}
