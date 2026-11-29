# Session recording automation

## Goal

Make uploading a recording the start of an optional, unattended session workflow.
Keep the existing manual recording, transcript, summary, and suggestion tools
available independently.

## Design

1. Upload media using the existing recording endpoint. Once stored, optionally
   start transcription using the same settings as the recording detail page.
   Require segmented JSON for automatic transcript import.
2. Import the resulting segmented transcript into the session's versioned
   document. Either preserve speaker labels or map `speaker_0` to the selected
   DM label and other identified speakers to `Player`. Infer the default DM
   from the session's guest DM or campaign DM; allow a different name or label.
3. Optionally generate and apply the summary. Optionally generate suggestions
   from that specific summary. Optionally apply only the session title and notes
   suggestion; unrelated campaign changes still require individual review.
4. Disabling a prerequisite clears later steps. Preserving speaker labels turns
   off downstream defaults without preventing explicit opt-in. After manual
   transcript edits are saved, offer the remaining workflow from that transcript.

## Implementation boundaries

- Persist the workflow and exact provider job associations on the server.
  Existing transcription and summary callbacks advance it even when the session
  page is closed. Keep the latest workflow visible on return, and prevent replay
  or concurrent starts from generating duplicate jobs or document versions.
- Use the session workspace's existing identity and state ownership. Poll only
  while a workflow is active; refresh the existing workspace and jobs resources
  without overwriting unsaved drafts. Provide an actionable failure state and a
  stop/recovery path without duplicating a successful upload.
- Preserve permissions, artifact storage, version history, and current manual
  APIs. Validate the dependency rules on the server and update OpenAPI.
- Reuse the recording transcription options rather than maintaining two forms
  with independent defaults. Keep controls responsive and accessible with the
  shared UI primitives and existing DM Vault styling.

## Verification

- Exercise all opt-in combinations, inferred and custom labels, no relabel with
  explicit continuation, manual resume, and failure recovery.
- Verify exact job correlation, callback replay, preserved manual edits, access
  denial, same-session recording scope, and selective suggestion application.
- Run lint, typecheck, the complete Vitest suite and build; independently review
  the integrated changes against the ponytail and UI guidelines with Sol 6.2 and
  Opus 5.5 medium, then address findings and rerun affected checks.

## Implementation and review outcome

The backend and Opus 5.5 UI implementation were integrated on
`feat/session-recording-workflow`. Both independent ponytail reviews were
completed. Follow-up changes include idempotent start commands and stale-run
protection for Stop, early provider configuration validation, recovery of
interrupted submissions without redispatch, nonterminal processing callbacks,
source-deletion guards, captured upload settings, retained progress controls on
request failures, and refresh on returning to a completed workflow. The mirrored
callback verifier retains its prefix check because a mirrored result can exist
before the runner links it; interrupted document-write conflicts remain safe
manual recovery rather than accepting an unverified revision.

Final automated checks: lint, typecheck, and production build passed; all 92
Vitest files and 379 tests passed; the Chromium core flow passed, including the new dependency
controls, required segmented JSON, light/dark appearance, and a 390px viewport.
Migration tests confirmed clean legacy adoption and the fresh schema. Provider
behavior was exercised through mocks and isolated authenticated callback tests,
not billable live service requests. Two existing journal-page tests now stub the
lazy Markdown parser for their non-rendering assertions; the dedicated real
Markdown rendering tests remain unchanged.
