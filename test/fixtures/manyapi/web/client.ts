export function loadOrders() { return fetch('/api/orders'); }
export function loadUsers() { return fetch('/api/users'); }
export function placeOrder() { return fetch('/api/orders', { method: 'POST' }); }
export function loadOld() { return fetch('/api/legacy/thing'); }
