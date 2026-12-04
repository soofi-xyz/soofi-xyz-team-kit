# Edit Mode (Console's side)

Edit Mode lets a Prism editor change an **installed app** by chatting with `vivillon`
on the app's own page. Console owns the page, the edit sessions, the preview and the
pull request's lifecycle. Vivillon owns the turn: read
[Edit Mode turns](../../configure-console-product/reference/edit-mode.md) for the
turn's inputs, its push gate (`edit-turn.mjs`), the kit bump and the JSON result. Do
not restate them in Console; keep Console's checks in step with them.

As of 2026-12-04 this is Console 1.67.1, verified live on soofi-safavi. The source of
truth is prismteam-ai/console: README "Edit mode (Prism only)", "Live Mode" and "Edit
Mode sessions and live previews", the CHANGELOG from 1.43.0, and
`requirements/swagger.yml` (`/viewer/accounts/{accountId}/edit/sessions...`,
`/edit-hooks/enact/run-ended`). Read them before changing anything here.

## The flow

1. **View mode first.** Every app opens as published. Only a session holding
   `console:edit` (the INTERIM `console:scope:console-edit`, granted through an Access
   role such as `console-editor`) gets the edit dock; anyone else gets no edit control
   and the page loads no edit code. Opening a session also needs an Access profile on a
   Prism domain (`403` `NOT_INTERNAL`) and an editable app: installed with Deploy
   provenance, no component packs, and pinning a kit at or below Console's on the same
   major (`NO_PROVENANCE`, `USES_PACKS`, `KIT_MISMATCH`; the dock shows the reason).
2. **The dock.** The **Edit** switch (accessible name "Edit mode"), then in edit mode
   **Select element**, **Draw**, **Browse**, **Original | Preview**, **Chat** and, once
   the session has a pull request, **Open PR to Merge →** (a link to the draft pull
   request on GitHub). **Share with a customer** is on the dock too. The chat panel
   has **New chat**, **Discard draft**, **Close chat**, the thread with **Undo this
   turn** on the latest pushed commit, **Send** (or **Cancel turn** while one runs),
   **Send answer** for a `NEEDS-INFO` question and **Resume queue**.
3. **A turn.** **Send** adds a prompt with its selected elements and drawing. Console
   sends it to Enact as itself (the `console` service identity), in the edit session's
   Enact session, which queues messages first in, first out. Each message begins
   `Console edit turn` and carries `console-edit-turn-1` JSON (`repository`, `appId`,
   `sessionId`, `baseSha`, `branch`, `turnSeq`, `request`, `targets`, `drawing`,
   `notes`). Vivillon runs `edit-turn.mjs` `begin` and `install` (`bump-kit` when the
   registry answers 404 for the pinned kit), edits only `console-app.json` and `src/`,
   passes its pre-push gate and pushes once to `edit/<appId>/<sessionId>`, with one
   draft pull request per session. Enact's signed `run.ended` webhook (or the page's
   polling) settles the turn from the run's final JSON.
4. **The preview.** The Preview Builder builds the pushed commit with Console's own
   baked kit, installing nothing from the repository. It reads every change since
   `baseSha` from the git trees and refuses anything but `console-app.json` and regular
   files under `src/` (`edit-path`, `edit-mode`), except the app's `package.json` and
   `pnpm-lock.yaml` when `package.json` differs only by a same-major kit-pin raise up
   to the Builder's kit (`isKitBump`, since 1.67.1). Then it runs `console-app check`
   and stores the files under the app folder's tree. Observed: preview ready 27 s to
   2 min 14 s after the prompt. A rejected commit lists its violations in the chat and
   pauses the queue.
5. **Ending.** The editor merges the pull request on GitHub through **Open PR to
   Merge →**; Console merges nothing and sees the merge as session status `MERGED`.
   Build, Marketplace and Deploy release it, and Deploy's Puller installs it within
   about 15 minutes (about 17 minutes from merge to installed, observed). **Discard
   draft** (and **New chat** on a draft with work) closes the pull request and deletes
   the branch. A pull request closed on GitHub ends the session as `CLOSED`.

## Where it lives in Console

| Part | Files |
| --- | --- |
| Page: dock, chat, turns, stage, select and draw | `ui/src/design-system/console-edit-*.tsx` and `.ts`, loaded on demand by `ui/src/app-edit-session.ts` |
| Guard | `authorizeEdit` in `src/domain/edit-mode.ts`, first in every edit route |
| Sessions, turns, queue, undo, takeover | `src/domain/edit-session.ts`, `src/application/edit-session-service.ts`, `src/handlers/edit-session-routes.ts` |
| Turn message, result and webhook signature | `src/domain/edit-turn-run.ts`, `src/adapters/enact-sessions.ts` |
| Preview Builder | `src/application/preview-builder.ts`, `src/domain/preview-source.ts`, `src/domain/preview.ts`, `src/handlers/preview-builder.ts` |
| Discard and sweeper | `src/application/edit-session-discard.ts`, `src/handlers/edit-session-sweeper.ts` |
| GitHub (commits, branch, pull request) | `src/adapters/github.ts`, as Console's Edit Mode GitHub App |

Tests: `EM-E2E` (`test/edit-session-e2e.test.ts`, the real kit over `sample-app`),
`EM-H1` to `EM-H4` (`test/edit-session-hostile.test.ts`), `EM-C1` to `EM-C9`
(`test/edit-session-concurrency.test.ts`), `PK-1` and `PK-2`
(`test/preview-kit.test.ts`), `LB-1` to `LB-6` (`test/edit-live-backend.test.ts`), the
`LG`, `LP` and `LS` unit tests (`test/edit-live.test.ts`) and `LM-1` to `LM-9`
(`e2e/edit-live.access.spec.ts`).

## Rules when changing it

- Keep the Preview Builder's path and kit-bump rules the same as Vivillon's gate in
  `skills/configure-console-product/scripts/edit-turn.mjs`. A change on either side
  needs the other; until both match, every turn it touches ends "Preview failed".
  Change the turn message or result only with that skill and `vivillon`, in step.
- Keep turns on Enact's session queue: first in, first out, paused by `NEEDS-INFO`
  until the person answers. A prompt after a `FAILED` turn with nothing pushed starts a
  new Enact session, so a draft is not stuck on an older agent version.
- Keep the Builder hermetic: the baked kit, the tree's regular files only, nothing
  installed or run from the repository, no write to the repository.
- Keep the dock presentation only: every edit route checks `authorizeEdit`, and a
  session without `console:edit` renders and requests nothing about editing.
- Never merge, mark ready or push to the default branch from Console. Delivery stays
  PR, Build, Marketplace and Deploy.
- Edit Mode is off until the operator steps in the README's "Edit Mode sessions and
  live previews" are done (GitHub App secret, Enact notify secret and host, the
  `console` identity's `enact:agent:run` on `vivillon`, `/console/edit-sessions`).
  Turn-level problems inside Vivillon go to `vivillon`'s skill; Enact gaps to
  `zoroark`.
- The sticky-note batch routes (`/edit/batch...`, **Run fixes**) remain but no page
  calls them since 1.43.0; add nothing to them.
