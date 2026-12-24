import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import {
  defaultSettings,
  type AppSettings,
  type ProviderKind,
  type ProviderProfile,
  type SessionRecord
} from '../shared/types'

interface StoredKey {
  enc: 'safe' | 'plain'
  data: string
}

interface StoredFile {
  version: 1
  settings: AppSettings
  keys: Record<string, StoredKey>
}

const KINDS: readonly ProviderKind[] = ['openrouter', 'tokenrouter', 'custom']

function cleanProfile(input: Partial<ProviderProfile>, index: number): ProviderProfile {
  const kind = KINDS.includes(input.kind as ProviderKind) ? (input.kind as ProviderKind) : 'custom'
  return {
    id: typeof input.id === 'string' && input.id.trim() !== '' ? input.id.trim() : `profile-${index + 1}`,
    name: typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim().slice(0, 60) : 'Brain',
    kind,
    baseUrl: typeof input.baseUrl === 'string' ? input.baseUrl.trim().slice(0, 500) : '',
    model: typeof input.model === 'string' ? input.model.trim().slice(0, 200) : '',
    apiKey: typeof input.apiKey === 'string' ? input.apiKey : undefined,
    preferLowLatency: kind === 'openrouter' ? Boolean(input.preferLowLatency) : false,
    lowReasoning: kind === 'openrouter' ? Boolean(input.lowReasoning) : false,
    hasKey: Boolean(input.hasKey)
  }
}

function cleanSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const fallback = defaultSettings()
  const rawProfiles = Array.isArray(input?.profiles) && input.profiles.length > 0 ? input.profiles : fallback.profiles
  const seen = new Set<string>()
  const profiles: ProviderProfile[] = []
  rawProfiles.forEach((profile, index) => {
    const cleaned = cleanProfile(profile ?? {}, index)
    if (seen.has(cleaned.id)) cleaned.id = `${cleaned.id}-${index + 1}`
    seen.add(cleaned.id)
    profiles.push(cleaned)
  })
  const width = Number(input?.captureWidth ?? fallback.captureWidth)
  const confirm = Number(input?.confirmSeconds ?? fallback.confirmSeconds)
  const steps = Number(input?.maxSteps ?? fallback.maxSteps)
  const active = profiles.some((profile) => profile.id === input?.activeProfileId)
    ? String(input?.activeProfileId)
    : profiles[0]?.id ?? ''
  return {
    activeProfileId: active,
    profiles,
    captureWidth: [960, 1280, 1600].includes(width) ? width : 1280,
    confirmSeconds: Number.isFinite(confirm) ? Math.max(2, Math.min(15, Math.round(confirm))) : 5,
    maxSteps: Number.isFinite(steps) ? Math.max(3, Math.min(50, Math.round(steps))) : 25,
    customInstructions: typeof input?.customInstructions === 'string' ? input.customInstructions.slice(0, 2000) : ''
  }
}

export class SettingsStore {
  private readonly file: string
  private readonly historyFile: string
  private settings: AppSettings = defaultSettings()
  private keys: Record<string, StoredKey> = {}
  private history: SessionRecord[] = []

  constructor(private readonly dir: string) {
    this.file = join(dir, 'settings.json')
    this.historyFile = join(dir, 'history.json')
  }

  async load(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as Partial<StoredFile>
      this.settings = cleanSettings(parsed.settings)
      this.keys = parsed.keys && typeof parsed.keys === 'object' ? parsed.keys : {}
    } catch {
      this.settings = defaultSettings()
      this.keys = {}
    }
    try {
      const parsed = JSON.parse(await readFile(this.historyFile, 'utf8')) as unknown
      this.history = Array.isArray(parsed) ? (parsed as SessionRecord[]).slice(0, 50) : []
    } catch {
      this.history = []
    }
  }

  maskedSettings(): AppSettings {
    return {
      ...this.settings,
      profiles: this.settings.profiles.map((profile) => ({
        ...profile,
        apiKey: undefined,
        hasKey: Boolean(this.keys[profile.id])
      }))
    }
  }

  getProfile(id: string): ProviderProfile | null {
    const profile = this.settings.profiles.find((item) => item.id === id)
    if (!profile) return null
    return { ...profile, hasKey: Boolean(this.keys[profile.id]) }
  }

  activeProfile(): ProviderProfile | null {
    return this.getProfile(this.settings.activeProfileId)
  }

  captureWidth(): number {
    return this.settings.captureWidth
  }

  confirmSeconds(): number {
    return this.settings.confirmSeconds
  }

  maxSteps(): number {
    return this.settings.maxSteps
  }

  customInstructions(): string {
    return this.settings.customInstructions
  }

  getKey(id: string): string {
    const record = this.keys[id]
    if (!record?.data) return ''
    try {
      if (record.enc === 'safe' && safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(record.data, 'base64'))
      }
      return Buffer.from(record.data, 'base64').toString('utf8')
    } catch {
      return ''
    }
  }

  /** Resolves a draft from the renderer: a typed key wins, otherwise the saved one is used. */
  resolveDraft(draft: ProviderProfile): { profile: ProviderProfile; apiKey: string } {
    const profile = cleanProfile({ ...draft, hasKey: false }, 0)
    const typed = draft.apiKey?.trim() ?? ''
    const apiKey = typed !== '' ? typed : this.getKey(draft.id)
    delete profile.apiKey
    return { profile, apiKey }
  }

  async save(incoming: AppSettings): Promise<AppSettings> {
    const next = cleanSettings(incoming)
    const nextKeys: Record<string, StoredKey> = {}
    incoming.profiles.forEach((raw, index) => {
      const cleaned = next.profiles.find((item) => item.id === (raw?.id?.trim() || `profile-${index + 1}`))
      if (!cleaned) return
      const typed = typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : ''
      if (typed !== '') {
        nextKeys[cleaned.id] = this.encryptKey(typed)
      } else {
        const existing = this.keys[cleaned.id] ?? this.keys[raw?.id ?? '']
        if (existing) nextKeys[cleaned.id] = existing
      }
    })
    this.settings = next
    this.keys = nextKeys
    const stored: StoredFile = {
      version: 1,
      settings: {
        ...this.settings,
        profiles: this.settings.profiles.map((profile) => ({ ...profile, apiKey: undefined, hasKey: false }))
      },
      keys: this.keys
    }
    await mkdir(this.dir, { recursive: true })
    await writeFile(this.file, `${JSON.stringify(stored, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    await chmod(this.file, 0o600).catch(() => undefined)
    return this.maskedSettings()
  }

  getHistory(): SessionRecord[] {
    return [...this.history]
  }

  async addHistory(record: SessionRecord): Promise<SessionRecord[]> {
    this.history = [record, ...this.history].slice(0, 50)
    try {
      await mkdir(this.dir, { recursive: true })
      await writeFile(this.historyFile, `${JSON.stringify(this.history, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch {
      // History is a convenience; failing to save it must not affect a session.
    }
    return this.getHistory()
  }

  private encryptKey(value: string): StoredKey {
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return { enc: 'safe', data: safeStorage.encryptString(value).toString('base64') }
      }
    } catch {
      // A missing or locked keyring falls back to the mode-0600 file.
    }
    return { enc: 'plain', data: Buffer.from(value, 'utf8').toString('base64') }
  }
}
