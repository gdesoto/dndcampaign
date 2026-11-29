import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#server/db/client'
import { session } from '#server/db/schema'
import { SessionAutomationService } from '#server/services/session-automation.service'
import { requireCampaignPermission } from '#server/utils/campaign-auth'
import { apiError, ok, routeParams } from '#server/utils/http'
import { validateBody } from '#server/utils/validate'

export default defineEventHandler(async (event) => {
  const { sessionId } = routeParams(event, 'sessionId')
  const target = db.select({ campaignId: session.campaignId }).from(session).where(eq(session.id, sessionId)).get()
  if (!target) throw apiError(404, 'NOT_FOUND', 'Session not found.')
  await requireCampaignPermission(event, target.campaignId, 'document.edit')
  const { workflowId } = await validateBody(event, z.object({ action: z.literal('stop'), workflowId: z.string().min(1) }), 'Invalid session automation action.')
  return ok(new SessionAutomationService().stop(sessionId, workflowId))
})
