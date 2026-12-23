/** The orders placed from this browser, so the shopper's inbox can show only their own emails. */
const KEY = 'waybill.myOrders';

export function myOrders(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 100) : [];
  } catch {
    return [];
  }
}

export function rememberOrder(id: string) {
  if (typeof window === 'undefined') return;
  const list = [id, ...myOrders().filter((x) => x !== id)].slice(0, 100);
  window.localStorage.setItem(KEY, JSON.stringify(list));
}
