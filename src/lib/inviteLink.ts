export function createInviteLink(code: string) {
  const baseUrl = new URL(import.meta.env.BASE_URL, window.location.origin)
    .toString()
    .replace(/\/+$/, '');
  return `${baseUrl}/${encodeURIComponent(code)}`;
}
