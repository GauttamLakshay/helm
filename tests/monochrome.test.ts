import {readFileSync} from 'node:fs';
import {expect, it} from 'vitest';
import {defaultLook} from '../src/shared/build';
import {compileRecipe} from '../src/backend/recipes';

function expectNeutral(source:string) {
  const colors=source.matchAll(/#([0-9a-f]{6})(?:[0-9a-f]{2})?\b/gi);
  for (const [,hex] of colors) {
    const rgb=Buffer.from(hex,'hex');
    expect(new Set(rgb).size, '#'+hex).toBe(1);
  }
}

it('keeps the default workspace surfaces and actions monochrome',()=>{
  const sheet=readFileSync('src/renderer/src/index.css','utf8');
  const tokens=[...sheet.matchAll(/--(?:bg-|ink-|btn-primary-|status-(?:active|ok))[^:;]*:\s*([^;]+);/g)];
  expect(tokens.length).toBeGreaterThan(12);
  for (const [,value] of tokens) expectNeutral(value);
  expectNeutral(sheet.slice(sheet.indexOf('.topbar {'),sheet.indexOf('.workspace-grid {')));
  expectNeutral(readFileSync('src/renderer/src/components/HelmEmblem.tsx','utf8'));
});

it('starts each offline template with neutral colors',()=>{
  expectNeutral(defaultLook.accent);
  for(const type of ['tasks','expenses','records'] as const){
    const html=compileRecipe(type,'Dark app with fields Name, Amount','example');
    const css=html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
    expect(css).toBeTruthy();
    expectNeutral(css!);
  }
});
