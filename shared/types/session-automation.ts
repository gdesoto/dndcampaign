export type SessionAutomationStage = 'TRANSCRIPTION' | 'TRANSCRIPT' | 'SUMMARY' | 'SUGGESTIONS' | 'SESSION_DETAILS'
export type SessionAutomationStatus = 'RUNNING' | 'COMPLETED' | 'FAILED'

export type SessionAutomation = {
  id: string
  recordingId: string | null
  status: SessionAutomationStatus
  stage: SessionAutomationStage
  errorMessage: string | null
}
