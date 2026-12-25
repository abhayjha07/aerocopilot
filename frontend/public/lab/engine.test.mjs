import test from 'node:test'
import assert from 'node:assert/strict'
import {wing} from './engine.mjs'
test('rectangular wing converges and unloads at the tip',()=>{
 const w=wing(8,1)
 assert.ok(w.e>.9 && w.e<1 && w.slope>4 && w.slope<5.1)
 assert.equal(w.load.at(-1),0)
 assert.ok(Math.abs(w.slope-wing(8,1,20).slope)<.001)
 assert.ok(wing(12,1).slope>w.slope)
})
