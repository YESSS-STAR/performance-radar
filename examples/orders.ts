export interface Order {
  id: number;
  amount: number;
}

export function getTotals(ids: number[], orders: Order[]) {
  const totals: number[] = [];
  for (const id of ids) {
    const match = orders.find(order => order.id === id);
    if (match) totals.push(match.amount);
  }
  return totals;
}

export async function loadOrders(urls: string[]) {
  const responses = [];
  for (const url of urls) responses.push(await fetch(url));
  return responses;
}
