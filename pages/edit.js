// Password-protected visual editor for the work grid, served on the live site.
//
//   https://<your-site>/edit
//
// Add, edit, delete and drag-to-reorder videos against a live preview that
// matches the homepage, then Publish. Publishing commits the changes to GitHub
// (via /api/publish), which triggers a Vercel redeploy, so the site updates
// automatically a minute or so later.
//
// The password is checked server-side and the GitHub token never leaves the
// server, so this page is safe to have on the public site.

import { useEffect, useState } from 'react'
import Head from 'next/head'
import styles from '../styles/Editor.module.css'

const EMPTY_DRAFT = { name: '', slug: '', source: '', cover: '', coverPreview: '', coverFile: null }

function slugify(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export default function Edit() {
  // ---- Auth ----
  const [password, setPassword] = useState('')
  const [authed, setAuthed] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authBusy, setAuthBusy] = useState(false)

  // ---- Data ----
  const [videos, setVideos] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null) // { kind, text }

  // Covers added this session but not yet committed: filename -> dataURL
  const [pendingCovers, setPendingCovers] = useState({})

  // ---- Modal ----
  const [editingIndex, setEditingIndex] = useState(null) // number | 'new' | null
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [slugEdited, setSlugEdited] = useState(false)

  // ---- Drag ----
  const [dragFrom, setDragFrom] = useState(null)
  const [dragOver, setDragOver] = useState(null)

  // Restore a password unlocked earlier this tab session.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('mcm-editor-pw')
      if (saved) {
        setPassword(saved)
        setAuthed(true)
      }
    } catch {}
  }, [])

  // Load videos once authed.
  useEffect(() => {
    if (!authed) return
    setVideos(null)
    setLoadError('')
    fetch('/api/videos')
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error || `HTTP ${r.status}`)
        return r.json()
      })
      .then(setVideos)
      .catch((err) => setLoadError(err.message))
  }, [authed])

  const login = async (e) => {
    e?.preventDefault()
    setAuthBusy(true)
    setAuthError('')
    try {
      const r = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verify: true, password }),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
      try {
        sessionStorage.setItem('mcm-editor-pw', password)
      } catch {}
      setAuthed(true)
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setAuthBusy(false)
    }
  }

  const logout = () => {
    try {
      sessionStorage.removeItem('mcm-editor-pw')
    } catch {}
    setAuthed(false)
    setPassword('')
    setVideos(null)
  }

  // ---- Login screen ----
  if (!authed) {
    return (
      <div className={styles.page}>
        <Head>
          <title>Video editor — McM Sound</title>
          <meta name="robots" content="noindex" />
        </Head>
        <div className={styles.prodNotice}>
          <h2>Video editor</h2>
          <form onSubmit={login}>
            <div className={styles.field} style={{ textAlign: 'left', marginTop: '1.5em' }}>
              <label>Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus
              />
              {authError && <span className={styles.fieldErr}>{authError}</span>}
            </div>
            <button
              type="submit"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={authBusy || !password}
            >
              {authBusy ? 'Checking…' : 'Unlock'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  // ---- Helpers ----
  const coverSrc = (cover) => {
    if (pendingCovers[cover]) return pendingCovers[cover] // just-uploaded, not committed yet
    return `/covers/${cover}`
  }

  const markDirty = () => {
    setDirty(true)
    setStatus(null)
  }

  const moveItem = (from, to) => {
    if (to < 0 || to >= videos.length || from === to) return
    const next = [...videos]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    setVideos(next)
    markDirty()
  }

  // ---- Drag and drop ----
  const onDragStart = (index) => setDragFrom(index)

  const onDragEnterTile = (index) => {
    if (dragFrom === null || dragFrom === index) {
      setDragOver(index)
      return
    }
    const next = [...videos]
    const [item] = next.splice(dragFrom, 1)
    next.splice(index, 0, item)
    setVideos(next)
    setDragFrom(index)
    setDragOver(index)
    setDirty(true)
  }

  const onDragEnd = () => {
    setDragFrom(null)
    setDragOver(null)
  }

  // ---- Modal ----
  const openAdd = () => {
    setDraft(EMPTY_DRAFT)
    setSlugEdited(false)
    setEditingIndex('new')
  }

  const openEdit = (index) => {
    setDraft({ ...videos[index], coverPreview: '', coverFile: null })
    setSlugEdited(true)
    setEditingIndex(index)
  }

  const closeModal = () => {
    setEditingIndex(null)
    setDraft(EMPTY_DRAFT)
  }

  const onNameChange = (name) => {
    setDraft((d) => ({ ...d, name, slug: slugEdited ? d.slug : slugify(name) }))
  }

  const onCoverFile = (file) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () =>
      setDraft((d) => ({
        ...d,
        coverFile: file,
        coverPreview: reader.result,
        cover: file.name.replace(/[^a-zA-Z0-9._-]/g, '-'),
      }))
    reader.readAsDataURL(file)
  }

  const duplicateSlug = () =>
    draft.slug && videos.some((v, i) => v.slug === draft.slug && i !== editingIndex)

  const draftErrors = () => {
    const e = {}
    if (!draft.name.trim()) e.name = 'Name is required.'
    if (!draft.slug.trim()) e.slug = 'Slug is required.'
    else if (duplicateSlug()) e.slug = 'That slug is already used.'
    if (!draft.source.trim()) e.source = 'Video source URL is required.'
    if (!draft.cover.trim() && !draft.coverFile) e.cover = 'A cover image is required.'
    return e
  }

  const saveDraft = () => {
    const errs = draftErrors()
    if (Object.keys(errs).length) {
      setDraft((d) => ({ ...d, _errors: errs }))
      return
    }

    const coverName = draft.cover.trim()
    // Stash a freshly chosen image to upload at publish time.
    if (draft.coverFile && draft.coverPreview) {
      setPendingCovers((p) => ({ ...p, [coverName]: draft.coverPreview }))
    }

    const entry = {
      slug: draft.slug.trim(),
      name: draft.name.trim(),
      cover: coverName,
      source: draft.source.trim(),
    }

    if (editingIndex === 'new') setVideos((vs) => [...vs, entry])
    else setVideos((vs) => vs.map((v, i) => (i === editingIndex ? entry : v)))

    markDirty()
    closeModal()
  }

  const deleteVideo = (index) => {
    if (!window.confirm(`Remove "${videos[index].name}" from the grid?`)) return
    setVideos((vs) => vs.filter((_, i) => i !== index))
    markDirty()
  }

  // ---- Publish ----
  const publish = async () => {
    setBusy(true)
    setStatus({ kind: 'muted', text: 'Publishing…' })

    // Only send covers still referenced by a video.
    const used = new Set(videos.map((v) => v.cover))
    const newCovers = Object.entries(pendingCovers)
      .filter(([name]) => used.has(name))
      .map(([filename, dataUrl]) => ({ filename, dataUrl }))

    try {
      const r = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, videos, newCovers }),
      })
      const data = await r.json()
      if (r.status === 401) {
        logout()
        throw new Error('Session expired — please unlock again.')
      }
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
      setDirty(false)
      setStatus({
        kind: 'ok',
        text: `Published (${data.count} videos${
          data.covers ? `, ${data.covers} new cover${data.covers > 1 ? 's' : ''}` : ''
        }). Your site will update in about a minute.`,
      })
    } catch (err) {
      setStatus({ kind: 'err', text: `Publish failed: ${err.message}` })
    } finally {
      setBusy(false)
    }
  }

  const reload = async () => {
    if (dirty && !window.confirm('Discard unpublished changes and reload the live list?')) return
    setStatus(null)
    setPendingCovers({})
    try {
      const r = await fetch('/api/videos')
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
      setVideos(data)
      setDirty(false)
    } catch (err) {
      setStatus({ kind: 'err', text: `Reload failed: ${err.message}` })
    }
  }

  // ---- Render ----
  const errs = editingIndex !== null ? draft._errors || {} : {}

  return (
    <div className={styles.page}>
      <Head>
        <title>Video editor — McM Sound</title>
        <meta name="robots" content="noindex" />
      </Head>

      <div className={styles.toolbar}>
        <div className={styles.title}>
          <strong>Video editor</strong>
          <span>Drag tiles to reorder · changes go live when you publish</span>
        </div>

        <button className={styles.btn} onClick={reload} disabled={busy}>
          Reload
        </button>
        <button className={`${styles.btn} ${styles.btnGhost}`} onClick={logout} disabled={busy}>
          Lock
        </button>
        <button
          className={`${styles.btn} ${styles.btnPrimary}`}
          onClick={publish}
          disabled={busy || !dirty}
        >
          {dirty ? 'Publish' : 'Published'}
        </button>
      </div>

      {status && (
        <div
          className={`${styles.status} ${
            status.kind === 'ok'
              ? styles.statusOk
              : status.kind === 'err'
              ? styles.statusErr
              : styles.statusMuted
          }`}
        >
          {status.text}
        </div>
      )}
      {!status && dirty && (
        <div className={`${styles.status} ${styles.statusMuted}`}>
          <span className={styles.dirtyDot} />
          Unpublished changes.
        </div>
      )}

      <div className={styles.addBar}>
        <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={openAdd} disabled={busy}>
          + Add video
        </button>
        <span className={styles.hint}>
          {videos ? `${videos.length} videos` : ''} · hover a tile to edit, delete or nudge its
          position
        </span>
      </div>

      {loadError && (
        <div className={`${styles.status} ${styles.statusErr}`}>Could not load: {loadError}</div>
      )}

      {!videos && !loadError && <div className={styles.loading}>Loading…</div>}

      {videos && (
        <div className={styles.gridWrapper}>
          <div className={styles.grid}>
            {videos.map((v, i) => (
              <div
                key={`${v.slug}-${i}`}
                className={`${styles.tile} ${dragFrom === i ? styles.dragging : ''} ${
                  dragOver === i ? styles.dragOver : ''
                }`}
                draggable
                onDragStart={() => onDragStart(i)}
                onDragEnter={() => onDragEnterTile(i)}
                onDragOver={(e) => e.preventDefault()}
                onDragEnd={onDragEnd}
                onDrop={(e) => e.preventDefault()}
              >
                {v.cover ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={coverSrc(v.cover)} alt={v.name} />
                ) : (
                  <div className={styles.tileMissing}>No cover</div>
                )}

                <span className={styles.orderBadge}>{i + 1}</span>

                <div className={styles.overlay}>
                  <div className={styles.overlayTop}>
                    <button className={styles.iconBtn} onClick={() => openEdit(i)} title="Edit">
                      Edit
                    </button>
                    <button
                      className={`${styles.iconBtn} ${styles.danger}`}
                      onClick={() => deleteVideo(i)}
                      title="Delete"
                    >
                      Delete
                    </button>
                  </div>
                  <div className={styles.overlayBottom}>
                    <div className={styles.meta}>
                      <div className={styles.name}>{v.name}</div>
                      <div className={styles.slug}>/{v.slug}</div>
                    </div>
                    <div className={styles.moveRow}>
                      <button
                        className={styles.iconBtn}
                        onClick={() => moveItem(i, i - 1)}
                        disabled={i === 0}
                        title="Move earlier"
                      >
                        ←
                      </button>
                      <button
                        className={styles.iconBtn}
                        onClick={() => moveItem(i, i + 1)}
                        disabled={i === videos.length - 1}
                        title="Move later"
                      >
                        →
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {editingIndex !== null && (
        <div
          className={styles.modalOverlay}
          onMouseDown={(e) => e.target === e.currentTarget && closeModal()}
        >
          <div className={styles.modal}>
            <h2>{editingIndex === 'new' ? 'Add video' : 'Edit video'}</h2>

            <div className={styles.field}>
              <label>Name</label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => onNameChange(e.target.value)}
                placeholder="e.g. FROM Season 4 Tease"
              />
              {errs.name && <span className={styles.fieldErr}>{errs.name}</span>}
            </div>

            <div className={styles.field}>
              <label>Slug (the /path for this video)</label>
              <input
                type="text"
                value={draft.slug}
                onChange={(e) => {
                  setSlugEdited(true)
                  setDraft((d) => ({ ...d, slug: slugify(e.target.value) }))
                }}
                placeholder="froms4"
              />
              {errs.slug && <span className={styles.fieldErr}>{errs.slug}</span>}
            </div>

            <div className={styles.field}>
              <label>Video source (Vimeo MP4 URL)</label>
              <input
                type="url"
                value={draft.source}
                onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value }))}
                placeholder="https://player.vimeo.com/progressive_redirect/playback/…"
              />
              {errs.source && <span className={styles.fieldErr}>{errs.source}</span>}
            </div>

            <div className={styles.field}>
              <label>Cover image</label>
              <div className={styles.coverRow}>
                {draft.coverPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={styles.coverPreview} src={draft.coverPreview} alt="New cover" />
                ) : draft.cover ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={styles.coverPreview} src={coverSrc(draft.cover)} alt="Current cover" />
                ) : (
                  <div className={`${styles.coverPreview} ${styles.coverPreviewEmpty}`}>No cover</div>
                )}
                <div>
                  <input type="file" accept="image/*" onChange={(e) => onCoverFile(e.target.files?.[0])} />
                  <div className={styles.hint} style={{ marginTop: '0.5em' }}>
                    {draft.coverFile
                      ? `Uploads as /covers/${draft.cover} when you publish`
                      : draft.cover
                      ? `Using /covers/${draft.cover}`
                      : 'Pick an image to upload'}
                  </div>
                </div>
              </div>
              {errs.cover && <span className={styles.fieldErr}>{errs.cover}</span>}
            </div>

            <div className={styles.modalActions}>
              <button className={`${styles.btn} ${styles.btnGhost}`} onClick={closeModal} disabled={busy}>
                Cancel
              </button>
              <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={saveDraft} disabled={busy}>
                {editingIndex === 'new' ? 'Add to grid' : 'Save changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
