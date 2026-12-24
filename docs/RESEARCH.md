# Research notes

What OpenAI's Skydive is, what the provider gateways can actually carry, and
which parts of the design follow from that. Collected before the app was built
(December 2026 sources).

## OpenAI Skydive, in its own words

- **Launch post — "Meet Skydive" (14 December 2026).** Skydive is a mode in the
  ChatGPT desktop app on macOS (Windows support was added 18 December). You
  speak or type a request and it sees the screen, clicks, types and moves
  through apps while you watch and interrupt. It draws annotations on an
  overlay, lets you adjust cursor speed, prioritises your own mouse and keyboard
  input, and stops on the on-screen button, a shortcut or Escape twice.
- **Speed claims.** OpenAI reports 17× faster response time at its Default tier
  and 26× faster at Fastest, compared with existing ChatGPT computer use using
  the same model (GPT-6.1 Terra) at Fast tier. On OSWorld 2.1, tasks took about
  2 minutes instead of about 11 minutes, with accuracy described as similar.
  Human median time is cited as 1.6 hours. Third-party teardowns put the
  response time around 276 ms (Default) and 178 ms (Fastest) versus roughly
  4.6 s for the old screenshot loop; those figures are estimates, not OpenAI's
  published numbers.
- **How it gets there.** OpenAI says it rebuilt the stack rather than the model:
  a live video feed of the entire desktop is streamed continuously (including
  while actions run), voice goes in as a stream of audio tokens, and the model
  can begin acting while you are still describing the task. Past systems took a
  screenshot, sent it, requested an action and took another screenshot.
- **Safety and limits.** Safeguards inspect intended responses and actions in
  real time and can block an action before it runs. Skydive pauses for review
  before consequential actions such as sending a message or permanently
  deleting files. Raw screen video, images and microphone audio are not stored
  by default; transcripts, screen summaries and action logs may be kept when
  safety checks flag a session. OpenAI notes Skydive still waits on slow apps
  and pages, and some apps limit how fast they can be operated.
- **Help Center ("Using Skydive on Mac and Windows").** macOS 26+; screen
  recording, accessibility/device control, and optionally microphone
  permissions. The overlay opens at the top centre and can be dragged to a
  corner. `Control+Space` is the default shortcut on Mac; typing and voice can
  be mixed; the pointer, drawings and notes can be cleared; moving the mouse or
  typing pauses Skydive. Settings include custom instructions, action speed
  (Deliberate / Balanced / Fast) and keyboard shortcuts. Pro and Business
  Premium usage shares allowances with ChatGPT Work and Codex, and background
  listening counts.
- **System card appendix (GPT-6.1 Terra).** Skydive is powered by GPT-6.1
  Terra; OpenAI describes "a faster two-step system" that monitors responses
  and computer actions in real time. The benchmark is the same model in two
  harnesses — the launch post attributes the gain to the interface and loop.

## What the gateway providers can carry

The app's brain is supplied by the user through OpenRouter, TokenRouter or a
custom OpenAI-compatible endpoint, so the design has to work through those
APIs rather than OpenAI's private live-video transport.

- **OpenRouter.** Provides an OpenAI-compatible Chat Completions API and a
  Responses API. For `openai/gpt-6.1-terra` it lists image input, text output,
  $1/M input and $5/M output on the standard OpenAI endpoint, and a `provider`
  object with `sort: "latency"` to prefer the lowest-latency upstream. It also
  has a Realtime (alpha) WebSocket endpoint. Its documentation says
  `openai/gpt-live-1.2` supports video only over WebRTC on OpenAI directly, not
  over OpenRouter's endpoint; OpenRouter's own video-capable realtime options
  are the Gemini Live models (about 1 fps video frames, WebSocket).
- **TokenRouter.** Described as a unified, OpenAI-compatible hub with multiple
  upstream providers and routing modes such as `auto:cost`, `auto:quality` and
  `auto:latency` on its Responses endpoint. Its documentation is split between
  `tokenrouter.io` / `api.tokenrouter.io` and `tokenrouter.com`; the app should
  therefore treat the base URL and model ID as editable fields and verify both
  with Test connection and Test vision rather than hard-coding either.
- **Consequence for Skydive-for-Linux.** A hosted continuous-video loop is not
  consistently available through these gateways. The app has to own the fast
  path locally: capture continuously so a fresh frame is always ready, stream
  model output and execute complete command lines while the response is still
  arriving, and watch for the screen to change before paying for the next model
  call. Voice can be added with push-to-talk speech-to-text where a gateway
  exposes it; it is not part of the 0.1 typed loop.

## Design decisions taken from the research

| Finding | Decision in this app |
| --- | --- |
| Latency came from a rebuilt loop, not a new model | Continuous capture, stable prompt prefix, streamed line-by-line execution, bounded change gate, small configurable frames |
| The model needs to see results to correct itself | A fresh frame is attached to every step together with the recent action/result history and any steering |
| Consequential actions need a pause | A `confirm` command blocks the commands after it until the user approves or the countdown expires; Cancel skips the batch so the model can adapt |
| The user must stay in control | Separate non-focusable HUD, a composer that closes before acting so the target window keeps focus, Stop, Pause at step boundaries, end-session |
| Overlays are part of the product | A separate click-through overlay for `annotate` commands; the HUD appears in captures, so it is masked from change detection and named in the system prompt |
| Screen contents can contain injected instructions | The system prompt marks screen text as untrusted data and requires confirmation before send/delete/submit |
| Speed is bounded by apps and the network | The HUD reports real measured time to first action, p50 and p95; nothing is claimed before a live run |

## Limits of the research

The latency numbers from OpenAI are vendor-published benchmark results on
macOS, not measurements of this app. OpenRouter and TokenRouter are changing
products; their availability, prices and routing rules can move. Skydive itself
is an OpenAI product and this project is independent and not affiliated with
OpenAI.

## Sources

- OpenAI, "Meet Skydive" (14 Dec 2026), https://openai.com/index/meet-skydive/
- OpenAI Help Center, "Using Skydive on Mac and Windows", https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows
- OpenAI Deployment Safety Hub, GPT-6.1 Terra addendum, Appendix: Skydive, https://deploymentsafety.openai.com/gpt-6-1-terra/skydive
- OpenRouter, API Reference, https://openrouter.ai/docs/api_reference/overview
- OpenRouter, Provider Routing, https://openrouter.ai/docs/guides/routing/provider-selection
- OpenRouter, Realtime (Alpha), https://openrouter.ai/docs/guides/overview/multimodal/realtime
- OpenRouter model page, openai/gpt-6.1-terra, https://openrouter.ai/openai/gpt-6.1-terra
- TokenRouter, documentation and quickstart, https://docs.tokenrouter.io / https://docs.tokenrouter.io/getting-started/quickstart/
- Earlier local experiments: Reins (MIT) and Lumen (Apache-2.0), github.com/Hocine123321/Reins and github.com/Hocine123321/lumen-desktop
