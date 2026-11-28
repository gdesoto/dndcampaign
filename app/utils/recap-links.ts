// Public campaigns host the playlist on their Recaps tab; campaign workspaces use a separate watch page.
export function recapWatchLink(basePath: string, recapId: string): string {
  const page = basePath.startsWith('/public/') ? 'recaps' : 'watch'
  return `${basePath}/${page}?recap=${encodeURIComponent(recapId)}`
}

export function copyRecapLink(basePath: string, recapId: string): Promise<void> {
  return navigator.clipboard.writeText(new URL(recapWatchLink(basePath, recapId), window.location.origin).href)
}
