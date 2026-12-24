import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SkydiveBridge } from '../../shared/api'
import { formatMs } from '../../shared/metrics'
import type {
  AppSettings,
  AppState,
  ModelOption,
  PreviewFrame,
  ProviderKind,
  ProviderProfile,
  SessionRecord,
  SessionSnapshot
} from '../../shared/types'
import { Wordmark, BrandMark } from './Brand'
import { DemoApp } from './DemoApp'
import { LatencyTape } from './LatencyTape'

type Tab = 'session' | 'logbook' | 'brains' | 'instructions' | 'capabilities'

const NAV: Array<{ id: Tab; label: string; hint: string }> = [
  { id: 'session', label: 'Session', hint: 'Start and steer' },
  { id: 'logbook', label: 'Logbook', hint: 'Past sessions' },
  { id: 'brains', label: 'Brains', hint: 'Providers and models' },
  { id: 'instructions', label: 'Instructions', hint: 'Habits and guardrails' },
  { id: 'capabilities', label: 'Capabilities', hint: 'Linux tools and permissions' }
]

const STATUS_COPY: Record<SessionSnapshot['status'], string> = {
  idle: 'Not armed',
  ready: 'Ready',
  running: 'Working',
  review: 'Review',
  paused: 'Paused',
  error: 'Error'
}

const OUTCOME_COPY: Record<SessionRecord['outcome'], string> = {
  done: 'Done',
  asked: 'Waiting',
  stopped: 'Stopped',
  error: 'Error',
  limit: 'Paused'
}

interface ProfileTest {
  kind: 'connection' | 'vision' | 'models'
  ok: boolean
  message: string
}

function QuickPreset(kind: ProviderKind, current: ProviderProfile): Partial<ProviderProfile> {
  if (kind === 'openrouter') {
    return {
      kind,
      name: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: current.model.trim() === '' ? 'openai/gpt-6.1-terra' : current.model,
      preferLowLatency: true,
      lowReasoning: true
    }
  }
  if (kind === 'tokenrouter') {
    return {
      kind,
      name: 'TokenRouter',
      baseUrl: 'https://api.tokenrouter.io/v1',
      preferLowLatency: false,
      lowReasoning: false
    }
  }
  return { kind, preferLowLatency: false, lowReasoning: false }
}

function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000))
  if (seconds < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(timestamp).toLocaleDateString()
}

export function FlightDeck({ bridge }: { bridge: SkydiveBridge }): React.JSX.Element {
  const [app, setApp] = useState<AppState | null>(null)
  const [draft, setDraft] = useState<AppSettings | null>(null)
  const [tab, setTab] = useState<Tab>('session')
  const [preview, setPreview] = useState<PreviewFrame | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [demo, setDemo] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [selectedProfileId, setSelectedProfileId] = useState('')
  const [profileTest, setProfileTest] = useState<ProfileTest | null>(null)
  const [models, setModels] = useState<ModelOption[]>([])
  const dirtyRef = useRef(false)
  const transcriptRef = useRef<HTMLDivElement>(null)

  const markDirty = useCallback((value: boolean) => {
    dirtyRef.current = value
    setDirty(value)
  }, [])

  const applyState = useCallback(
    (state: AppState, replaceDraft: boolean) => {
      setApp(state)
      if (replaceDraft) {
        setDraft(state.settings)
        markDirty(false)
        setSelectedProfileId((previous) => {
          if (previous && state.settings.profiles.some((profile) => profile.id === previous)) return previous
          return state.settings.activeProfileId || state.settings.profiles[0]?.id || ''
        })
      }
    },
    [markDirty]
  )

  const refreshAppOnly = useCallback(async () => {
    try {
      const state = await bridge.getState()
      applyState(state, !dirtyRef.current)
    } catch {
      // Keep the current view if the main process is busy.
    }
  }, [applyState, bridge])

  useEffect(() => {
    let mounted = true
    void bridge
      .getState()
      .then((state) => {
        if (mounted) applyState(state, true)
      })
      .catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)))
    const offSession = bridge.onSession((snapshot) => {
      setApp((previous) => (previous ? { ...previous, snapshot } : previous))
    })
    const offPreview = bridge.onPreview((frame) => {
      setPreview(frame)
      setApp((previous) => {
        if (!previous) return previous
        if (previous.snapshot.armed) return previous
        return previous
      })
    })
    const onFocus = (): void => {
      void refreshAppOnly()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      mounted = false
      offSession()
      offPreview()
      window.removeEventListener('focus', onFocus)
    }
  }, [applyState, bridge, refreshAppOnly])

  useEffect(() => {
    if (tab === 'logbook' || tab === 'capabilities') void refreshAppOnly()
  }, [refreshAppOnly, tab])

  const snapshot = app?.snapshot
  const armed = snapshot?.armed ?? false

  useEffect(() => {
    if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight
  }, [snapshot?.transcript.length])

  const updateDraft = (next: AppSettings): void => {
    setDraft(next)
    markDirty(true)
    setNotice(null)
  }

  const saveDraft = async (next?: AppSettings): Promise<AppSettings | null> => {
    const toSave = next ?? draft
    if (!toSave) return null
    setBusy('save')
    setNotice(null)
    try {
      const state = await bridge.saveSettings(toSave)
      applyState(state, true)
      setNotice('Saved on this device.')
      return state.settings
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
      return null
    } finally {
      setBusy(null)
    }
  }

  const startSession = async (prefill?: string): Promise<void> => {
    if (!draft || busy) return
    const active = draft.profiles.find((profile) => profile.id === draft.activeProfileId) ?? draft.profiles[0]
    if (!active) {
      setTab('brains')
      setNotice('Add a brain before starting a session.')
      return
    }
    if (!active.model.trim()) {
      setTab('brains')
      setSelectedProfileId(active.id)
      setNotice(`Choose a model for ${active.name || 'the active brain'}.`)
      return
    }
    if (!active.apiKey?.trim() && !active.hasKey) {
      setTab('brains')
      setSelectedProfileId(active.id)
      setNotice(`Add an API key for ${active.name || 'the active brain'}. Keys stay on this device.`)
      return
    }
    setBusy('arm')
    setNotice(null)
    try {
      let saved = draft
      if (dirty) {
        const result = await bridge.saveSettings(draft)
        applyState(result, true)
        saved = result.settings
        setDraft(result.settings)
        markDirty(false)
      }
      void saved
      const result = await bridge.arm(prefill)
      if (!result.ok) setNotice(result.message ?? 'Could not start the session.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const selectedProfile = useMemo(() => {
    if (!draft) return null
    return draft.profiles.find((profile) => profile.id === selectedProfileId) ?? draft.profiles[0] ?? null
  }, [draft, selectedProfileId])

  const selectedModel = useMemo(
    () => (selectedProfile ? models.find((model) => model.id === selectedProfile.model) ?? null : null),
    [models, selectedProfile]
  )

  if (demo) {
    return <DemoApp embedded onBack={() => setDemo(false)} />
  }

  if (!app || !draft) {
    return (
      <div className="boot">
        <BrandMark size={38} />
        <span>Opening Flight Deck…</span>
      </div>
    )
  }

  const activeProfile = draft.profiles.find((profile) => profile.id === draft.activeProfileId) ?? draft.profiles[0] ?? null
  const activeHasKey = Boolean(activeProfile && (activeProfile.apiKey?.trim() || activeProfile.hasKey))
  const activeReady = Boolean(activeProfile && activeProfile.model.trim() && activeHasKey)
  const inputCapability = app.capabilities.find((capability) => capability.id === 'input')
  const problems = app.capabilities.filter((capability) => !capability.ok)

  const updateProfile = (patch: Partial<ProviderProfile>): void => {
    if (!draft || !selectedProfile) return
    updateDraft({
      ...draft,
      profiles: draft.profiles.map((profile) => (profile.id === selectedProfile.id ? { ...profile, ...patch } : profile))
    })
    setProfileTest(null)
  }

  const changePreset = (kind: ProviderKind): void => {
    if (!draft || !selectedProfile) return
    updateProfile(QuickPreset(kind, selectedProfile))
    setModels([])
  }

  const addProfile = (): void => {
    if (!draft) return
    const profile: ProviderProfile = {
      id: `profile-${Date.now().toString(36)}`,
      name: 'Custom brain',
      kind: 'custom',
      baseUrl: 'https://',
      model: '',
      apiKey: '',
      hasKey: false,
      preferLowLatency: false,
      lowReasoning: false
    }
    updateDraft({ ...draft, profiles: [...draft.profiles, profile] })
    setSelectedProfileId(profile.id)
    setModels([])
    setProfileTest(null)
  }

  const removeProfile = (id: string): void => {
    if (!draft || draft.profiles.length <= 1) return
    const remaining = draft.profiles.filter((profile) => profile.id !== id)
    const activeProfileId = draft.activeProfileId === id ? remaining[0]?.id ?? '' : draft.activeProfileId
    updateDraft({ ...draft, profiles: remaining, activeProfileId })
    setSelectedProfileId(remaining[0]?.id ?? '')
    setModels([])
    setProfileTest(null)
  }

  const testProfile = async (kind: 'connection' | 'vision' | 'models'): Promise<void> => {
    if (!selectedProfile || busy) return
    const busyKey = kind === 'connection' ? 'test-profile' : kind === 'vision' ? 'test-vision' : 'models'
    setBusy(busyKey)
    setProfileTest(null)
    try {
      if (kind === 'models') {
        const result = await bridge.listModels(selectedProfile)
        setModels(result.models)
        setProfileTest({ kind, ok: result.ok, message: result.message })
      } else {
        const result = kind === 'connection' ? await bridge.testProfile(selectedProfile) : await bridge.testVision(selectedProfile)
        setProfileTest({ kind, ok: result.ok, message: result.message })
      }
    } catch (error) {
      setProfileTest({ kind, ok: false, message: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(null)
    }
  }

  const selectTab = (next: Tab): void => {
    setTab(next)
    setNotice(null)
    setProfileTest(null)
  }

  const headerTitle = tab === 'session' ? (armed ? 'Live session' : 'Flight Deck') : NAV.find((item) => item.id === tab)?.label ?? ''

  return (
    <div className="deck">
      <aside className="rail">
        <Wordmark />
        <nav className="nav" aria-label="Sections">
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${tab === item.id ? 'is-active' : ''}`}
              onClick={() => selectTab(item.id)}
            >
              <span className="nav-label">{item.label}</span>
              <span className="nav-hint">{item.hint}</span>
            </button>
          ))}
        </nav>
        <div className="rail-foot">
          <div className={`session-chip session-chip--${snapshot?.status ?? 'idle'}`}>
            <span className="session-chip-dot" aria-hidden="true" />
            {STATUS_COPY[snapshot?.status ?? 'idle']}
          </div>
          <p className="rail-version">v{app.version} · Linux</p>
          <p className="rail-note">Independent project. Not affiliated with OpenAI.</p>
        </div>
      </aside>

      <main className="deck-main">
        <header className="deck-head">
          <div>
            <h1 className="deck-title">{headerTitle}</h1>
            <p className="deck-sub">
              {tab === 'brains'
                ? 'OpenRouter, TokenRouter, or any OpenAI-compatible vision model.'
                : tab === 'instructions'
                  ? 'Standing instructions and the safety pause.'
                  : tab === 'capabilities'
                    ? 'What this Linux desktop can do right now.'
                    : tab === 'logbook'
                      ? 'Your sessions on this machine. No screenshots are saved here.'
                      : armed
                        ? 'The HUD is on top of your screen. The command bar takes the next instruction.'
                        : 'A latency-first desktop agent for Linux.'}
            </p>
          </div>
          <div className="deck-head-actions">
            {dirty && (
              <button type="button" className="btn btn-primary" onClick={() => void saveDraft()} disabled={busy !== null}>
                {busy === 'save' ? 'Saving…' : 'Save changes'}
              </button>
            )}
            {armed && (
              <button type="button" className="btn btn-ghost" onClick={() => void bridge.showDeck()}>
                Live
              </button>
            )}
          </div>
        </header>

        <div className="deck-body">
          {notice && (
            <div className={`notice ${notice.startsWith('Saved') ? 'notice--ok' : 'notice--bad'}`} role="status">
              {notice}
            </div>
          )}

          {tab === 'session' && (
            <SessionView
              app={app}
              bridge={bridge}
              snapshot={snapshot}
              preview={preview}
              activeProfile={activeProfile}
              activeReady={activeReady}
              inputCapability={inputCapability}
              problems={problems}
              busy={busy}
              transcriptRef={transcriptRef}
              onStart={(prefill) => void startSession(prefill)}
              onOpenBrains={() => {
                selectTab('brains')
                if (activeProfile) setSelectedProfileId(activeProfile.id)
              }}
              onOpenDemo={() => setDemo(true)}
              onOpenTab={selectTab}
            />
          )}

          {tab === 'logbook' && <LogbookView history={app.history} onRefresh={() => void refreshAppOnly()} onStart={() => selectTab('session')} />}

          {tab === 'brains' && (
            <BrainsView
              draft={draft}
              selectedProfile={selectedProfile}
              selectedModel={selectedModel}
              models={models}
              profileTest={profileTest}
              busy={busy}
              dirty={dirty}
              onSelectProfile={(id) => {
                setSelectedProfileId(id)
                setProfileTest(null)
                setModels([])
              }}
              onUpdateProfile={updateProfile}
              onChangePreset={changePreset}
              onAddProfile={addProfile}
              onRemoveProfile={removeProfile}
              onSetActive={(id) => updateDraft({ ...draft, activeProfileId: id })}
              onTest={(kind) => void testProfile(kind)}
              onLoadModels={() => void testProfile('models')}
              onSave={() => void saveDraft()}
            />
          )}

          {tab === 'instructions' && (
            <InstructionsView
              draft={draft}
              busy={busy}
              onChange={updateDraft}
              onSave={() => void saveDraft()}
            />
          )}

          {tab === 'capabilities' && (
            <CapabilitiesView app={app} onRefresh={() => void refreshAppOnly()} onOpenSession={() => selectTab('session')} />
          )}
        </div>
      </main>
    </div>
  )
}

interface SessionViewProps {
  app: AppState
  bridge: SkydiveBridge
  snapshot: SessionSnapshot | undefined
  preview: PreviewFrame | null
  activeProfile: ProviderProfile | null
  activeReady: boolean
  inputCapability: AppState['capabilities'][number] | undefined
  problems: AppState['capabilities']
  busy: string | null
  transcriptRef: React.RefObject<HTMLDivElement | null>
  onStart: (prefill?: string) => void
  onOpenBrains: () => void
  onOpenDemo: () => void
  onOpenTab: (tab: Tab) => void
}

function SessionView({
  app,
  bridge,
  snapshot,
  preview,
  activeProfile,
  activeReady,
  inputCapability,
  problems,
  busy,
  transcriptRef,
  onStart,
  onOpenBrains,
  onOpenDemo,
  onOpenTab
}: SessionViewProps): React.JSX.Element {
  const armed = snapshot?.armed ?? false
  const status = snapshot?.status ?? 'idle'
  const working = status === 'running' || status === 'paused' || status === 'review'
  const statusLabel = STATUS_COPY[status]
  const suggestions = [
    'Open a text editor and type a short note, then save it',
    'Find a file in your file manager and show me where it is',
    'Switch to my browser and open a new tab'
  ]

  if (armed) {
    const review = snapshot?.review
    return (
      <div className="session-live">
        <div className="live-grid">
          <section className="panel preview-panel" aria-label="Screen preview">
            <div className="panel-head">
              <h2>Screen preview</h2>
              <span className={`state-pill state-pill--${status}`}>{statusLabel}</span>
            </div>
            <div className="preview-frame">
              {preview ? (
                <img src={preview.dataUrl} alt="Latest frame from the primary display" className="preview-img" />
              ) : (
                <div className="preview-empty">
                  <span>Waiting for the next frame…</span>
                  <small>Frames stay in memory. Nothing is saved to disk.</small>
                </div>
              )}
            </div>
            <div className="preview-meta">
              <span>{app.driver === 'wayland' ? 'Wayland driver' : app.driver === 'x11' ? 'X11 driver' : 'No input driver'}</span>
              <span>{app.settings.captureWidth} px frames</span>
              <span>{activeProfile?.name ?? 'No brain'}</span>
            </div>
          </section>

          <div className="live-side">
            <section className="panel instrument-panel">
              <LatencyTape value={snapshot?.lastLatencyMs ?? null} label="Time to first action" size="large" />
              <div className="stat-row">
                <div>
                  <span className="stat-value">{formatMs(snapshot?.p50 ?? null)}</span>
                  <span className="stat-label">p50</span>
                </div>
                <div>
                  <span className="stat-value">{formatMs(snapshot?.p95 ?? null)}</span>
                  <span className="stat-label">p95</span>
                </div>
                <div>
                  <span className="stat-value">{snapshot?.step ?? 0}</span>
                  <span className="stat-label">steps</span>
                </div>
                <div>
                  <span className="stat-value">{snapshot?.actions ?? 0}</span>
                  <span className="stat-label">actions</span>
                </div>
              </div>
              <p className="instrument-goal">{snapshot?.goal ? `Task: ${snapshot.goal}` : 'No task yet — open the command bar and tell Skydive what to do.'}</p>
              {snapshot?.notice && <p className="instrument-notice">{snapshot.notice}</p>}
            </section>

            {review && (
              <section className="panel review-panel" role="alertdialog" aria-label="Review before continuing">
                <span className="review-kicker">Check before it happens</span>
                <p className="review-summary">{review.summary}</p>
                <div className="review-actions">
                  <button type="button" className="btn btn-primary" onClick={() => void bridge.approve()}>
                    Approve now
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => void bridge.decline()}>
                    Cancel
                  </button>
                </div>
                <small>It goes ahead automatically when the countdown in the HUD reaches zero.</small>
              </section>
            )}

            <section className="panel live-controls">
              <button type="button" className="btn btn-primary" onClick={() => void bridge.openComposer()}>
                Open command bar
              </button>
              {status === 'running' && (
                <button type="button" className="btn" onClick={() => void bridge.pause()}>
                  Pause
                </button>
              )}
              {status === 'paused' && (
                <button type="button" className="btn" onClick={() => void bridge.resume()}>
                  Resume
                </button>
              )}
              {working && (
                <button type="button" className="btn" onClick={() => void bridge.stopTask()}>
                  Stop task
                </button>
              )}
              <button type="button" className="btn btn-ghost" onClick={() => void bridge.hideDeck()}>
                Hide Flight Deck
              </button>
              <button type="button" className="btn btn-ghost btn-danger" onClick={() => void bridge.disarm()}>
                End session
              </button>
            </section>
          </div>
        </div>

        <section className="panel transcript-panel">
          <div className="panel-head">
            <h2>Session log</h2>
            <span className="panel-meta">{snapshot?.transcript.length ?? 0} lines · HUD returns to the top of the screen when you send a command</span>
          </div>
          <div className="transcript" ref={transcriptRef} aria-live="polite">
            {(snapshot?.transcript.length ?? 0) === 0 ? (
              <p className="empty-line">Nothing yet. Open the command bar and tell Skydive what to do.</p>
            ) : (
              snapshot?.transcript.map((line) => (
                <div key={line.id} className={`line line--${line.role}`}>
                  <span className="line-role">{line.role === 'user' ? 'You' : line.role === 'agent' ? 'Skydive' : line.role === 'action' ? 'Action' : line.role === 'result' ? 'Result' : 'System'}</span>
                  <span className="line-text">{line.text}</span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    )
  }

  const capabilityOk = app.capabilities.filter((capability) => capability.ok).length
  return (
    <div className="session-home">
      <section className="hero-grid">
        <div className="hero-copy">
          <h2 className="hero-title">
            Tell it what to do.
            <span>Watch it happen.</span>
          </h2>
          <p className="hero-lede">
            Skydive watches your primary screen and operates your mouse, keyboard and windows. Every command runs the moment
            the model writes its line — and sending, deleting or submitting pauses for your review first.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onStart()} disabled={busy !== null}>
              {busy === 'arm' ? 'Starting…' : 'Start session'}
            </button>
            <button type="button" className="btn btn-ghost btn-lg" onClick={onOpenDemo}>
              Try the demo
            </button>
          </div>
          <p className="hero-keys">
            <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Space</kbd> opens the command bar from anywhere · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd> stops
          </p>
        </div>
        <div className="panel hero-instrument">
          <LatencyTape value={snapshot?.lastLatencyMs ?? null} label="Last measured time to first action" size="large" />
          <p className="instrument-copy">
            This tape shows real measurements from this machine once a task has run. In the demo it shows the demo&apos;s own
            measured step times.
          </p>
          <div className="metric-strip">
            <div>
              <span className="metric-value">{formatMs(snapshot?.p50 ?? null)}</span>
              <span className="metric-label">p50 so far</span>
            </div>
            <div>
              <span className="metric-value">{formatMs(snapshot?.p95 ?? null)}</span>
              <span className="metric-label">p95 so far</span>
            </div>
            <div>
              <span className="metric-value">{snapshot?.step ?? 0}</span>
              <span className="metric-label">steps</span>
            </div>
          </div>
        </div>
      </section>

      <section className="setup-grid" aria-label="Readiness">
        <div className="panel setup-card">
          <div className="setup-head">
            <span className="setup-label">Brain</span>
            <span className={`setup-mark ${activeReady ? 'is-ok' : 'is-warn'}`}>{activeReady ? 'Ready' : 'Needs setup'}</span>
          </div>
          {activeProfile ? (
            <>
              <strong className="setup-title">{activeProfile.name}</strong>
              <span className="setup-detail">{activeProfile.model || 'No model selected'}</span>
              <span className="setup-detail">{activeHasKeyText(activeProfile)}</span>
            </>
          ) : (
            <span className="setup-detail">No provider configured.</span>
          )}
          <button type="button" className="text-link" onClick={onOpenBrains}>
            Open Brains
          </button>
        </div>

        <div className="panel setup-card">
          <div className="setup-head">
            <span className="setup-label">Desktop</span>
            <span className={`setup-mark ${inputCapability?.ok ? 'is-ok' : 'is-warn'}`}>{inputCapability?.ok ? 'Ready' : 'Check tools'}</span>
          </div>
          <strong className="setup-title">
            {app.sessionType === 'wayland' ? 'Wayland session' : app.sessionType === 'x11' ? 'X11 session' : 'No display session'}
          </strong>
          <span className="setup-detail">
            {app.driver === 'wayland' ? 'ydotool / wtype' : app.driver === 'x11' ? 'xdotool / wmctrl' : 'No input driver'} · {capabilityOk} of {app.capabilities.length} checks ready
          </span>
          <span className="setup-detail">{problems.length === 0 ? 'Screen capture and input are available.' : problems[0]?.detail}</span>
          <button type="button" className="text-link" onClick={() => onOpenTab('capabilities')}>
            Check capabilities
          </button>
        </div>

        <div className="panel setup-card">
          <div className="setup-head">
            <span className="setup-label">Guardrails</span>
            <span className="setup-mark is-ok">On</span>
          </div>
          <strong className="setup-title">{app.settings.confirmSeconds}s review pause</strong>
          <span className="setup-detail">{app.settings.maxSteps} steps per command · {app.settings.captureWidth}px frames</span>
          <span className="setup-detail">Send, submit and delete steps pause unless cancelled.</span>
          <button type="button" className="text-link" onClick={() => onOpenTab('instructions')}>
            Tune instructions
          </button>
        </div>
      </section>

      <section className="quick-starts">
        <span className="quick-label">Try a first command</span>
        <div className="quick-buttons">
          {suggestions.map((suggestion) => (
            <button key={suggestion} type="button" className="chip" onClick={() => onStart(suggestion)} disabled={busy !== null}>
              {suggestion}
            </button>
          ))}
        </div>
      </section>

      <section className="panel steps-panel">
        <h3>How a session runs</h3>
        <ol className="steps-list">
          <li>
            <span className="step-num">1</span>
            <div>
              <strong>Start a session.</strong> The HUD docks at the top of your screen and the command bar opens. The Flight Deck steps aside so your apps keep focus.
            </div>
          </li>
          <li>
            <span className="step-num">2</span>
            <div>
              <strong>Type a command.</strong> Skydive takes the latest frame, streams the model&apos;s next lines, and runs each action as soon as it arrives. The HUD stays out of your way; press the shortcut again to steer.
            </div>
          </li>
          <li>
            <span className="step-num">3</span>
            <div>
              <strong>Stay in control.</strong> Stop ends the task, Pause holds after the current step, and End releases the screen. Nothing is stored except the text log you see in the Logbook.
            </div>
          </li>
        </ol>
      </section>
    </div>
  )
}

function activeHasKeyText(profile: ProviderProfile): string {
  return profile.apiKey?.trim() || profile.hasKey ? 'API key saved on this device' : 'No API key saved yet'
}

interface BrainsViewProps {
  draft: AppSettings
  selectedProfile: ProviderProfile | null
  selectedModel: ModelOption | null
  models: ModelOption[]
  profileTest: ProfileTest | null
  busy: string | null
  dirty: boolean
  onSelectProfile: (id: string) => void
  onUpdateProfile: (patch: Partial<ProviderProfile>) => void
  onChangePreset: (kind: ProviderKind) => void
  onAddProfile: () => void
  onRemoveProfile: (id: string) => void
  onSetActive: (id: string) => void
  onTest: (kind: 'connection' | 'vision') => void
  onLoadModels: () => void
  onSave: () => void
}

function BrainsView({
  draft,
  selectedProfile,
  selectedModel,
  models,
  profileTest,
  busy,
  dirty,
  onSelectProfile,
  onUpdateProfile,
  onChangePreset,
  onAddProfile,
  onRemoveProfile,
  onSetActive,
  onTest,
  onLoadModels,
  onSave
}: BrainsViewProps): React.JSX.Element {
  const selected = draft.profiles.find((profile) => profile.id === selectedProfile?.id) ?? null
  return (
    <div className="brains-grid">
      <div className="brain-list" aria-label="Brains">
        {draft.profiles.map((profile) => {
          const isSelected = profile.id === selected?.id
          return (
            <button
              key={profile.id}
              type="button"
              className={`brain-item ${isSelected ? 'is-selected' : ''}`}
              onClick={() => onSelectProfile(profile.id)}
            >
              <span className={`brain-dot ${profile.id === draft.activeProfileId ? 'is-active' : ''}`} aria-hidden="true" />
              <span className="brain-item-main">
                <strong>{profile.name || 'Untitled brain'}</strong>
                <small>{profile.model || 'No model yet'}</small>
              </span>
              <span className="brain-badges">
                {profile.id === draft.activeProfileId && <span className="pill pill--active">Active</span>}
                {!profile.hasKey && !profile.apiKey?.trim() && <span className="pill pill--warn">No key</span>}
              </span>
            </button>
          )
        })}
        <button type="button" className="btn btn-ghost brain-add" onClick={onAddProfile}>
          Add a brain
        </button>
        <p className="brain-list-note">One key per provider stays on this machine. Switch brains without retyping keys.</p>
      </div>

      {selected && (
        <div className="panel brain-editor">
          <div className="field-row">
            <label className="field">
              <span>Name</span>
              <input value={selected.name} onChange={(event) => onUpdateProfile({ name: event.target.value })} maxLength={60} />
            </label>
            <label className="field">
              <span>Preset</span>
              <select value={selected.kind} onChange={(event) => onChangePreset(event.target.value as ProviderKind)}>
                <option value="openrouter">OpenRouter</option>
                <option value="tokenrouter">TokenRouter</option>
                <option value="custom">Custom OpenAI-compatible</option>
              </select>
            </label>
          </div>

          <label className="field">
            <span>Base URL</span>
            <input
              value={selected.baseUrl}
              onChange={(event) => onUpdateProfile({ baseUrl: event.target.value })}
              placeholder="https://openrouter.ai/api/v1"
              spellCheck={false}
            />
          </label>

          <div className="field-row">
            <label className="field field--grow">
              <span>Model ID</span>
              <input
                value={selected.model}
                onChange={(event) => onUpdateProfile({ model: event.target.value })}
                placeholder={selected.kind === 'openrouter' ? 'openai/gpt-6.1-terra' : 'An image-capable model ID'}
                spellCheck={false}
              />
            </label>
            <div className="field field--button">
              <span>Model list</span>
              <button type="button" className="btn" onClick={onLoadModels} disabled={busy !== null}>
                {busy === 'models' ? 'Loading…' : 'Load models'}
              </button>
            </div>
          </div>

          {models.length > 0 && (
            <label className="field">
              <span>Pick from the loaded list ({models.length})</span>
              <select
                value={models.some((model) => model.id === selected.model) ? selected.model : ''}
                onChange={(event) => {
                  if (event.target.value) onUpdateProfile({ model: event.target.value })
                }}
              >
                <option value="">Keep typing a model ID…</option>
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.id}
                    {model.context ? ` · ${Math.round(model.context / 1000)}k ctx` : ''}
                    {model.promptPrice ? ` · in ${model.promptPrice}` : ''}
                    {model.completionPrice ? ` · out ${model.completionPrice}` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}

          {selectedModel && (
            <p className="field-help field-help--good">
              {selectedModel.modalitiesKnown
                ? 'Listed as accepting images.'
                : 'This gateway does not publish image support in its model list. Run Test vision to confirm.'}
              {selectedModel.context ? ` Context ${selectedModel.context.toLocaleString()} tokens.` : ''}
              {selectedModel.promptPrice ? ` Input ${selectedModel.promptPrice}, output ${selectedModel.completionPrice ?? '—'}.` : ''}
            </p>
          )}

          <label className="field">
            <span>API key</span>
            <input
              type="password"
              value={selected.apiKey ?? ''}
              onChange={(event) => onUpdateProfile({ apiKey: event.target.value })}
              placeholder={selected.hasKey ? 'Saved on this device — type to replace' : 'Paste API key'}
              autoComplete="new-password"
              spellCheck={false}
            />
          </label>
          <p className="field-help">
            Sent only to the base URL above. Never written to logs. {selected.hasKey ? 'A key is saved; leave the field empty to keep it.' : 'No key is saved for this brain yet.'}
          </p>

          {selected.kind === 'openrouter' && (
            <div className="toggle-list">
              <label className="check">
                <input
                  type="checkbox"
                  checked={selected.preferLowLatency}
                  onChange={(event) => onUpdateProfile({ preferLowLatency: event.target.checked })}
                />
                <span>
                  <strong>Prefer the lowest-latency upstream</strong>
                  <small>Adds OpenRouter&apos;s provider sort for latency to every request.</small>
                </span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={selected.lowReasoning}
                  onChange={(event) => onUpdateProfile({ lowReasoning: event.target.checked })}
                />
                <span>
                  <strong>Low reasoning effort</strong>
                  <small>Faster, shorter planning on models that support reasoning effort.</small>
                </span>
              </label>
            </div>
          )}

          {selected.kind === 'tokenrouter' && (
            <p className="field-help">
              TokenRouter documentation names more than one base URL (api.tokenrouter.io and api.tokenrouter.com). Use the base URL and model ID from the key you created, then run <strong>Test vision</strong>.
            </p>
          )}

          <div className="editor-actions">
            <button type="button" className="btn" onClick={() => onTest('connection')} disabled={busy !== null}>
              {busy === 'test-profile' ? 'Checking…' : 'Test connection'}
            </button>
            <button type="button" className="btn" onClick={() => onTest('vision')} disabled={busy !== null}>
              {busy === 'test-vision' ? 'Testing…' : 'Test vision'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onSetActive(selected.id)}
              disabled={selected.id === draft.activeProfileId}
            >
              {selected.id === draft.activeProfileId ? 'Active brain' : 'Use this brain'}
            </button>
            {draft.profiles.length > 1 && (
              <button type="button" className="btn btn-ghost btn-danger" onClick={() => onRemoveProfile(selected.id)}>
                Remove
              </button>
            )}
          </div>

          {profileTest && (
            <div className={`test-result ${profileTest.ok ? 'is-ok' : 'is-bad'}`} role="status">
              <strong>{profileTest.ok ? 'Passed' : 'Not passed'}</strong>
              <span>{profileTest.message}</span>
            </div>
          )}

          <div className="editor-save">
            <button type="button" className="btn btn-primary" onClick={onSave} disabled={busy !== null || !dirty}>
              {busy === 'save' ? 'Saving…' : dirty ? 'Save brains' : 'Saved'}
            </button>
            <span className="field-help">Test buttons use the fields above, including a key you just typed. Save to keep changes.</span>
          </div>
        </div>
      )}
    </div>
  )
}

interface InstructionsViewProps {
  draft: AppSettings
  busy: string | null
  onChange: (next: AppSettings) => void
  onSave: () => void
}

function InstructionsView({ draft, busy, onChange, onSave }: InstructionsViewProps): React.JSX.Element {
  return (
    <div className="settings-grid">
      <section className="panel settings-panel">
        <h2>Standing instructions</h2>
        <p className="panel-lede">Appended to the agent&apos;s system prompt for every task. Keep it short and practical.</p>
        <textarea
          className="textarea"
          rows={7}
          maxLength={2000}
          value={draft.customInstructions}
          onChange={(event) => onChange({ ...draft, customInstructions: event.target.value })}
          placeholder="For example: Use Firefox for web tasks. Prefer keyboard shortcuts. Ask before archiving email."
        />
        <div className="char-count">{draft.customInstructions.length} / 2000</div>
      </section>

      <section className="panel settings-panel">
        <h2>Speed and safety</h2>
        <p className="panel-lede">Applied to the next session you start.</p>
        <label className="field">
          <span>Frame size</span>
          <select value={draft.captureWidth} onChange={(event) => onChange({ ...draft, captureWidth: Number(event.target.value) })}>
            <option value={960}>Fast — 960 px wide (fewer tokens, quicker uploads)</option>
            <option value={1280}>Balanced — 1280 px wide (recommended)</option>
            <option value={1600}>Sharp — 1600 px wide (small text is clearer, slower)</option>
          </select>
        </label>
        <label className="field">
          <span>Review pause before sending, submitting or deleting</span>
          <select value={draft.confirmSeconds} onChange={(event) => onChange({ ...draft, confirmSeconds: Number(event.target.value) })}>
            <option value={3}>3 seconds</option>
            <option value={5}>5 seconds (recommended)</option>
            <option value={8}>8 seconds</option>
            <option value={12}>12 seconds</option>
          </select>
        </label>
        <label className="field">
          <span>Steps per command before pausing</span>
          <select value={draft.maxSteps} onChange={(event) => onChange({ ...draft, maxSteps: Number(event.target.value) })}>
            <option value={15}>15 steps — tighter budget</option>
            <option value={25}>25 steps (recommended)</option>
            <option value={40}>40 steps — longer tasks</option>
          </select>
        </label>
        <p className="field-help">
          The review card counts down in the HUD. Cancel skips the rest of that batch so the agent can check the screen and adapt. Stop always ends the task at once.
        </p>
      </section>

      <div className="settings-save">
        <button type="button" className="btn btn-primary" onClick={onSave} disabled={busy !== null}>
          {busy === 'save' ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </div>
  )
}

function CapabilitiesView({
  app,
  onRefresh,
  onOpenSession
}: {
  app: AppState
  onRefresh: () => void
  onOpenSession: () => void
}): React.JSX.Element {
  return (
    <div className="capabilities">
      <section className="panel capability-panel">
        <div className="panel-head">
          <h2>This machine</h2>
          <button type="button" className="btn btn-ghost" onClick={onRefresh}>
            Check again
          </button>
        </div>
        <div className="cap-summary">
          <div>
            <span className="cap-value">{app.sessionType === 'unknown' ? 'None' : app.sessionType === 'wayland' ? 'Wayland' : 'X11'}</span>
            <span className="cap-label">Display session</span>
          </div>
          <div>
            <span className="cap-value">{app.driver === 'none' ? 'None' : app.driver === 'wayland' ? 'ydotool' : 'xdotool'}</span>
            <span className="cap-label">Input driver</span>
          </div>
          <div>
            <span className="cap-value">{app.capabilities.filter((item) => item.ok).length}/{app.capabilities.length}</span>
            <span className="cap-label">Checks passing</span>
          </div>
        </div>
      </section>

      <div className="cap-list">
        {app.capabilities.map((capability) => (
          <div key={capability.id} className={`panel cap-item ${capability.ok ? 'is-ok' : 'is-bad'}`}>
            <span className="cap-mark" aria-hidden="true">
              {capability.ok ? '✓' : '!'}
            </span>
            <div className="cap-body">
              <strong>{capability.label}</strong>
              <span>{capability.detail}</span>
              {capability.fix && (
                <div className="cap-fix">
                  <span>Run in a terminal:</span>
                  <code>{capability.fix}</code>
                </div>
              )}
            </div>
            <span className="cap-state">{capability.ok ? 'Ready' : 'Missing'}</span>
          </div>
        ))}
      </div>

      <section className="panel tip-panel">
        <h3>Linux tools Skydive uses</h3>
        <p>
          <strong>X11 or XWayland:</strong> <code>sudo apt install xdotool wmctrl</code>. The agent types with xdotool, clicks and scrolls with xdotool, and focuses windows with wmctrl.
        </p>
        <p>
          <strong>Wayland:</strong> <code>sudo apt install ydotool wtype</code>. Make sure the <code>ydotoold</code> daemon is running (many distributions ship a user service for it). If neither tool is present, Skydive starts under XWayland and tells you here.
        </p>
        <p>
          Skydive never asks for sudo. It only checks which tools exist and explains what is missing.
        </p>
        <button type="button" className="btn" onClick={onOpenSession}>
          Back to Session
        </button>
      </section>
    </div>
  )
}

function LogbookView({
  history,
  onRefresh,
  onStart
}: {
  history: SessionRecord[]
  onRefresh: () => void
  onStart: () => void
}): React.JSX.Element {
  const maxLatency = Math.max(500, ...history.map((record) => record.p50 ?? 0))
  return (
    <div className="logbook">
      <div className="panel logbook-panel">
        <div className="panel-head">
          <h2>Past sessions</h2>
          <button type="button" className="btn btn-ghost" onClick={onRefresh}>
            Refresh
          </button>
        </div>
        {history.length === 0 ? (
          <div className="empty-state">
            <BrandMark size={34} />
            <strong>No finished sessions yet</strong>
            <span>Run a task and its steps, actions and latency will be listed here. Screenshots and keys are never saved.</span>
            <button type="button" className="btn btn-primary" onClick={onStart}>
              Go to Session
            </button>
          </div>
        ) : (
          <div className="log-list">
            {history.map((record) => (
              <article key={record.id} className="log-row">
                <div className="log-main">
                  <div className="log-top">
                    <span className={`pill pill--outcome pill--${record.outcome}`}>{OUTCOME_COPY[record.outcome]}</span>
                    <span className="log-time">{relativeTime(record.at)}</span>
                    <span className="log-profile">{record.profileName}</span>
                  </div>
                  <p className="log-goal">{record.goal}</p>
                  <div className="log-meta">
                    <span>{record.steps} step{record.steps === 1 ? '' : 's'}</span>
                    <span>{record.actions} action{record.actions === 1 ? '' : 's'}</span>
                    <span>{(record.durationMs / 1000).toFixed(1)} s wall time</span>
                  </div>
                </div>
                <div className="log-latency">
                  <div className="log-bars" aria-hidden="true">
                    <span className="log-bar log-bar--p50" style={{ width: `${Math.max(4, ((record.p50 ?? 0) / maxLatency) * 100)}%` }} />
                    <span className="log-bar log-bar--p95" style={{ width: `${Math.max(4, ((record.p95 ?? 0) / maxLatency) * 100)}%` }} />
                  </div>
                  <div className="log-numbers">
                    <span>p50 <strong>{formatMs(record.p50)}</strong></span>
                    <span>p95 <strong>{formatMs(record.p95)}</strong></span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
