# 1.6.27 — Dual-platform desktop release

- Relax the concurrent KB stall-guard test timing window for virtualized CI runners without weakening the regression check, and publish dual-platform packages via `@nimiplatform/app-tools@0.18.4`.

# 1.6.25 — Learning workspace access

- Keep editing an unsent question while the browser reconnects to the same workspace.
- Close the old workspace when access ends or you switch accounts. On Android, open your study session once the connection is ready.

# 1.6.24 — Study sessions across desktop and Web

- Continue a lesson with a different writing model. The new model can use earlier questions and answers in the same conversation.
- Choose models and read-aloud voices in Nimi Center. You can still choose different speakers for audio overviews.
- Keep an unsent question while the browser is disconnected and send it after reconnecting to your PC workspace.
- Includes the DeepTutor 1.7.6 update.

# 1.6.22 — Frozen Python namespace-package fix, pure-main slimming & Deflate packaging

- Fixes frozen PyInstaller builds (`scripts/deeptutor-backend.spec`) to enumerate PEP 420 namespace packages under `deeptutor/` (including `deeptutor/agents/research/request_config.py`) that `collect_submodules("deeptutor")` previously skipped, and adds an isolated `/health/ready` frozen-backend smoke gate during production packaging.
- Retains the full upstream HKUDS/DeepTutor `v1.7.4` (`341af371b`) sync, Nimi 0.24 prerelease cohort (`@nimiplatform/app-tools` `0.16.0-rc.15`, `@nimiplatform/sdk` `0.24.0-rc.11`, `@nimiplatform/kit` `0.24.0-rc.18`, Electron 45), pure single-file Electron main bundle, deterministic bounded Deflate `.nimiapp` packaging, and bilingual storefront (`en` / `zh`).

# 1.6.21 — Upstream 1.7.4 sync, pure-main slimming, Deflate packaging & bilingual storefront

- Syncs upstream HKUDS/DeepTutor `v1.7.4` (`341af371b`) into the Nimi fork, bringing the updated workspace layout, Task Board (`/kanban`), Learning Journal, Calendar, Creations, and File Preview while retaining all Nimi AI/media boundaries (`text.generate`, `text.embed`, `audio.synthesize`, `audio.transcribe`, `image.generate`, `video.generate`).
- Upgrades to the public Nimi 0.24 prerelease cohort (`@nimiplatform/app-tools` `0.16.0-rc.15`, `@nimiplatform/sdk` `0.24.0-rc.11`, `@nimiplatform/kit` `0.24.0-rc.18`, `@nimiplatform/nimi-coding` `0.7.0`, Electron 45) with frozen public npm dependencies.
- Bundles the Electron main process as a pure single-file module without redundant root `node_modules` staging (preserving `deeptutor-backend` and `deeptutor-web` standalone resources) and packs `.nimiapp` with deterministic bounded Deflate compression.
- Adds bilingual Nimi storefront presentation (`en` / `zh`) with localized introductions (`NIMI_APP.md`, `NIMI_APP.zh.md`), category (`research-learning`), tags, highlights, and real-UI cover and gallery assets.
- Prepares the PC workspace provider (`deeptutor.workspace.v3`) for future separately admitted hosted Web access; hosted Web release remains a separate step.

# 1.6.18 — Windows knowledge-index startup

Installed Windows acceptance passed on October 14 using the complete local
package from 1b518953 and installed Nimi 0.2.4-rc.1 (5936ee1d2). Home updated
the Imported source from 1.6.17 to 1.6.18 while retaining the original 696-byte
Chinese document and failed knowledge-base state. Retry indexing completed as
Ready with a 1024-dimensional index. A real LlamaIndex retrieval and model turn
returned ST-Q58-7429, 贺澜, the 13-minute interval, seven observations per workday
and MISSING correctly. It distinguished the Cedar Ledger module from a protocol
and the report deadline from an observation start time, and did not invent the
missing budget or team size. The answer was saved to the notebook
`Windows 安装版松塔 Q58 验收`. After normal close and Home relaunch, the answer,
one notebook record and Ready index remained. The annotated v1.6.18 tag points
to that tested implementation. The [formal release](https://github.com/nimiplatform/DeepTutor/releases/tag/v1.6.18)
is immutable and published for both targets; its exact packages, source licenses
and build provenance passed Registry preparation. [Candidate #100](https://github.com/nimiplatform/nimi-app-registry/pull/100)
replaces withdrawn #98. On October 14 the user approved this existing
dual-platform stable candidate; finalization passed and #100 merged. Installed
Nimi 0.2.4 downloaded and installed the original Catalog Windows package after
the slow-transfer queue completed. Pause/resume had retained the downloaded
bytes. Home launched its distinct Catalog release-directory Host with Nimi
Access ready. In that new workspace, `catalog-q58` uploaded the original
696-byte Chinese acceptance document, completed its LlamaIndex index as Ready
with 1024 dimensions, and answered a real grounded question with ST-Q58-7429,
贺澜, the 13-minute interval, seven observations per workday and the MISSING
rules correctly. Cedar Ledger was identified as the indexing module; absent
budget and team size were not invented.

The answer was saved as `Catalog Q58 知识库检索验收` in notebook
`Catalog 安装验收`. Normal close and Home relaunch restored the conversation
`unified_1791957804615_a5ff3153`, its complete answer, one notebook record,
the original document and the Ready 1024-dimensional index. Fresh Windows
Catalog download/install, indexing, retrieval, saving and reopening pass.
No earlier Catalog instance existed on this machine, so Catalog N-to-N+1
updating was not run. The prior Imported upgrade and development media results
retain their original scopes rather than becoming Catalog-media claims.

Indexing now observes the exact embedding adapter captured for each operation.
Its progress callbacks run on the caller's event loop, keeping WebSocket updates
on their owner loop and preventing another operation from taking or clearing
the heartbeat. Ended monitors suppress late progress. Eight indexing regressions
cover progress, concurrent operations, owner-loop delivery, stalls and cleanup.
The release test command includes these and the existing workspace suite.

The workspace write probe now uses the same extended Windows I/O paths as media
publication while preserving canonical workspace identities and confinement.
The long-path regression explicitly places the probe beyond MAX_PATH; a separate
workspace-text test accepts Windows separator spelling without relaxing its
host-prefix exclusion. The probe retains the binding's already-resolved root,
and rejects a later symlink redirection instead of changing its confinement
boundary. All 88 selected Python tests pass. Through the real
Desktop-supervised CDP target, a 65,871-byte Chinese document was added to the
existing KB as 61 text chunks, retaining its original document. Creating another
KB with that document delivered seven actual embedding batch progress messages
over the UI's WebSocket and completed as Ready. These batch-progress results
are from development; the installed update is recorded above.

Loads the required FAISS native library before starting the Host's background
stdin reader on Windows. The installed 1.6.17 worker stalled inside FAISS's
OpenBLAS DLL import after document embedding, then reported an indexing timeout.
A real subprocess regression reproduces the hang before this change and completes
native vector insertion/search afterward. All 15 Nimi Node tests and 55 Python
tests pass. The rebuilt frozen Windows backend also passes authenticated startup
and Chinese notebook persistence. Local production packaging completes with the
isolated Next resource startup check passing.

On Nimi 0.2.3, the existing Desktop-supervised development registration passed
the real workflow through its own loopback CDP: upload the 696-byte Chinese Q58
document, publish a 1024-dimensional index, retrieve its facts through the model,
save the answer to a notebook, close the App and reopen the same registration.
The answer correctly retained all seven requested facts and declined to invent
the absent budget or team size. The index remained Ready and the notebook record
remained present after reopening. The rebuilt installed package is covered by
the October 14 acceptance above; these development results alone do not claim
a public release or Catalog installation.

# 1.6.17 — Relocatable Windows renderer dependencies

Uses pnpm's hoisted layout with the existing frozen dependency versions so
Windows packaging cannot flatten Next's dependency links into an incomplete
module layout. Build, development and validation scripts resolve their tools
and PDF.js resources from the installed packages. Production packaging now
starts a copy of the actual Next resources outside the checkout, checks its
HTML response and stops the owned process tree; test caches stay out of the
final package. This check reproduced the installed 1.6.16 missing-SWC failure
and passes on the corrected renderer. Local production 1.6.17 was imported into
Nimi 0.2.3 and its installed UI launched successfully; its knowledge-index run
exposed the Windows FAISS startup issue described above. The dual-platform
1.6.17 release workflow succeeded. Immutable earlier releases remain unchanged.

Frontend Node tests now use the installed tsx runner and the App's TypeScript
configuration, with type checking retained. Windows filesystem comparisons
normalize separators, build assertions follow the Nimi workspace/dev layout,
and generated-contract checks tolerate Git's CRLF checkout without ignoring
content changes. All 1,138 frontend Node tests pass; the App release test command
now includes them and the contract check alongside the 14 Nimi Node and 55
Python tests.

# 1.6.16 — Cross-platform worker test cleanup

The real backend-process test now starts its own process group, matching the
production Host. The Unix cleanup helper sends signals to that owned group;
the previous test omitted it and hung during cleanup on macOS. Its 45-second
test timeout did not terminate the leaked child. The Windows authenticated
backend/notebook-persistence regression passes with the corrected fixture.
Version 1.6.15's Windows release build passed, but the stalled macOS run was
canceled. Its tag remains unchanged. App business code and media results are
unchanged; installed acceptance remains pending.

# 1.6.15 — Reproducible Windows decoder assets

PDF.js decoder files and their licenses now come solely from the frozen dependency during development and production builds. They are already declared as generated assets in the ignore rules; removing the remaining tracked copies prevents the Windows clean-source check from failing after they are regenerated. The decoder resources remain in the packaged App. Version 1.6.14 completed its Windows build but failed the source-tree check, so its tag is retained without a completed release. The media implementation and real acceptance results below are unchanged.

# 1.6.14 — Windows and Nimi media support

The current source moves read-aloud, microphone transcription and existing image/video chat tools to Nimi configuration and protected Jobs. Media transfer is chunked, conversation-backed recovery observes the original submission, and App-owned media provider controls are closed. Real Windows image/video generation, original-Job recovery, cancellation, downloads, video playback and reopening passed after correcting Win32 long paths. The user also completed real microphone transcription, with the HTTP 200 transcript shown unchanged in the composer and left unsent. Read-aloud passed with published Kit 0.20.0 and Nimi 0.2.3-rc.2: the original Chinese answer produced 182.72 seconds of playable 24 kHz WAV, browser playback and Stop worked, and the actual output fully decoded. The Windows production build now includes this media work, and its new frozen backend passed the authenticated HTTP and notebook persistence checks. Installed-App acceptance remains pending.

Adds the Windows production target and correct executable/venv paths. The App-owned worker uses one UTF-8 stdin/stdout protocol on both platforms, and shutdown terminates the exact owned Windows child tree. Python setup, renderer builds and guarded development use portable entry points. Public SDK 0.21.0, Kit/native 0.20.0 and App Tools 0.12.3 are used. The real frozen Windows backend passed authenticated HTTP, origin rejection and Chinese notebook persistence checks. Supervised MiMo learning chat passed; Catalog installation of this candidate remains NOT-VERIFIED. The publisher's safety declaration is included.

# Nimi release 1.6.13 — Packaged knowledge indexing

Includes tiktoken encoding plugins in the frozen Python backend. This fixes the Catalog-only `Unknown encoding cl100k_base` failure during knowledge-base indexing. Public Kit/native 0.19.2 and Runtime identity checks are unchanged.

# Nimi release 1.6.12 — Source Runtime support for Catalog Apps

Updates the frozen public npm dependency to Kit/native 0.19.2. The installed App keeps its published native carrier and can connect to a source-development Runtime when launched through Home. Native peer identity checks and Runtime-owned installed-source, session and App Access admission remain mandatory. Production Runtime trust remains unchanged; invalid source Runtime observations fail closed without fallback. SDK 0.21.0, App Tools 0.12.0 and the existing App business workflows are retained.

# Nimi release 1.6.11

DeepTutor now consumes the published Nimi SDK 0.21.0, Kit 0.19.0, App Tools 0.12.0 and Nimi Coding 0.6.5 with frozen public npm dependencies. Knowledge indexing and retrieval explicitly use their document and query embedding purposes. Fresh build hosts prepare the Python toolchain before tests and packaging.

Desktop-supervised learning replies, document indexing, grounded knowledge retrieval and saved work were exercised on macOS arm64. This release declares macOS arm64; no Windows interactive acceptance is claimed.
