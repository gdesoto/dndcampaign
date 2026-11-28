// One list for the owner's sharing toggles and the public navigation.
export const publicCampaignSections = [
  { key: 'showCharacters', path: 'characters', label: 'Characters', icon: 'i-lucide-users' },
  { key: 'showRecaps', path: 'recaps', label: 'Recaps', icon: 'i-lucide-headphones' },
  { key: 'showSessions', path: 'sessions', label: 'Sessions', icon: 'i-lucide-scroll-text' },
  { key: 'showGlossary', path: 'glossary', label: 'Glossary', icon: 'i-lucide-book-open' },
  { key: 'showQuests', path: 'quests', label: 'Quests', icon: 'i-lucide-compass' },
  { key: 'showMilestones', path: 'milestones', label: 'Milestones', icon: 'i-lucide-flag' },
  { key: 'showMaps', path: 'maps', label: 'Maps', icon: 'i-lucide-map' },
  { key: 'showJournal', path: 'journal', label: 'Journal', icon: 'i-lucide-notebook-pen' },
] as const
