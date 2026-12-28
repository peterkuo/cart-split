import test from 'node:test';
import assert from 'node:assert/strict';

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const merge = runInNewContext('(' + source.match(/function mergeChanges[\s\S]*?\n  \}/)[0] + ')');
const first = { id: 'a', price: 212, name: 'A' };
const second = { id: 'b', price: 314, name: 'B' };
const unexpected = () => assert.fail('independent edits must merge');

test('independent additions survive both orders, even at equal prices', () => {
  for (const [a,b] of [[first,second],[second,first],[first,{...second,price:212}]]) {
    const result = merge([], [a], [b], unexpected);
    assert.equal(result.length, 2);
    assert.ok(result.some(v => v.id === a.id));
    assert.ok(result.some(v => v.id === b.id));
  }
});

test('edits merge by field, stale snapshots never restore deleted entries', () => {
  const updated = merge([first], [{...first, price:300}], [{...first, name:'C'}], unexpected);
  assert.equal(updated[0].price, 300);
  assert.equal(updated[0].name, 'C');
  const result = merge([first], [first,second], [], unexpected);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, second.id);
  assert.equal(merge([first], [], [first,second], unexpected)[0].id, second.id);
});

test('same-field conflict requires a choice, including deletion', () => {
  for (const keep of [true,false]) {
    let n = 0;
    const result = merge([first], [{...first, price:400}], [{...first, price:500}], () => { n++; return keep; });
    assert.equal(result[0].price, keep ? 400 : 500);
    assert.equal(n, 1);
    assert.equal(merge([first], [{...first,price:400}], [], () => keep).length, Number(keep));
  }
});

test('shared cart changes belong to this history entry, never to the local cart', () => {
  const context = {
    URL, URLSearchParams, location:{href:'https://example.invalid/cart/#state=test'},
    history:{replaceState(obj, _, url){this.state=obj; context.location.href=String(url);}}
  };
  const save = runInNewContext('(' + source.match(/function saveSharedCart[\s\S]*?\n  \}/)[0] + ')', context);
  save({items:[first,second]});
  assert.equal(context.history.state.cartSplitDraft.items.reduce((n,item) => n + item.price, 0),526);
  assert.equal(context.location.href,'https://example.invalid/cart/');
  assert.match(source,/sharedCart \? saveSharedCart : openOwnCart/);
});

import {createRequire} from 'node:module';
const solver = createRequire(import.meta.url)('../solver.js');
const prices = [550,250,350,600,600,700,700,650,200];
const shipping = {fee:60,freeThreshold:499,checkAfterDiscount:true};
const coupon = (minSpend, value, qty = 1, type='amount') => ({minSpend,value,qty,type,enabled:true});
const solve = (items, coupons, ship=shipping) => solver.optimizeCart(items.map(price=>({price})), coupons, ship);

test('extra ineligible slots never change exact 9-item savings', () => {
  for (const defaults of [false,true]) {
    const coupons = [coupon(900,200,2),coupon(950,120,2)];
    if (defaults) coupons.push(coupon(999,100),coupon(1500,10,1,'percent'));
    for (const qty of [0, 10 - (defaults ? 6 : 4), 11 - (defaults ? 6 : 4), 7]) {
      const result = solve(prices, qty ? [...coupons,coupon(99999,1,qty)] : coupons);
      assert.equal(result.exact,true);
      assert.equal(result.totalPayable,defaults ? 3895 : 3960);
    }
  }
});

test('more than ten usable coupons can be necessary at the exact limit', () => {
  const coupons = [coupon(100,10,10),coupon(100,10,4)];
  const noFee = {...shipping,fee:0};
  for (let n=1;n<=14;n++) {
    const result=solve(Array(n).fill(100),coupons,noFee);
    assert.equal(result.totalPayable,90*n);
    assert.equal(result.exact,true);
    assert.equal(new Set(result.orders.map(o=>o.coupon.slotKey)).size,n);
  }
  assert.equal(solve(Array(15).fill(100),coupons,noFee).exact,false);
});

test('a stronger discount may cost more after shipping', () => {
  const result = solve([550],[coupon(100,70,10),coupon(100,65,2),coupon(100,50)]);
  assert.equal(result.totalPayable,500);
});

test('mixed coupon cases agree with exhaustive partitions and distinct assignments', () => {
  for(let seed=1;seed<=12;seed++){
    const items=[135,250+seed,410,602-seed];
    const coupons=Array.from({length:12},(_,i)=>coupon(100+(17*i*seed)%700,5+(13*i+seed)%60,1,i%2?'amount':'percent'));
    const ship={...shipping,checkAfterDiscount:seed%2===1};
    function cost(subtotal,c){
      const d=!c?0:c.type==='percent'?Math.floor(subtotal*c.value/100):Math.min(c.value,subtotal);
      return subtotal-d+(subtotal-(ship.checkAfterDiscount?d:0)>=499?0:60);
    }
    function best(mask,used){
      if(!mask)return 0;
      let optimum=Infinity;
      for(let sub=mask;sub;sub=(sub-1)&mask){
        if(!(sub&(mask&-mask)))continue;
        const sum=items.reduce((s,p,i)=>s+(sub&(1<<i)?p:0),0);
        optimum=Math.min(optimum,cost(sum)+best(mask^sub,used));
        coupons.forEach((c,i)=>{
          if(!(used&(1<<i))&&sum>=c.minSpend)optimum=Math.min(optimum,cost(sum,c)+best(mask^sub,used|(1<<i)));
        });
      }
      return optimum;
    }
    assert.equal(solve(items,coupons,ship).totalPayable,best(15,0));
  }
});

test('comma-only lists are distinct prices and labelled thousands stay intact', () => {
  const prices = text => solver.parseBulkItems(text).map(p => p.price);
  assert.deepEqual(prices('550,250'), [550,250]);
  assert.deepEqual(prices('550,250,350,600,600,700,700,650,200'), [550,250,350,600,600,700,700,650,200]);
  assert.deepEqual(prices('550，250, 350*2'), [550,250,350,350]);
  assert.deepEqual(prices('耳機 1,290元\n$1,250\nNT$2,250'), [1290,1250,2250]);
});

test('mixed and trailing delimiters preserve every price in order', () => {
  const prices = text => solver.parseBulkItems(text).map(p => p.price);
  assert.deepEqual(prices('550,250,350 600'), [550,250,350,600]);
  assert.deepEqual(prices('550,250,'), [550,250]);
  assert.deepEqual(prices('390 420, 1,200'), [390,420,1200]);
  assert.deepEqual(prices('550,,250  350, 600,700\t800'), [550,250,350,600,700,800]);
  assert.deepEqual(prices('1,000 2,000 $1,250,350,400'), [1000,2000,1250,350,400]);
  assert.deepEqual(prices('550,250,350 * 2'), [550,250,350,350]);
  assert.deepEqual(prices('550,0,350'), []);
});

test('a shared history entry reloads directly without the launch redirect and leaves clean links', () => {
  const functions = source.slice(source.indexOf('  function publicCartUrl('),source.indexOf('  function loadInitialState('));
  for (const mode of ['browser','installed','file','single']) {
    const initial = (mode === 'file' ? 'file:///tmp/offline.html' : 'https://example.invalid/cart-split/') + '?lang=zh-TW';
    const location = {href:initial+'#state=encoded'};
    const history = {replaceState(value, unused, next){this.state=value;location.href=String(next)}};
    const context = { URL,URLSearchParams,location,history,document:{querySelector:selector=>selector==='link[rel=manifest]' && mode!=='single'},navigator:{standalone:mode==='installed'},matchMedia:()=>({matches:false}) };
    runInNewContext(functions,context);
    const cart = {items:[{price:212},{price:314},{price:125}]};
    context.saveSharedCart(cart);
    assert.equal(history.state.cartSplitDraft,cart);
    assert.equal(new URL(location.href).searchParams.get('__launch'),['single','file'].includes(mode)?null:mode);
    assert.equal(new URL(location.href).hash,'');
    assert.equal(context.publicCartUrl(),initial);
    assert.ok(!location.href.includes('125'));
  }
});
