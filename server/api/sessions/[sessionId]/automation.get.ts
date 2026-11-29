import { eq } from 'drizzle-orm'
import { db } from '#server/db/client'
import { session } from '#server/db/schema'
import { SessionAutomationService } from '#server/services/session-automation.service'
import { requireCampaignPermission } from '#server/utils/campaign-auth'
import { apiError, ok, routeParams } from '#server/utils/http'

export default defineEventHandler(async (event) => {
  const { sessionId } = routeParams(event, 'sessionId')
  const target = db.select({ campaignId: session.campaignId }).from(session).where(eq(session.id, sessionId)).get()
  if (!target) throw apiError(404, 'NOT_FOUND', 'Session not found.')
  await requireCampaignPermission(event, target.campaignId, 'content.read')
  return ok(new SessionAutomationService().get(sessionId))
})
