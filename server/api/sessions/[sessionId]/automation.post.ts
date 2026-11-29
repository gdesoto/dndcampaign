import { eq } from 'drizzle-orm'
import { db } from '#server/db/client'
import { session } from '#server/db/schema'
import { SessionAutomationService } from '#server/services/session-automation.service'
import { assertCampaignPermission, requireCampaignPermission } from '#server/utils/campaign-auth'
import { apiError, ok, routeParams } from '#server/utils/http'
import { validateBody } from '#server/utils/validate'
import { sessionAutomationStartCommandSchema } from '#shared/schemas/session-automation'

export default defineEventHandler(async (event) => {
  const { sessionId } = routeParams(event, 'sessionId')
  const target = db.select().from(session).where(eq(session.id, sessionId)).get()
  if (!target) throw apiError(404, 'NOT_FOUND', 'Session not found.')
  const { actor, access } = await requireCampaignPermission(event, target.campaignId, 'document.edit')
  const input = await validateBody(event, sessionAutomationStartCommandSchema, 'Invalid session automation request.')
  if (input.start === 'recording') assertCampaignPermission(access, 'recording.transcribe')
  if (input.summarize) assertCampaignPermission(access, 'summary.run')
  if (input.applySessionDetails) assertCampaignPermission(access, 'content.write')
  const service = new SessionAutomationService()
  const workflow = service.create(target, actor.userId, input)
  event.waitUntil(service.advance(sessionId))
  return ok(workflow)
})
