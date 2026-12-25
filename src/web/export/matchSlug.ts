export function exportMatchSlug(id: string, streamerMode: boolean): string {
  if (streamerMode && !/^(?:(?:match|upload)-[a-f0-9-]{32,36}|demo-[a-z]+-[a-z]+)$/.test(id))
    return 'private-match';
  return id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 14) || 'match';
}
