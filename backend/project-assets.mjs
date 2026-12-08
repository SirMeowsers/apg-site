import { existsSync } from 'node:fs';

const source = new URL('./assets/', import.meta.url);
const approved = new URL('./authorized-assets/', import.meta.url);
const fixtures = new URL('./fixtures/assets/', import.meta.url);

export function approvedAsset(relative) {
  return existsSync(new URL(relative, approved));
}

export function projectAsset(relative) {
  const bundled = new URL(relative, source);
  if (existsSync(bundled)) return bundled;
  if (approvedAsset(relative)) return new URL(relative, approved);
  return new URL(relative, fixtures);
}
