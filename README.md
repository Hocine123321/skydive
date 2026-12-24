# Skydive

A latency-first desktop agent for Linux. Skydive watches your primary screen,
takes a typed command, and operates your mouse, keyboard and windows through
OpenRouter, TokenRouter or any OpenAI-compatible vision model.

It is an independent project. It is not affiliated with or endorsed by OpenAI;
see [docs/RESEARCH.md](docs/RESEARCH.md) for what was learned from OpenAI's
Skydive and from the provider gateways before building this.

## What works in 0.1

- **A real Linux app** (Electron + React + TypeScript) for X11/XWayland, with a
  Wayland driver that uses `ydotool` for the mouse and `wtype` (or ydotool) for
  typing and keys.
- **Provider profiles** for OpenRouter, TokenRouter and custom
  OpenAI-compatible endpoints. Keys stay on the machine (encrypted with the OS
  keyring through Electron `safeStorage` when available, otherwise a mode-0600
  local file), never appear in logs, and are sent only to that profile's base
  URL. Onboarding includes **Test connection**, **Test vision** (a generated
  three-colour image the model must read in order) and **Load models**.
- **A streaming action loop.** The primary display is captured continuously at
  up to 30 fps while a session is armed, keeping one latest JPEG in memory. A
  model reply is parsed line by line and every complete command runs the moment
  its line arrives, while the rest of the reply is still streaming. After a
  batch that acted on the screen, the loop waits (bounded to 700 ms) for the
  screen to change, then sends the freshest frame straight away.
- **Commands for real desktop work**: click, double-click, drag, move, scroll,
  type, key chords, wait, focus a window by title (X11), draw annotations, say,
  ask, confirm and done.
- **A review gate before consequential actions.** The prompt requires a
  `confirm "summary"` line before sending, submitting, deleting, buying or
  changing settings. The HUD shows a review card with a countdown, **Approve
  now** and **Cancel**; cancelling skips the rest of that batch so the model
  can check the screen and adapt.
- **Steering, Stop, Pause, End.** Type while the agent works to steer its next
  step. Stop ends the task at once. Pause holds at the next step boundary. End
  releases the screen and shows the Flight Deck.
- **A latency tape, not a decoration.** The HUD shows measured time to first
  action; the Flight Deck and Logbook keep p50 and p95 per session. Screenshots
  and keys are not saved in history.
- **Two surfaces**: a Flight Deck for setup, history and diagnostics, and a
  small always-on-top HUD plus command bar. The HUD does not take keyboard
  focus; the command bar closes and hands focus back before any action runs, so
  typing a command does not make the agent type into its own window.
- **A built-in demo.** Open the browser build and it runs a scripted agent on a
  mock desktop (Notes, Files, Mail) so you can try switching windows, clicking,
  typing, the review countdown and the latency tape without installing
  anything. The Flight Deck's **Try the demo** button opens the same fixture.

Not in 0.1 yet: push-to-talk or continuous voice, auto-pause when you move the
physical mouse on Wayland, and auto-update. Voice is the next step; the loop is
typed-first.

## Install

The GitHub Actions workflow publishes a versioned release on every push to
`main`:

- **AppImage** — `Skydive-<version>-x86_64.AppImage`. Download, `chmod +x`, run.
- **Debian / Ubuntu** — `Skydive-<version>-amd64.deb`. Install with
  `sudo apt install ./Skydive-<version>-amd64.deb`.

The installers are unsigned (no signing certificate is configured).

### Linux input tools

Skydive checks for these in `Capabilities` and tells you exactly what is
missing. It never runs `sudo` itself.

- **X11 / XWayland:** `sudo apt install xdotool wmctrl`
- **Wayland:** `sudo apt install ydotool wtype`, and make sure `ydotoold` is
  running (most distributions ship a user service for it). If neither Wayland
  tool is present, Skydive starts Electron under XWayland.

GNOME or KDE on Wayland may still show an XWayland-style capture prompt handled
by Electron; approve the screen-sharing dialog if one appears. Capturing through
the desktop portal is only as reliable as the Electron/Wayland combination on
your distribution. X11/XWayland is the path this release has been written and
tested against; the Wayland driver is provided as a best-effort path.

## Set up a brain

1. Open **Brains**.
2. Pick **OpenRouter** (pre-filled with `https://openrouter.ai/api/v1` and
   default model `openai/gpt-6.1-terra`), **TokenRouter** (base URL
   `https://api.tokenrouter.io/v1`, model ID from your TokenRouter console), or
   **Custom OpenAI-compatible** for any other gateway or local server.
3. Paste the API key and press **Save brains**.
4. Press **Load models** to fetch the gateway's list; OpenRouter publishes
   image-support metadata, so the list is filtered to image-capable chat
   models. For gateways that do not publish it, type the model ID.
5. Press **Test connection**, then **Test vision**. Test vision sends a small
   generated image with three coloured blocks and checks that the model names
   them blue, red, yellow from left to right. A text-only model fails this,
   which is the point.

`preferLowLatency` adds OpenRouter's `provider: { sort: "latency" }` to
requests; `lowReasoning` adds `reasoning: { effort: "low" }`. Both are off for
other provider types so they cannot break a stricter gateway.

Note on TokenRouter: its documentation is split between `tokenrouter.io`
(`api.tokenrouter.io`) and `tokenrouter.com`; the base URL and model ID are
editable for that reason, and the tests above are the source of truth.

## Use it

1. On **Session**, press **Start session**. The Flight Deck steps aside, the
   HUD docks at the top of your primary display, and the command bar opens.
2. Type what you want done and press **Enter**. The command bar closes and
   focus returns to the window underneath before the first action runs.
3. Press `Ctrl+Shift+Space` at any time to reopen the command bar from anywhere
   (and `Ctrl+Shift+X` to stop the task or end a ready session). While a task is
   running, what you type in the command bar steers the next step.
4. When a `confirm` arrives, the HUD shows a review card. **Approve now**
   continues; **Cancel** skips the rest of that batch; otherwise it proceeds
   when the countdown ends. Set the pause to 3–12 seconds (default 5) in
   **Instructions → Speed and safety**.
5. **Stop** ends the task; **Pause** holds at the next step boundary;
   **Resume** continues; **End** releases the screen and returns to the Flight
   Deck.

The full action language is in **Instructions** and in the system prompt
(`src/shared/prompt.ts`). It is intentionally small:

```
click X Y [left|right|middle]    double X Y      drag X1 Y1 X2 Y2
move X Y                         scroll X Y DY [DX]
type "text"                      key ctrl+l
wait MS                          focus "window title fragment"
annotate point|circle|arrow|label|clear
say "..."   ask "..."   confirm "..."   done "..."
```

Coordinates are pixels in the screenshot the model was given, with the origin
at the top-left. Skydive maps them to the primary display before handing them
to xdotool or ydotool.

## How the latency-first loop works

```
armed session
  │
  ├─ CaptureService: primary display at up to 30 fps → one latest JPEG in RAM
  │                  sampled changes (HUD band masked) → version counter
  │
  └─ user submits a command
       │
       ├─ latest frame (no capture wait) + stable system prompt + compact recent history
       ├─ POST {baseUrl}/chat/completions, stream: true
       ├─ each complete line parsed as it arrives → queued → executed immediately
       │     confirm blocks the queue until approved/cancelled
       ├─ response ends → if an action ran: wait up to 700 ms for a real screen change
       └─ changed? send the fresh frame now. unchanged? say so and let the model adapt.
          Three unchanged steps pause the task. A step limit (default 25) grants
          another allowance when you send a follow-up.
```

The system prompt never changes between steps (except for your standing
instructions, which are fixed for the session), so providers that cache prompt
prefixes can reuse it. Only the latest 18 action results travel with the next
frame; the app owns task state, not the model's chat history.

### What the HUD does and does not show

The HUD looks like a tiny instrument bar: status, a caption, the latency tape
and buttons. The latency tape reports **request start → first action**, the
number the loop can actually control. A model step with no action shows its
total request time instead. p50 and p95 are kept for the session and in the
Logbook.

### Privacy

- Frames and microphone/audio (when voice is added) stay in memory. Nothing
  captures to disk by default.
- Logbook records keep the goal, outcome, steps, actions, latency and duration
  in `history.json` under Electron's user-data folder (`~/.config/Skydive`).
  No images, no keys.
- Keys are encrypted with Electron `safeStorage` when a keyring is available.
  Without one, an encoded key sits in `settings.json` with mode 0600; the
  Brains page says a key is saved but does not display it.
- `history.json` and `settings.json` live only on the machine.

## Known limitations

- **No voice yet.** Skydive's spoken loop is the next planned phase. This
  release is typed-command driven.
- **Wayland** mouse input uses ydotool's absolute moves and `focus "title"` is
  unavailable; use `key alt+Tab`. The Wayland code path is not exercised by CI
  on a real Wayland compositor in this release.
- **One display.** Skydive captures and drives the primary display. Multi-monitor
  selection is not implemented.
- **Scale factors.** X11 coordinates are mapped from frame pixels through the
  primary display bounds. Fractional desktop scaling or unusual DPI setups may
  need the coordinate mapping checked; a pointer calibration view is not
  included yet.
- **The HUD appears in captures.** Electron's screen capture cannot exclude a
  window reliably on Linux, so the HUD bar is visible in model screenshots. The
  system prompt tells the model it is its own status bar, and change detection
  masks that band. Overlay drawings are also visible in captures.
- **Pause is between steps.** It does not abort an action already being
  executed. Stop aborts the stream and skips queued actions.
- **Keyboard chords** must use the names in `src/main/chords.ts` (letters,
  digits, arrows, Enter/Return, Tab, Escape, Backspace, Delete, Home, End,
  PageUp/PageDown, F1–F24, common punctuation). Unsupported names fail with a
  clear result instead of being dropped.
- **Confirmations are prompt-enforced.** The model is instructed to emit
  `confirm` before consequential actions; the app does not independently
  classify a click on "Send" as consequential. The screen is untrusted data and
  the prompt says so.
- **No real-model or real-desktop test has been run by CI.** CI typechecks,
  runs unit and fake-provider integration tests, builds the browser demo, and
  launches the Electron app under Xvfb. The first real provider call and the
  first real click happen on your machine. Use **Test vision** and a harmless
  first task before trusting it with anything important.
- **Unsigned installers.** No Apple/Windows signing concern here, but Linux
  desktops may show a trust prompt depending on your setup.
- **Cost is yours.** Requests go to your gateway account. A typical step sends
  one JPEG (default 1280 px wide, JPEG quality 72) plus a short text state.
  Smaller frames (960 px) cost less and upload faster; larger ones (1600 px)
  read small text better.

## Develop and test

Requirements: Node.js 22+, pnpm 9.

```bash
pnpm install
pnpm dev            # Electron app
pnpm dev:web        # browser demo (Vite dev server)
pnpm typecheck
pnpm test           # DSL, SSE stream, fake-provider loop, vision image, metrics
pnpm build:web      # static browser demo in dist/
pnpm exec playwright install chromium   # once, for the browser demo check
pnpm test:demo      # headless browser: note, Files export, mail review, phone layout
pnpm build:electron # Electron bundles in out/
pnpm smoke          # needs a display or xvfb-run
pnpm dist:linux     # AppImage + .deb in release/
```

CI (`.github/workflows/ci.yml`) runs typecheck, unit/integration tests, the
web build, a headless Chromium end-to-end run of the demo (desktop and 390 px
phone viewports), an Electron launch check under Xvfb, and the Linux
package/release job on pushes to `main`.

## Layout

```
src/shared/      types, bridge API, DSL parser, prompt builder, latency metrics
src/main/
  index.ts       Electron main: windows, IPC, shortcuts, arming and focus handoff
  session.ts     line-streamed loop, review gate, change gate, budgets, stop/pause
  providers.ts   OpenAI-compatible streaming client, vision/connection tests, model list
  capture.ts     continuous primary-display capture, frame sampling, change gate
  desktop/linux.ts  xdotool / wmctrl and ydotool / wtype drivers, capability checks
  chords.ts      key-chord translation (xdotool, wtype, ydotool)
  settings.ts    settings, encrypted keys, history
  views.ts       Flight Deck, HUD, composer, click-through overlay windows
  testImage.ts   generated vision-test PNG
src/preload/     contextBridge API (window.skydive)
src/renderer/    React UI: Flight Deck, HUD, Composer, Overlay, DemoApp, styles
test/            Vitest unit and integration tests
scripts/         CI version stamp
docs/RESEARCH.md research record and sources
```

## Credits and licence

Apache-2.0 (see `LICENSE`). The Linux desktop experiment Lumen (Apache-2.0) and
Reins (MIT) by the same author informed the input-driver details and the
fixture-desktop idea; the code here is written for Skydive. No OpenAI,
OpenRouter or TokenRouter trademarks or assets are bundled. "Skydive" is used
here as the project's working name for an independent app.
