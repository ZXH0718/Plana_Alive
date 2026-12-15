import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

const source=await readFile(new URL('../src/MessageAuthor.tsx',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}
}).outputText.replace('"react/jsx-runtime"',JSON.stringify(import.meta.resolve('react/jsx-runtime')));
const {MessageAuthor}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const render=(role,at)=>renderToStaticMarkup(createElement(MessageAuthor,{role,at}));

test('authors display local time, including the date for a message sent before midnight',t=>{
  const before=new Date(2025,11,31,23,59,57);
  const after=new Date(2026,0,1,0,2,3);
  t.mock.method(Date,'now',()=>+after);
  const sent=render('user',+before);
  const reply=render('assistant',+after);
  assert.match(sent,/老师<time/);
  assert.ok(sent.includes('>'+before.toLocaleDateString('zh-CN')+' 23:59</time>'));
  assert.match(reply,/✧ 普拉娜<time/);
  assert.ok(reply.includes('>00:02</time>'));
  assert.ok(reply.includes(after.toISOString()));
  assert.match(reply,/title="[^"]*00:02:03"/);
  assert.match(reply,/aria-label="[^"]*00:02:03"/);
});

test('a missing or invalid timestamp never invents a send time',()=>{
  for(const at of [undefined,null,NaN,Infinity])assert.equal(render('user',at),'<span class="message-author">老师</span>');
});
