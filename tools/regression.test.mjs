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
