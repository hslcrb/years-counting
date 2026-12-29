// Collapse rotating IPv6 interface identifiers to the same /64. Cloudflare
// sets CF-Connecting-IP on inbound requests. Never trust X-Forwarded-For.
export function network(request) {
  const address = request.headers.get('CF-Connecting-IP') || 'local';
  if (!address.includes(':')) return address;
  const [left, right = ''] = address.split('::');
  const first = left ? left.split(':') : [];
  const last = right ? right.split(':') : [];
  const middle = Array(Math.max(0, 8 - first.length - last.length)).fill('0');
  return [...first, ...middle, ...last].slice(0, 4).map(n => parseInt(n, 16).toString(16)).join(':');
}
