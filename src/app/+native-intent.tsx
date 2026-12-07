export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  // Files with URI grants enter through PaftaInbox. Router owns only in-app locations.
  if (/^(?:file|content):\/\//i.test(path)) return null;
  return path;
}
