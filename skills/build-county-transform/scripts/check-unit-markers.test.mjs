import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { checkDir, rawUnit } from './check-unit-markers.mjs';

const SCRIPT = path.join(import.meta.dirname, 'check-unit-markers.mjs');

const property = (files, { underData = false } = {}) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'unit-marker-'));
  const target = underData ? path.join(dir, 'data') : dir;
  mkdirSync(target, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(path.join(target, name), JSON.stringify(body));
  }
  return dir;
};

describe('rawUnit', () => {
  it('finds UNIT, APT, APARTMENT and # designators', () => {
    assert.equal(rawUnit('123 N MAIN ST UNIT 4, ANYTOWN, FL 33000'), '4');
    assert.equal(rawUnit('123 N MAIN ST APT B2, ANYTOWN, FL'), 'B2');
    assert.equal(rawUnit('5 OAK AVE APT. 7, X, FL'), '7');
    assert.equal(rawUnit('9 ELM RD APARTMENT 12-A'), '12-A');
    assert.equal(rawUnit('77 BAY ST #305, X, FL'), '305');
    assert.equal(rawUnit('77 BAY ST # 305'), '305');
    assert.equal(rawUnit('77 BAY ST UNIT #305'), '305');
  });

  it('ignores addresses with no unit, and words that only contain the letters', () => {
    assert.equal(rawUnit('9712 S WATERSHED DR, JACKSONVILLE, FL 32220'), null);
    assert.equal(rawUnit('1 UNITY WAY, X, FL'), null);
    assert.equal(rawUnit('2 CAPTAIN DR, X, FL'), null);
    assert.equal(rawUnit(null), null);
  });
});

describe('checkDir', () => {
  it('fails when the raw address names a unit and unit_identifier is null', () => {
    const dir = property({
      'address.json': { unnormalized_address: '77 BAY ST #305, X, FL 33000' },
      'address_1.json': { street_number: '77', street_name: 'BAY', unit_identifier: null },
    });
    try {
      const r = checkDir(dir);
      assert.equal(r.ok, false);
      assert.equal(r.rawUnit, '305');
      assert.match(r.reason, /unit 305 but unit_identifier is empty/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes the same property once the unit is kept', () => {
    const dir = property({
      'address.json': { unnormalized_address: '77 BAY ST #305, X, FL 33000' },
      'address_1.json': { street_number: '77', street_name: 'BAY', unit_identifier: '305' },
    });
    try {
      assert.equal(checkDir(dir).ok, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes a house with no unit, and reads files under data/', () => {
    const dir = property(
      {
        'address.json': { unnormalized_address: '9712 S WATERSHED DR, JACKSONVILLE, FL 32220' },
        'address_1.json': { street_number: '9712', street_name: 'WATERSHED', unit_identifier: null },
      },
      { underData: true },
    );
    try {
      assert.equal(checkDir(dir).ok, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when a unit is named but no structured address was written', () => {
    const dir = property({ 'address.json': { unnormalized_address: '5 OAK AVE APT 7, X, FL' } });
    try {
      assert.equal(checkDir(dir).ok, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 from the command line when any directory fails', () => {
    const good = property({
      'address.json': { unnormalized_address: '5 OAK AVE APT 7' },
      'address_1.json': { unit_identifier: '7' },
    });
    const bad = property({
      'address.json': { unnormalized_address: '5 OAK AVE APT 7' },
      'address_1.json': { unit_identifier: null },
    });
    try {
      assert.equal(execFileSync('node', [SCRIPT, good], { stdio: 'pipe' }).toString().includes('"ok":true'), true);
      assert.throws(() => execFileSync('node', [SCRIPT, good, bad], { stdio: 'pipe' }), (e) => e.status === 1);
    } finally {
      rmSync(good, { recursive: true, force: true });
      rmSync(bad, { recursive: true, force: true });
    }
  });
});
