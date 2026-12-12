// Password-protected visual editor for the homepage, served on the live site.
//
//   https://<your-site>/edit
//
// Two sections, switched by tabs:
//   • Videos  — the work grid (name, slug, Vimeo source, cover image)
//   • Clients — the client logos (name, logo image)
//
// Add, edit, delete and drag-to-reorder against a live preview, then Publish.
// Publishing commits the changes to GitHub (via /api/publish), which triggers a
// Vercel redeploy, so the site updates automatically a minute or so later.
//
// The password is checked server-side and the GitHub token never leaves the
// server, so this page is safe to have on the public site.

import { useEffect, useState } from 'react'
import Head from 'next/head'
import styles from '../styles/Editor.module.css'

// Per-tab configuration keeps the one UI working for both lists.
const TABS = {
  videos: {
    label: 'Videos',
    endpoint: '/api/videos',
    dir: 'covers', // public/<dir>/<file>
    assetField: 'cover', // the item field that holds the image filename
    fields: ['name', 'slug', 'source', 'cover'],
    noun: 'video',
  },
  clients: {
    label: 'Clients',
    endpoint: '/api/clients',
    dir: 'clients',
    assetField: 'logo',
    fields: ['name', 'logo'],
    noun: 'client',
  },
}

const EMPTY_DRAFT = { name: '', slug: '', source: '', asset: '', assetPreview: '', assetFile: null }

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

  // ---- Data (per list) ----
  const [videos, setVideos] = useState(null)
  const [clients, setClients] = useState(null)
  const [errVideos, setErrVideos] = useState('')
  const [errClients, setErrClients] = useState('')
  const [dirtyVideos, setDirtyVideos] = useState(false)
  const [dirtyClients, setDirtyClients] = useState(false)

  // New images added this session but not committed: filename -> dataURL
  const [pendingCovers, setPendingCovers] = useState({})
  const [pendingLogos, setPendingLogos] = useState({})

  const [activeTab, setActiveTab] = useState('videos')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null) // { kind, text }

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

  // Load both lists once authed.
  useEffect(() => {
    if (!authed) return
    const load = (endpoint, setData, setErr) => {
      setData(null)
      setErr('')
      fetch(endpoint)
        .then(async (r) => {
          if (!r.ok) throw new Error((await r.json()).error || `HTTP ${r.status}`)
          return r.json()
        })
        .then(setData)
        .catch((e) => setErr(e.message))
    }
    load('/api/videos', setVideos, setErrVideos)
    load('/api/clients', setClients, setErrClients)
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
    setClients(null)
  }

  // ---- Login screen ----
  if (!authed) {
    return (
      <div className={styles.page}>
        <Head>
          <title>Editor — McM Sound</title>
          <meta name="robots" content="noindex" />
        </Head>
        <div className={styles.prodNotice}>
          <h2>Editor</h2>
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

  // ---- Active-tab bindings ----
  const cfg = TABS[activeTab]
  const isVideos = activeTab === 'videos'
  const items = isVideos ? videos : clients
  const setItems = isVideos ? setVideos : setClients
  const err = isVideos ? errVideos : errClients
  const setDirtyCurrent = isVideos ? setDirtyVideos : setDirtyClients
  const pending = isVideos ? pendingCovers : pendingLogos
  const setPending = isVideos ? setPendingCovers : setPendingLogos
  const dirty = dirtyVideos || dirtyClients

  const assetSrc = (filename) => pending[filename] || `/${cfg.dir}/${filename}`

  const markDirty = () => {
    setDirtyCurrent(true)
    setStatus(null)
  }

  const moveItem = (from, to) => {
    if (to < 0 || to >= items.length || from === to) return
    const next = [...items]
    const [it] = next.splice(from, 1)
    next.splice(to, 0, it)
    setItems(next)
    markDirty()
  }

  // ---- Drag and drop ----
  const onDragStart = (index) => setDragFrom(index)

  const onDragEnterTile = (index) => {
    if (dragFrom === null || dragFrom === index) {
      setDragOver(index)
      return
    }
    const next = [...items]
    const [it] = next.splice(dragFrom, 1)
    next.splice(index, 0, it)
    setItems(next)
    setDragFrom(index)
    setDragOver(index)
    setDirtyCurrent(true)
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
    const it = items[index]
    setDraft({
      name: it.name || '',
      slug: it.slug || '',
      source: it.source || '',
      asset: it[cfg.assetField] || '',
      assetPreview: '',
      assetFile: null,
    })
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

  const onAssetFile = (file) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () =>
      setDraft((d) => ({
        ...d,
        assetFile: file,
        assetPreview: reader.result,
        asset: file.name.replace(/[^a-zA-Z0-9._-]/g, '-'),
      }))
    reader.readAsDataURL(file)
  }

  const duplicateName = () =>
    draft.name && items.some((it, i) => it.name === draft.name.trim() && i !== editingIndex)

  const duplicateSlug = () =>
    draft.slug && items.some((it, i) => it.slug === draft.slug && i !== editingIndex)

  const draftErrors = () => {
    const e = {}
    if (!draft.name.trim()) e.name = 'Name is required.'
    else if (!isVideos && duplicateName()) e.name = 'That name is already used.'
    if (isVideos) {
      if (!draft.slug.trim()) e.slug = 'Slug is required.'
      else if (duplicateSlug()) e.slug = 'That slug is already used.'
      if (!draft.source.trim()) e.source = 'Video source URL is required.'
    }
    if (!draft.asset.trim() && !draft.assetFile) {
      e.asset = `A ${isVideos ? 'cover' : 'logo'} image is required.`
    }
    return e
  }

  const saveDraft = () => {
    const errs = draftErrors()
    if (Object.keys(errs).length) {
      setDraft((d) => ({ ...d, _errors: errs }))
      return
    }

    const assetName = draft.asset.trim()
    if (draft.assetFile && draft.assetPreview) {
      setPending((p) => ({ ...p, [assetName]: draft.assetPreview }))
    }

    const entry = isVideos
      ? { slug: draft.slug.trim(), name: draft.name.trim(), cover: assetName, source: draft.source.trim() }
      : { name: draft.name.trim(), logo: assetName }

    if (editingIndex === 'new') setItems((xs) => [...xs, entry])
    else setItems((xs) => xs.map((x, i) => (i === editingIndex ? entry : x)))

    markDirty()
    closeModal()
  }

  const deleteItem = (index) => {
    if (!window.confirm(`Remove "${items[index].name}"?`)) return
    setItems((xs) => xs.filter((_, i) => i !== index))
    markDirty()
  }

  // ---- Publish (both lists in one commit) ----
  const publish = async () => {
    setBusy(true)
    setStatus({ kind: 'muted', text: 'Publishing…' })

    const body = { password }

    if (videos) {
      body.videos = videos
      const used = new Set(videos.map((v) => v.cover))
      body.newCovers = Object.entries(pendingCovers)
        .filter(([name]) => used.has(name))
        .map(([filename, dataUrl]) => ({ filename, dataUrl }))
    }
    if (clients) {
      body.clients = clients
      const used = new Set(clients.map((c) => c.logo))
      body.newClientLogos = Object.entries(pendingLogos)
        .filter(([name]) => used.has(name))
        .map(([filename, dataUrl]) => ({ filename, dataUrl }))
    }

    try {
      const r = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await r.json()
      if (r.status === 401) {
        logout()
        throw new Error('Session expired — please unlock again.')
      }
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
      setDirtyVideos(false)
      setDirtyClients(false)
      const bits = []
      if (data.videos != null) bits.push(`${data.videos} videos`)
      if (data.clients != null) bits.push(`${data.clients} clients`)
      setStatus({
        kind: 'ok',
        text: `Published ${bits.join(' & ')}${
          data.images ? ` (${data.images} new image${data.images > 1 ? 's' : ''})` : ''
        }. Your site will update in about a minute.`,
      })
    } catch (err2) {
      setStatus({ kind: 'err', text: `Publish failed: ${err2.message}` })
    } finally {
      setBusy(false)
    }
  }

  const reload = async () => {
    if (dirty && !window.confirm('Discard unpublished changes and reload the live lists?')) return
    setStatus(null)
    setPendingCovers({})
    setPendingLogos({})
    setDirtyVideos(false)
    setDirtyClients(false)
    const load = (endpoint, setData, setErr) => {
      setData(null)
      setErr('')
      fetch(endpoint)
        .then(async (r) => {
          if (!r.ok) throw new Error((await r.json()).error || `HTTP ${r.status}`)
          return r.json()
        })
        .then(setData)
        .catch((e) => setErr(e.message))
    }
    load('/api/videos', setVideos, setErrVideos)
    load('/api/clients', setClients, setErrClients)
  }

  // ---- Render ----
  const errs = editingIndex !== null ? draft._errors || {} : {}

  return (
    <div className={styles.page}>
      <Head>
        <title>Editor — McM Sound</title>
        <meta name="robots" content="noindex" />
      </Head>

      <div className={styles.toolbar}>
        <div className={styles.title}>
          <strong>Editor</strong>
          <span>Drag to reorder · changes go live when you publish</span>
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

      {/* Tabs */}
      <div className={styles.tabs}>
        {Object.entries(TABS).map(([key, t]) => {
          const list = key === 'videos' ? videos : clients
          const tabDirty = key === 'videos' ? dirtyVideos : dirtyClients
          return (
            <button
              key={key}
              className={`${styles.tab} ${activeTab === key ? styles.tabActive : ''}`}
              onClick={() => {
                setActiveTab(key)
                setStatus(null)
              }}
            >
              {t.label}
              {list ? ` (${list.length})` : ''}
              {tabDirty && <span className={styles.tabDot} />}
            </button>
          )
        })}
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
          + Add {cfg.noun}
        </button>
        <span className={styles.hint}>
          {items ? `${items.length} ${cfg.label.toLowerCase()}` : ''} · hover a tile to edit, delete
          or nudge its position
        </span>
      </div>

      {err && <div className={`${styles.status} ${styles.statusErr}`}>Could not load: {err}</div>}

      {!items && !err && <div className={styles.loading}>Loading…</div>}

      {items && (
        <div className={styles.gridWrapper}>
          <div className={isVideos ? styles.grid : styles.logoGrid}>
            {items.map((it, i) => {
              const file = it[cfg.assetField]
              return (
                <div
                  key={`${file}-${i}`}
                  className={`${isVideos ? styles.tile : styles.logoTile} ${
                    dragFrom === i ? styles.dragging : ''
                  } ${dragOver === i ? styles.dragOver : ''}`}
                  draggable
                  onDragStart={() => onDragStart(i)}
                  onDragEnter={() => onDragEnterTile(i)}
                  onDragOver={(e) => e.preventDefault()}
                  onDragEnd={onDragEnd}
                  onDrop={(e) => e.preventDefault()}
                >
                  {file ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={assetSrc(file)} alt={it.name} />
                  ) : (
                    <div className={styles.tileMissing}>No image</div>
                  )}

                  <span className={styles.orderBadge}>{i + 1}</span>

                  <div className={styles.overlay}>
                    <div className={styles.overlayTop}>
                      <button className={styles.iconBtn} onClick={() => openEdit(i)} title="Edit">
                        Edit
                      </button>
                      <button
                        className={`${styles.iconBtn} ${styles.danger}`}
                        onClick={() => deleteItem(i)}
                        title="Delete"
                      >
                        Delete
                      </button>
                    </div>
                    <div className={styles.overlayBottom}>
                      <div className={styles.meta}>
                        <div className={styles.name}>{it.name}</div>
                        {isVideos && <div className={styles.slug}>/{it.slug}</div>}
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
                          disabled={i === items.length - 1}
                          title="Move later"
                        >
                          →
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {editingIndex !== null && (
        <div
          className={styles.modalOverlay}
          onMouseDown={(e) => e.target === e.currentTarget && closeModal()}
        >
          <div className={styles.modal}>
            <h2>
              {editingIndex === 'new' ? 'Add' : 'Edit'} {cfg.noun}
            </h2>

            <div className={styles.field}>
              <label>Name</label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => onNameChange(e.target.value)}
                placeholder={isVideos ? 'e.g. FROM Season 4 Tease' : 'e.g. Netflix'}
              />
              {errs.name && <span className={styles.fieldErr}>{errs.name}</span>}
            </div>

            {isVideos && (
              <>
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
              </>
            )}

            <div className={styles.field}>
              <label>{isVideos ? 'Cover image' : 'Logo image (PNG)'}</label>
              <div className={styles.coverRow}>
                {draft.assetPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className={isVideos ? styles.coverPreview : styles.logoPreview}
                    src={draft.assetPreview}
                    alt="New image"
                  />
                ) : draft.asset ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className={isVideos ? styles.coverPreview : styles.logoPreview}
                    src={assetSrc(draft.asset)}
                    alt="Current image"
                  />
                ) : (
                  <div
                    className={`${isVideos ? styles.coverPreview : styles.logoPreview} ${styles.coverPreviewEmpty}`}
                  >
                    None
                  </div>
                )}
                <div>
                  <input type="file" accept="image/*" onChange={(e) => onAssetFile(e.target.files?.[0])} />
                  <div className={styles.hint} style={{ marginTop: '0.5em' }}>
                    {draft.assetFile
                      ? `Uploads as /${cfg.dir}/${draft.asset} when you publish`
                      : draft.asset
                      ? `Using /${cfg.dir}/${draft.asset}`
                      : 'Pick an image to upload'}
                  </div>
                </div>
              </div>
              {errs.asset && <span className={styles.fieldErr}>{errs.asset}</span>}
            </div>

            <div className={styles.modalActions}>
              <button className={`${styles.btn} ${styles.btnGhost}`} onClick={closeModal} disabled={busy}>
                Cancel
              </button>
              <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={saveDraft} disabled={busy}>
                {editingIndex === 'new' ? 'Add' : 'Save changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
