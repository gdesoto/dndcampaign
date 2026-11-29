import { SessionAutomationService } from '#server/services/session-automation.service'

export default defineNitroPlugin(() => {
  // Continue durable workflow transitions after a restart without resubmitting already-correlated jobs.
  void new SessionAutomationService().resumeAll().catch(error => console.error('[session automation] Recovery failed:', error))
})
