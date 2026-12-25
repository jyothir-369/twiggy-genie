export function createOrderDeduplicator(onOrderPlaced: (orderId: string) => void) {
  const triggeredOrders = new Set<string>();
  return {
    checkAndTrigger: (orderId: string) => {
      if (orderId && !triggeredOrders.has(orderId)) {
        triggeredOrders.add(orderId);
        onOrderPlaced(orderId);
      }
    },
    triggeredOrders,
  };
}
