// src/whatsNew/versions.test.ts
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_VERSION, compareVersions, releasesToShow } from './versions';
import { RELEASES } from './releases';

describe('versions', () => {
  it('compares part by part, missing parts counting as 0', () => {
    expect(compareVersions('4.6.9.7', '4.7.0')).toBe(-1);
    expect(compareVersions('4.7', '4.7.0')).toBe(0);
    expect(compareVersions('4.10.0', '4.9.9')).toBe(1);
    expect(compareVersions('5', '4.99.9.9')).toBe(1);
  });

  it('knows the version it is built from', () => {
    expect(APP_VERSION).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version);
  });

  it('shows what is newer than the version last seen, up to the one running, newest first', () => {
    const releases = [{ version: '4.7' }, { version: '4.9' }, { version: '4.8' }];
    // Nothing saved yet (everyone, the first time): all of it since 4.6.
    expect(releasesToShow(releases, null, '4.8.0').map(r => r.version)).toEqual(['4.8', '4.7']);
    expect(releasesToShow(releases, '4.6.9.7', '4.7.0').map(r => r.version)).toEqual(['4.7']);
    // Seen already, or not out yet: nothing.
    expect(releasesToShow(releases, '4.7.0', '4.7.0')).toEqual([]);
    expect(releasesToShow(releases, '4.7.2', '4.7.3')).toEqual([]);
  });
});

describe('the 4.9.0 tour', () => {
  const tour = RELEASES.find(r => r.version === '4.9.0')!;

  it('reaches both upgraders and people who already opened the release before the tour shipped', () => {
    expect(releasesToShow(RELEASES, '4.8.1.4', '4.9.0')).toEqual([]);
    expect(releasesToShow(RELEASES, '4.8.1.4', '4.9.0.1')).toEqual([tour]);
    expect(releasesToShow(RELEASES, '4.9.0', '4.9.0.1')).toEqual([tour]);
    expect(releasesToShow(RELEASES, '4.9.0.1', '4.9.0.1')).toEqual([]);
  });

  it('covers the six features and four fixes with pictures in the supported themes', () => {
    expect(tour.pages.map(p => p.id)).toEqual([
      'scan-pdf', 'purchase-orders', 'issue-types', 'sender-email', 'proposal-alternates', 'sync-change-orders', 'billing-and-revisions',
    ]);
    expect(tour.pages.at(-1)!.points).toHaveLength(4);
    for (const page of tour.pages) {
      expect(page.shots.length).toBeGreaterThan(0);
      for (const shot of page.shots) {
        const file = join('public', 'whats-new', tour.version, shot.file);
        expect(existsSync(file), file).toBe(true);
        if (shot.dark) expect(existsSync(file.replace('.webp', '-dark.webp')), file).toBe(true);
      }
    }
  });
});

describe('the 4.7 pages', () => {
  const r = RELEASES.find(x => x.version === '4.7')!;

  it('is everything since 4.6: Sketch, the takeoff canvas and the fixes, one change a page', () => {
    expect(r.pages).toHaveLength(12);
    expect(new Set(r.pages.map(p => p.id)).size).toBe(12);
    expect(r.pages.filter(p => p.area === 'Sketch')).toHaveLength(9);
    expect(r.pages.at(-1)!.kind).toBe('fixed');
  });

  it('has every picture it names, in light and (where it says so) dark', () => {
    for (const p of r.pages) {
      for (const s of p.shots) {
        expect(existsSync(join('public', 'whats-new', r.version, s.file)), s.file).toBe(true);
        if (s.dark) expect(existsSync(join('public', 'whats-new', r.version, s.file.replace('.webp', '-dark.webp'))), s.file).toBe(true);
      }
    }
  });
});

describe('the 4.8 pages', () => {
  const r = RELEASES.find(x => x.version === '4.8')!;

  it('is Claude reading plan sheets, and how to connect it', () => {
    expect(r.pages.map(p => p.id)).toEqual(['claude-reads', 'claude-connect']);
    expect(r.pages.find(p => p.id === 'claude-connect')!.action).toEqual({ label: 'Open Settings', to: '/settings' });
  });

  it('has every picture it names, in light and dark', () => {
    for (const p of r.pages) {
      for (const s of p.shots) {
        expect(existsSync(join('public', 'whats-new', r.version, s.file)), s.file).toBe(true);
        if (s.dark) expect(existsSync(join('public', 'whats-new', r.version, s.file.replace('.webp', '-dark.webp'))), s.file).toBe(true);
      }
    }
  });
});

describe('the 4.8.1.4 pages', () => {
  const r = RELEASES.find(x => x.version === '4.8.1.4')!;

  it('is selecting several segments, then copying and pasting them', () => {
    expect(r.pages.map(p => p.id)).toEqual(['select-segments', 'paste-segments']);
    expect(r.pages.every(p => p.area === 'Takeoff canvas')).toBe(true);
  });

  it('has every picture it names, in light and dark', () => {
    for (const p of r.pages) {
      for (const s of p.shots) {
        expect(existsSync(join('public', 'whats-new', r.version, s.file)), s.file).toBe(true);
        if (s.dark) expect(existsSync(join('public', 'whats-new', r.version, s.file.replace('.webp', '-dark.webp'))), s.file).toBe(true);
      }
    }
  });
});
