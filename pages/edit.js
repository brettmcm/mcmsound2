// Dev-only visual editor for the work grid.
//
//   npm run dev   ->   http://localhost:3000/edit
//
// Add, edit, delete and drag-to-reorder videos against a live preview that
// uses the same grid/cover styling as the homepage, then Save (writes
// data/videos.json) and Commit (git add/commit, optional push) when happy.
//
// Everything here is gated to development, and the API routes it calls refuse
// to run in a production build, so this never ships as a live editing hole.

import { useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import styles from '../styles/Editor.module.css'

const isDev = process.env.NODE_ENV === 'development'

const EMPTY_DRAFT = { name: '', slug: '', source: '', cover: '', coverPreview: '', coverFile: null }

function slugify(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export default function Edit() {
  const [videos, setVideos] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null) // { kind: 'ok'|'err'|'muted', text }

  const [commitMessage, setCommitMessage] = useState('Update videos')
  const [push, setPush] = useState(false)

  // Modal editor state. editingIndex: number (existing) | 'new' | null
  const [editingIndex, setEditingIndex] = useState(null)
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [slugEdited, setSlugEdited] = useState(false)

  const dragIndex = useRef(null)
  const [dragFrom, setDragFrom] = useState(null)
  const [dragOver, setDragOver] = useState(null)

  // ---- Load current videos from disk ----
  useEffect(() => {
    if (!isDev) return
    fetch('/api/videos')
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error || `HTTP ${r.status}`)
        return r.json()
      })
      .then((data) => setVideos(data))
      .catch((err) => setLoadError(err.message))
  }, [])

  if (!isDev) {
    return (
      <div className={styles.page}>
        <div className={styles.prodNotice}>
          <h2>Editor unavailable</h2>
          <p>
            The video editor only runs in development. Start the dev server with{' '}
            <code>npm run dev</code> and open <code>/edit</code> locally.
          </p>
        </div>
      </div>
    )
  }

  // ---- Helpers ----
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
  const onDragStart = (index) => {
    dragIndex.current = index
    setDragFrom(index)
  }

  const onDragEnterTile = (index) => {
    const from = dragIndex.current
    if (from === null || from === index) {
      setDragOver(index)
      return
    }
    // Live reorder as you drag for real-time feedback.
    const next = [...videos]
    const [item] = next.splice(from, 1)
    next.splice(index, 0, item)
    setVideos(next)
    dragIndex.current = index
    setDragFrom(index)
    setDragOver(index)
    setDirty(true)
  }

  const onDragEnd = () => {
    dragIndex.current = null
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
    const v = videos[index]
    setDraft({ ...v, coverPreview: '', coverFile: null })
    setSlugEdited(true)
    setEditingIndex(index)
  }

  const closeModal = () => {
    setEditingIndex(null)
    setDraft(EMPTY_DRAFT)
  }

  const onNameChange = (name) => {
    setDraft((d) => ({
      ...d,
      name,
      slug: slugEdited ? d.slug : slugify(name),
    }))
  }

  const onCoverFile = (file) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setDraft((d) => ({
        ...d,
        coverFile: file,
        coverPreview: reader.result,
        cover: file.name.replace(/[^a-zA-Z0-9._-]/g, '-'),
      }))
    }
    reader.readAsDataURL(file)
  }

  const duplicateSlug = () => {
    if (!draft.slug) return false
    return videos.some((v, i) => v.slug === draft.slug && i !== editingIndex)
  }

  const draftErrors = () => {
    const errs = {}
    if (!draft.name.trim()) errs.name = 'Name is required.'
    if (!draft.slug.trim()) errs.slug = 'Slug is required.'
    else if (duplicateSlug()) errs.slug = 'That slug is already used.'
    if (!draft.source.trim()) errs.source = 'Video source URL is required.'
    if (!draft.cover.trim() && !draft.coverFile) errs.cover = 'A cover image is required.'
    return errs
  }

  const saveDraft = async () => {
    const errs = draftErrors()
    if (Object.keys(errs).length) {
      setDraft((d) => ({ ...d, _errors: errs }))
      return
    }

    let coverName = draft.cover.trim()
    try {
      setBusy(true)
      if (draft.coverFile) {
        setStatus({ kind: 'muted', text: 'Uploading cover…' })
        const r = await fetch('/api/upload-cover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: coverName, dataUrl: draft.coverPreview }),
        })
        const data = await r.json()
        if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
        coverName = data.filename
      }
    } catch (err) {
      setBusy(false)
      setStatus({ kind: 'err', text: `Cover upload failed: ${err.message}` })
      return
    }
    setBusy(false)

    const entry = {
      slug: draft.slug.trim(),
      name: draft.name.trim(),
      cover: coverName,
      source: draft.source.trim(),
    }

    if (editingIndex === 'new') {
      setVideos((vs) => [...vs, entry])
    } else {
      setVideos((vs) => vs.map((v, i) => (i === editingIndex ? entry : v)))
    }
    markDirty()
    closeModal()
  }

  const deleteVideo = (index) => {
    const v = videos[index]
    if (!window.confirm(`Remove "${v.name}" from the grid?`)) return
    setVideos((vs) => vs.filter((_, i) => i !== index))
    markDirty()
  }

  // ---- Save / commit ----
  const save = async () => {
    setBusy(true)
    setStatus({ kind: 'muted', text: 'Saving…' })
    try {
      const r = await fetch('/api/videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(videos),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
      setDirty(false)
      setStatus({ kind: 'ok', text: `Saved ${data.count} videos to data/videos.json.` })
      return true
    } catch (err) {
      setStatus({ kind: 'err', text: `Save failed: ${err.message}` })
      return false
    } finally {
      setBusy(false)
    }
  }

  const commit = async () => {
    setBusy(true)
    // Always flush to disk first so the commit reflects what's on screen.
    setStatus({ kind: 'muted', text: 'Saving…' })
    try {
      const r = await fetch('/api/videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(videos),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
      setDirty(false)
    } catch (err) {
      setBusy(false)
      setStatus({ kind: 'err', text: `Save failed: ${err.message}` })
      return
    }

    setStatus({ kind: 'muted', text: push ? 'Committing and pushing…' : 'Committing…' })
    try {
      const r = await fetch('/api/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: commitMessage, push }),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
      if (!data.committed) {
        setStatus({ kind: 'muted', text: data.message || 'Nothing to commit.' })
      } else {
        setStatus({
          kind: 'ok',
          text: data.pushed ? 'Committed and pushed.' : 'Committed. (Not pushed.)',
        })
      }
    } catch (err) {
      setStatus({ kind: 'err', text: `Commit failed: ${err.message}` })
    } finally {
      setBusy(false)
    }
  }

  const reload = async () => {
    if (dirty && !window.confirm('Discard unsaved changes and reload from disk?')) return
    setStatus(null)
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
          <span>Drag tiles to reorder · dev only</span>
        </div>

        <button className={styles.btn} onClick={reload} disabled={busy}>
          Reload
        </button>
        <button
          className={`${styles.btn} ${styles.btnGhost}`}
          onClick={save}
          disabled={busy || !dirty}
        >
          {dirty ? 'Save' : 'Saved'}
        </button>

        <div className={styles.commitRow}>
          <input
            className={styles.msgInput}
            type="text"
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder="Commit message"
            aria-label="Commit message"
          />
          <label className={styles.checkbox}>
            <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} />
            push
          </label>
          <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={commit} disabled={busy}>
            Save &amp; commit
          </button>
        </div>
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
          Unsaved changes.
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
                  <img src={`/covers/${v.cover}`} alt={v.name} />
                ) : (
                  <div className={styles.tileMissing}>No cover</div>
                )}

                <span className={styles.orderBadge}>{i + 1}</span>

                <div className={styles.overlay}>
                  <div className={styles.overlayTop}>
                    <button
                      className={styles.iconBtn}
                      onClick={() => openEdit(i)}
                      title="Edit"
                    >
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
        <div className={styles.modalOverlay} onMouseDown={(e) => e.target === e.currentTarget && closeModal()}>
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
              <label>Slug (URL path)</label>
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
                  <img className={styles.coverPreview} src={draft.coverPreview} alt="New cover preview" />
                ) : draft.cover ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={styles.coverPreview} src={`/covers/${draft.cover}`} alt="Current cover" />
                ) : (
                  <div className={`${styles.coverPreview} ${styles.coverPreviewEmpty}`}>No cover</div>
                )}
                <div>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => onCoverFile(e.target.files?.[0])}
                  />
                  <div className={styles.hint} style={{ marginTop: '0.5em' }}>
                    {draft.cover ? `Saves as /covers/${draft.cover}` : 'Pick an image to upload'}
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
