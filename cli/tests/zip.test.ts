import { readZip } from '../src/zip.mjs';
import { createZip } from './fixtures';

const text = (files: { path: string; data: Buffer }[]) => files.map((file) => [file.path, file.data.toString('utf8')]);

describe('readZip', () => {
  test('reads deflated and stored files and skips folders', () => {
    const archive = createZip([
      { path: 'demo/' },
      { path: 'demo/index.ts', content: 'export default 1;\n'.repeat(50) },
      { path: 'demo/assets/ünïcode.txt', content: 'stored', method: 0 }
    ]);

    expect(text(readZip(archive))).toEqual([
      ['demo/index.ts', 'export default 1;\n'.repeat(50)],
      ['demo/assets/ünïcode.txt', 'stored']
    ]);
  });

  test('finds the end record behind an archive comment', () => {
    const archive = createZip([{ path: 'a.txt', content: 'a' }]);
    const comment = Buffer.from('released by CI');
    archive.writeUInt16LE(comment.length, archive.length - 2);

    expect(text(readZip(Buffer.concat([archive, comment])))).toEqual([['a.txt', 'a']]);
  });

  test.each(['../evil.ts', 'demo/../../evil.ts', '/etc/passwd', 'C:/Windows/evil.ts', 'demo\\..\\evil.ts'])('rejects the unsafe entry %s', (path) => {
    expect(() => readZip(createZip([{ path, content: 'x' }]))).toThrow(/Invalid zip archive/);
  });

  test('rejects a file whose content does not match its checksum', () => {
    const archive = createZip([{ path: 'a.txt', content: 'abc', method: 0 }]);
    archive[30 + 'a.txt'.length] = 'x'.charCodeAt(0);

    expect(() => readZip(archive)).toThrow('entry "a.txt" failed its checksum');
  });

  test('rejects data that is not a zip', () => {
    expect(() => readZip(Buffer.from('<!doctype html>Not Found'))).toThrow('end of central directory not found');
  });
});
