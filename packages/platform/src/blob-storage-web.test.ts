import { afterEach, describe, expect, it, vi } from 'vitest';

interface FakeFileState {
  bytes: Uint8Array;
}

function createFakeRoot() {
  const files = new Map<string, FakeFileState>();
  const handle = (name: string): FakeFileState => {
    let file = files.get(name);
    if (file === undefined) {
      file = { bytes: new Uint8Array() };
      files.set(name, file);
    }
    return file;
  };

  const directory = {
    async getFileHandle(name: string) {
      return {
        async getFile() {
          const state = files.get(name);
          if (state === undefined) throw new Error('missing');
          return new File([state.bytes as unknown as BlobPart], name);
        },
        async createWritable() {
          const state = handle(name);
          return {
            async write(chunk: ArrayBuffer | Blob) {
              state.bytes =
                chunk instanceof Blob
                  ? new Uint8Array(await chunk.arrayBuffer())
                  : new Uint8Array(chunk);
            },
            async close() {},
          };
        },
      };
    },
    async getDirectoryHandle() {
      return directory;
    },
    async removeEntry(name: string) {
      files.delete(name);
    },
    async *values() {
      for (const name of files.keys()) yield { name };
    },
  };
  return directory;
}

async function loadStore() {
  vi.resetModules();
  return import('./blob-storage-web.js');
}

describe('web blob storage over OPFS', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Given a stored page, When read back, Then bytes and MIME type survive', async () => {
    const root = createFakeRoot();
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
    const { putWebBlob, getWebBlob } = await loadStore();
    const bytes = new Uint8Array([1, 2, 3, 4]).buffer as ArrayBuffer;

    await putWebBlob('page:provider:manga:chapter:0', bytes, 'image/jpeg');
    const stored = await getWebBlob('page:provider:manga:chapter:0');

    expect(stored?.mimeType).toBe('image/jpeg');
    expect(new Uint8Array(stored!.data)).toEqual(new Uint8Array(bytes));
  });

  it('Given stored pages, When listed and one is deleted, Then the key set follows', async () => {
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => createFakeRoot() } });
    const { putWebBlob, listWebBlobKeys, deleteWebBlob } = await loadStore();
    await putWebBlob('cover:a', new ArrayBuffer(2), 'image/png');
    await putWebBlob('page:b', new ArrayBuffer(2), 'image/webp');

    expect((await listWebBlobKeys()).sort()).toEqual(['cover:a', 'page:b']);
    await deleteWebBlob('cover:a');
    expect(await listWebBlobKeys()).toEqual(['page:b']);
  });

  it('Given OPFS is unavailable, When no IndexedDB is supplied, Then access reports unavailable', async () => {
    vi.stubGlobal('navigator', {});
    const { putWebBlob } = await loadStore();
    await expect(putWebBlob('x', new ArrayBuffer(1), 'image/png')).rejects.toThrow(
      'Blob storage is not available',
    );
  });
});
