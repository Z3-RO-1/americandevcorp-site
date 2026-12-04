import test from 'node:test';
import assert from 'node:assert/strict';
import {listingPaymentError,listingSubscriptionKey,findOrCreateListingSubscription} from '../netlify/functions/_shared/listing-payment-policy.mjs';
const paid={status:'succeeded',currency:'usd',amount:499,amount_received:499,latest_charge:{refunded:false,amount_refunded:0}};
test('listing activation accepts only the completed expected USD charge',()=>{
 assert.equal(listingPaymentError(paid),'');
 for(const change of [{status:'requires_payment_method'},{currency:'cad'},{amount:999},{amount_received:0},{latest_charge:{refunded:true}},{latest_charge:{amount_refunded:100}}]) assert.ok(listingPaymentError({...paid,...change}));
});
test('subscription retries share a payment-bound idempotency key',()=>{
 assert.equal(listingSubscriptionKey('pi_Test123'),listingSubscriptionKey('pi_Test123'));
 assert.notEqual(listingSubscriptionKey('pi_Test123'),listingSubscriptionKey('pi_Other123'));
 assert.throws(()=>listingSubscriptionKey('arbitrary'));
});

test('subscription recovery reuses a prior payment even after the provider idempotency window',async()=>{
 const created=[];let calls=0;
 const stripe={subscriptions:{list:async()=>({data:created,has_more:false}),create:async(params,options)=>{calls++;assert.equal(options.idempotencyKey,'directory-listing-pi_Test123');const value={...params,id:'sub_Test',status:'active'};created.push(value);return value;}}};
 const input={stripe,customerID:'cus_Test',priceID:'price_Test',paymentMethodID:'pm_Test',paymentIntentID:'pi_Test123'};
 assert.equal((await findOrCreateListingSubscription(input)).id,'sub_Test');
 assert.equal((await findOrCreateListingSubscription(input)).id,'sub_Test');assert.equal(calls,1);
 created[0].status='canceled';await assert.rejects(findOrCreateListingSubscription(input),/administrator review/);assert.equal(calls,1);
});
test('ambiguous billing histories fail closed rather than starting another subscription',async()=>{
 const stripe={subscriptions:{list:async()=>({data:[],has_more:true}),create:async()=>{throw new Error('must not create');}}};
 await assert.rejects(findOrCreateListingSubscription({stripe,customerID:'cus_Test',priceID:'price_Test',paymentMethodID:'pm_Test',paymentIntentID:'pi_Test123'}),/reconciliation/);
});
