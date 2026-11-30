# Session summary and suggestion jobs

Summary generation and suggestion generation are separate workflow steps with
distinct `SummaryJobKind` values. A summary job consumes the session's read-only
transcript. A suggestion job consumes a summary source identified by
`summaryJobId` or `summaryDocumentId`; the request schema requires at least one.
Requests carry campaign/session identity and a `trackingId` that correlates the
provider response with the stored job. Both synchronous and asynchronous modes
are represented in the request contracts.

## Optional recording workflow

When uploading a recording, a session editor can opt into an automated chain:
transcription, segmented transcript import, summary generation and application,
suggestion generation, and application of the suggested session title and notes.
The transcription settings use the same options as standalone transcription.
Existing recordings offer a configuration dialog through their Run automation
action, independent of the upload automation switch. Only Start automation
submits the selected request.
Speaker labels can be left unchanged, or `speaker_0` can be labeled as the DM
(with a selected or custom name) and other identified speakers as `Player`.
Automatic labeling stores two consecutive transcript versions atomically: the
original speaker IDs (`ELEVENLABS_IMPORT`) and the labeled result
(`SPEAKER_LABELING`). The labeled version becomes current and feeds the summary;
the original version can be restored directly from document history. Preserving
speaker labels stores only one transcript version.

Each downstream choice requires the preceding step. Choosing to preserve speaker
labels turns the downstream choices off by default; an editor may enable them
explicitly. After saving manual transcript changes, an editor can start the
remaining summary and suggestion steps without uploading or transcribing again.
Automated suggestion application never applies quest, milestone, glossary, or
other campaign entity changes. Those proposals remain available for review.
Automation reuses suggestions returned by the summary job, including an explicit
empty suggestion result. A separate suggestion request is made only when the
summary response omits the suggestion data and the suggestion step is enabled.

The latest automation status is stored with the session. Provider job
associations allow the server to continue after the editor navigates away.
Failure or stopping the automation preserves the recording and any completed
provider results, which can still be used through the manual workflow.
Starts are identified by a single request ID and the previous workflow ID, so
a lost response can be reconciled or retried without a second provider request.
Stop applies only to the selected workflow. Active source recordings and
transcripts cannot be deleted until automation is stopped. On restart, an
interrupted submission is reported as failed instead of repeating potentially
billable work; already-submitted jobs can still receive results.

Automatic summary and suggestion generation requires the configured n8n
webhook URL and secret; all selected providers are checked before transcription
starts. Automated ElevenLabs transcription uses a webhook only
when both its webhook ID and signature secret are configured; otherwise it uses
the direct response. Existing standalone workflows retain their settings.

## Results and callbacks

Both job kinds receive results at `POST /api/webhooks/n8n/summary`. Payloads can
contain summary content, proposed entity changes, status, and metadata. When
the n8n webhook secret is configured, the handler checks it before validating
and processing the payload. The accepted header names are `x-webhook-secret`
and `x-n8n-webhook-secret`; the handler also accepts the `secret` query parameter.

The service finds the job by `trackingId`. Summary content is retained in job
metadata for review. Proposed changes become pending suggestion records; a
summary-generation response that also contains suggestions creates or updates a
separate suggestion-generation job for that review step. Completed result
processing moves the job to `READY_FOR_REVIEW`; failed provider results record a
failure and its error information.

## Review and application

Applying a summary writes the session's versioned summary document and associates
it with the job. Suggestion review exposes editable proposed values and individual
Apply/Discard actions. These operations use typed actions on canonical resource
PATCH endpoints. Generated proposals are distinct from the campaign records
they may change; review determines whether they are applied or discarded.

The session parent owns one combined jobs resource. Latest-job views use that
response, while selected historical jobs fetch their details separately. Drafts
and job selection follow the lifetimes described in
[SessionWorkspaceOwnership.md](SessionWorkspaceOwnership.md).

## Source references

- [Request and callback schemas](../shared/schemas/summarization.ts) and
  [callback JSON schema](../shared/schemas/n8n-summary-response.schema.json).
- [Summary service](../server/services/summary.service.ts),
  [suggestion service](../server/services/summary-suggestion.service.ts), and
  [webhook handler](../server/api/webhooks/n8n/summary.post.ts).
- [Suggestion review](../app/components/session/SummarySuggestionList.vue).
- [OpenAPI](../public/openapi.json) for current routes and payloads.
