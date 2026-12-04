export function listingPaymentError(intent) {
  if (intent?.status !== 'succeeded') return 'The Tap to Pay payment has not completed. Check its status before retrying.';
  if (intent.currency !== 'usd' || intent.amount !== 499 || intent.amount_received !== 499) return 'This payment does not match the $4.99 USD listing charge. Review it in Stripe before proceeding.';
  if (intent.latest_charge?.refunded || intent.latest_charge?.amount_refunded > 0) return 'This payment was refunded. Review the billing record before proceeding.';
  return '';
}
export function listingSubscriptionKey(paymentIntentID) {
  if (!/^pi_[A-Za-z0-9]+$/.test(paymentIntentID)) throw new Error('A valid completed payment ID is required.');
  return `directory-listing-${paymentIntentID}`;
}

export async function findOrCreateListingSubscription({stripe, customerID, priceID, paymentMethodID, paymentIntentID}) {
  const idempotencyKey = listingSubscriptionKey(paymentIntentID);
  const subscriptions = await stripe.subscriptions.list({customer:customerID,status:'all',limit:100});
  const existing = subscriptions.data.find(item => item.metadata?.directory_payment_intent === paymentIntentID);
  if (existing) {
    if (!['active','trialing'].includes(existing.status)) throw new Error('This payment already belongs to a subscription that needs administrator review. Do not collect another payment.');
    return existing;
  }
  if (subscriptions.has_more) throw new Error('This billing profile needs reconciliation before another subscription can be created.');
  const created = await stripe.subscriptions.create({customer:customerID,items:[{price:priceID}],default_payment_method:paymentMethodID,
    billing_cycle_anchor_config:{day_of_month:1},proration_behavior:'none',metadata:{directory_payment_intent:paymentIntentID}}, {idempotencyKey});
  if (!['active','trialing'].includes(created.status)) throw new Error('The subscription is not active yet. Review it before completing enrollment; do not collect another payment.');
  return created;
}
