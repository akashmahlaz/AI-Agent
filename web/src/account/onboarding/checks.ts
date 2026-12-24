/** Why a new branch name won't work, in plain words, or '' when it's fine. Same rules as git. */
export function branchError(v: string, existing: readonly string[]): string {
  if (!v) return 'Give the branch a name.'
  if (/\s/.test(v)) return 'Branch names cannot contain spaces. Try a dash instead.'
  if (/[~^:?*[\\]/.test(v) || v.includes('..') || v.includes('@{') || v.includes('//'))
    return 'Branch names cannot contain ~ ^ : ? * [ \\ or two dots in a row.'
  if (/^[/.-]|[/.]$/.test(v) || v.endsWith('.lock')) return 'Branch names cannot start or end with a slash or a dot.'
  if (existing.includes(v)) return `${v} already exists. Pick it under Existing branch, or choose another name.`
  return ''
}

export function keyError(key: string) {
  if (!key) return 'Paste your API key.'
  if (/\s/.test(key)) return 'That key has a space in it. Paste it again without spaces.'
  if (key.length < 20) return 'That key looks too short. Copy the whole key from your provider.'
  return ''
}

export function urlError(url: string, needsUrl: boolean) {
  if (!needsUrl) return ''
  if (!url) return 'Add the base URL of the endpoint.'
  if (!/^https:\/\/[^\s/]+\.[^\s]+$/.test(url) && !/^https?:\/\/(localhost|127\.0\.0\.1)/.test(url)) return 'Use a full https:// address.'
  return ''
}
